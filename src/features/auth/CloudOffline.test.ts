// @vitest-environment jsdom
/**
 * V4.4 — fonctionnement hors ligne dans l'interface RÉELLE (`CloudApp` → barrière → espace) :
 * démarrage hors ligne en consultation seule, refus (fenêtre, utilisateur, cache, horloge), écritures
 * refusées, aucune instanciation de `CloudRepository`/`HttpTransport`, retour du réseau dans l'ordre
 * imposé, perte du réseau en session, déconnexion hors ligne (C0).
 *
 * Vrai client Supabase (supabase-js / auth-js 2.119.0) sur un stockage partagé ; serveur PostgREST /
 * Auth simulé (coupure réseau : `sim.down`) ; caches fake-indexeddb. Données fictives ; aucune
 * requête réelle. Le comportement d'un VRAI navigateur (IndexedDB, événements réseau) est qualifié
 * à part (Playwright, pile locale).
 */
import { randomUUID } from 'node:crypto';
import { IDBKeyRange } from 'fake-indexeddb';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { ToastProvider, errorMessage } from '@/components/ui/Toast';
import { ConfirmProvider } from '@/components/ui/Dialog';
import { selectBackend } from '@/data/backend';
import { verifySessionUser } from '@/data/cloud/auth';
import { cloudCacheName, LOAD_STATE_ID, SYNC_STATE_TABLE, CloudCacheDB } from '@/data/cloud/CloudCacheDB';
import { CloudOfflineError, createCloudWorkspacePort, type CloudWorkspace, type CloudWorkspacePort } from '@/data/cloud/cloudWorkspace';
import { HttpTransport } from '@/data/cloud/HttpTransport';
import { HttpReadSource } from '@/data/cloud/HttpReadSource';
import { OFFLINE_RECORD_KEY, createOfflineAccessPort, readSdkSession } from '@/data/cloud/offlineAccess';
import { createNetworkCheck, type NetworkCheck } from '@/data/cloud/networkCheck';
import { openOfflineWorkspace, type OfflineWorkspace } from '@/data/cloud/offlineWorkspace';
import { generateDemoData } from '@/data/demo';
import fr from '@/i18n/locales/fr';
import { simBrowser, type SimBrowser } from '@/test/cloudBrowser';
import { seed, TODAY } from '@/test/cloudData';
import type { RecordedRequest } from '@/test/postgrestSimulator';
import CloudApp from './CloudApp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never;
Element.prototype.scrollIntoView ??= () => {};
window.scrollTo = (() => {}) as never;

vi.setConfig({ testTimeout: 30_000 });

const mounted: { root: Root; host: HTMLElement }[] = [];
const browsers: SimBrowser[] = [];
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  window.location.hash = '#/';
});

afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
  for (const b of browsers.splice(0)) await b.close();
  sessionStorage.clear();
  localStorage.clear();
  vi.restoreAllMocks();
});

async function until(cond: () => boolean | Promise<boolean>, what: string, ms = 8000) {
  const start = Date.now();
  while (!(await cond())) {
    if (Date.now() - start > ms) throw new Error(`délai dépassé : ${what}`);
    await act(async () => new Promise((r) => setTimeout(r, 5)));
  }
}
const wait = (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)));

const isRest = (r: RecordedRequest) => r.path.startsWith('/rest/v1/');
const isData = (r: RecordedRequest) => isRest(r) && !r.path.startsWith('/rest/v1/rpc/');
const isPull = (r: RecordedRequest) => r.path === '/rest/v1/rpc/pull_changes';
const isApply = (r: RecordedRequest) => r.path === '/rest/v1/rpc/apply_changeset';
const isGetUser = (r: RecordedRequest) => r.method === 'GET' && r.path === '/auth/v1/user';

/** Utilisateur inscrit, données (paramètres d'un utilisateur ayant terminé l'accueil, comptes), session stockée. */
async function user() {
  const b = simBrowser();
  browsers.push(b);
  const uid = randomUUID();
  const demo = generateDemoData(uid, TODAY);
  await seed(b.sim.server, uid, { settings: [{ ...demo.settings, onboarded: true, displayName: 'Nadia' }], accounts: demo.accounts } as never);
  b.seedSession(uid);
  return { b, uid, accountName: demo.accounts[0].name };
}

/** Onglet de l'application, branché comme en production (fabrique de transport, reconnexion, accès hors ligne). */
async function openApp(b: SimBrowser, options: { now?: () => number; autoRefreshToken?: boolean; network?: NetworkCheck } = {}) {
  const { client, cloud } = b.tab({ autoRefreshToken: options.autoRefreshToken });
  // Fin de l'initialisation du SDK observée (même promesse que celle du SDK).
  let initSettled = false;
  const auth = new Proxy(client.auth, {
    get(target, key) {
      if (key === 'initialize') return () => target.initialize().finally(() => (initSettled = true));
      const v = Reflect.get(target, key, target) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
  const offline = createOfflineAccessPort({ storage: b.storage, sdkStorageKey: b.storageKey, indexedDB: b.factory, now: options.now });
  let transports = 0;
  const port = createCloudWorkspacePort({
    transport: () => (transports++, new HttpTransport(client)),
    source: new HttpReadSource(client),
    indexedDB: b.factory,
    IDBKeyRange,
    reconnect: { verifySession: (uid) => verifySessionUser(client.auth, uid), load: (uid, ctx) => cloud.load(uid, ctx), onVerified: (uid) => offline.recordVerification(uid) },
  });
  const spaces: CloudWorkspace[] = [];
  const workspace: CloudWorkspacePort = {
    open(userId, opts) {
      const s = port.open(userId, opts);
      spaces.push(s);
      return s;
    },
  };
  const offlineSpaces: OfflineWorkspace[] = [];
  const offlineWorkspace = (userId: string) => {
    const s = openOfflineWorkspace(userId, { indexedDB: b.factory, IDBKeyRange });
    offlineSpaces.push(s);
    return s;
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const app = h(I18nProvider, null, h(TooltipProvider, null, h(ToastProvider, null, h(ConfirmProvider, null, h(CloudApp, { selection: selectBackend({}), auth, cloud, workspace, offline, offlineWorkspace, network: options.network })))));
  await act(async () => root.render(app));
  const text = () => host.textContent ?? '';
  const button = (label: string) => [...host.querySelectorAll('button')].find((x) => x.textContent?.includes(label)) ?? null;
  return {
    client,
    host,
    root,
    spaces,
    offlineSpaces,
    transports: () => transports,
    initSettled: () => initSettled,
    text,
    button,
    async click(label: string) {
      const el = button(label);
      expect(el, `bouton « ${label} »`).toBeTruthy();
      await act(async () => el!.click());
    },
    async go(path: string) {
      await act(async () => {
        window.location.hash = `#${path}`;
      });
    },
    async unmount() {
      const i = mounted.findIndex((m) => m.host === host);
      await act(async () => root.unmount());
      host.remove();
      if (i >= 0) mounted.splice(i, 1);
    },
  };
}

const inApp = (tab: { text(): string }) => tab.text().includes(fr['nav.settings']);
const offlineBanner = fr['cloud.status.offlineUnverified'].split('{date}')[0];

/** Première utilisation EN LIGNE (vérification + chargement complet → enregistrement), puis onglet fermé. */
async function firstOnlineUse(b: SimBrowser) {
  const tab = await openApp(b);
  await until(() => inApp(tab), 'application en ligne');
  await tab.unmount();
}

describe('V4.4 — démarrage hors ligne (items 1, 7, 9)', () => {
  it('session et cache valides, réseau coupé → consultation seule ; aucune requête de données ; ni CloudRepository ni HttpTransport', async () => {
    const { b, uid, accountName } = await user();
    await firstOnlineUse(b);
    expect(JSON.parse(b.storage.getItem(OFFLINE_RECORD_KEY)!)).toMatchObject({ v: 1, userId: uid });
    b.sim.down = true;
    const from = b.sim.requests.length;
    const tab = await openApp(b);
    await until(() => tab.text().includes(offlineBanner), 'bandeau hors ligne');
    await until(() => inApp(tab), 'application hors ligne');
    await tab.go('/accounts');
    await until(() => tab.text().includes(accountName), 'compte lu dans le cache');
    // Item 9 : aucun espace en ligne ouvert, aucun transport créé.
    expect(tab.spaces).toHaveLength(0);
    expect(tab.transports()).toBe(0);
    expect(tab.offlineSpaces.map((s) => s.userId)).toEqual([uid]);
    // Item 7 : seules des tentatives de vérification de session (Auth), aucune requête de données.
    const during = b.sim.requests.slice(from);
    expect(during.filter(isRest)).toEqual([]);
    expect(during.every((r) => r.path.startsWith('/auth/v1/'))).toBe(true);
    expect(tab.text()).not.toContain(fr['auth.err.network']);
  });

  it('item 8 : écriture refusée avec un message clair, rien d’envoyé, rien d’écrit dans le cache', async () => {
    const { b } = await user();
    await firstOnlineUse(b);
    b.sim.down = true;
    const tab = await openApp(b);
    await until(() => tab.offlineSpaces.length === 1 && inApp(tab), 'application hors ligne');
    const space = tab.offlineSpaces[0];
    const before = (await space.reader.snapshot())!.accounts.length;
    const e = await space.repo.createAccount({ name: 'Interdit', type: 'bank', currency: 'MAD', initialBalance: 0, initialBalanceDate: TODAY, archived: false, includeInTotal: true, color: '#000', order: 9 }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(CloudOfflineError);
    expect(errorMessage(e)).toBe(fr['cloud.offline.write']);
    for (const m of ['updateSettings', 'deleteAccount', 'setNotificationState', 'restoreBackup', 'replaceWithSnapshot'] as const) {
      await expect((space.repo[m] as (...a: unknown[]) => Promise<unknown>)({})).rejects.toBeInstanceOf(CloudOfflineError);
    }
    expect((await space.reader.snapshot())!.accounts.length).toBe(before);
    expect(b.sim.requests.filter(isApply)).toEqual([]);
    // Écriture non traitée par un écran : message dédié (rejet non géré du navigateur).
    const ev = Object.assign(new Event('unhandledrejection', { cancelable: true }), { reason: new CloudOfflineError(), promise: Promise.resolve() });
    await act(async () => void window.dispatchEvent(ev));
    await until(() => tab.text().includes(fr['cloud.offline.write']), 'message d’écriture refusée');
    expect(ev.defaultPrevented).toBe(true);
    // Lectures complètes du cache (export compris), sans requête.
    expect((await space.repo.exportBackup()).data.accounts.length).toBe(before);
  });
});

describe('V4.4 (correctif) — bouton « Mode confidentialité » : écriture refusée ou non confirmée → message, aucun rejet non intercepté', () => {
  const privacyButton = (host: HTMLElement) => host.querySelector<HTMLButtonElement>(`button[aria-label="${fr['shell.privacyMode']}"]`);
  const occurrences = (text: string, part: string) => text.split(part).length - 1;
  /** Rejets de promesses non interceptés pendant le test (niveau du processus : jsdom ne les remonte pas à `window`). */
  function watchUnhandled() {
    const seen: unknown[] = [];
    const on = (reason: unknown) => void seen.push(reason);
    process.on('unhandledRejection', on);
    return { seen, stop: () => void process.off('unhandledRejection', on) };
  }
  async function click(host: HTMLElement) {
    const btn = privacyButton(host);
    expect(btn, 'bouton « Mode confidentialité »').toBeTruthy();
    await act(async () => btn!.click());
    await wait(50); // laisse aux rejets non interceptés le temps d'être signalés
  }

  it('démarrage hors ligne : message « consultation seule », mode inchangé, rien d’envoyé ni d’écrit', async () => {
    const { b } = await user();
    await firstOnlineUse(b);
    b.sim.down = true;
    const tab = await openApp(b);
    await until(() => tab.offlineSpaces.length === 1 && inApp(tab), 'application hors ligne');
    const unhandled = watchUnhandled();
    try {
      const from = b.sim.requests.length;
      await click(tab.host);
      await until(() => tab.text().includes(fr['cloud.offline.write']), 'message d’écriture refusée');
      expect(occurrences(tab.text(), fr['cloud.offline.write'])).toBe(1);
      expect(unhandled.seen).toEqual([]);
      expect(privacyButton(tab.host)!.getAttribute('aria-pressed')).toBe('false');
      expect((await tab.offlineSpaces[0].reader.snapshot())!.settings.privacyMode).toBe(false);
      expect(b.sim.requests.slice(from)).toEqual([]);
    } finally {
      unhandled.stop();
    }
  });

  it('perte du réseau en session : même message, aucun lot envoyé, aucun rejet non intercepté', async () => {
    const { b } = await user();
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application en ligne');
    await act(async () => void window.dispatchEvent(new Event('offline')));
    await until(() => tab.text().includes(fr['cloud.status.offline']), 'bandeau hors ligne en session');
    const unhandled = watchUnhandled();
    try {
      await click(tab.host);
      await until(() => tab.text().includes(fr['cloud.offline.write']), 'message d’écriture refusée');
      expect(unhandled.seen).toEqual([]);
      expect(privacyButton(tab.host)!.getAttribute('aria-pressed')).toBe('false');
      expect(b.sim.requests.filter(isApply)).toEqual([]);
    } finally {
      unhandled.stop();
      await act(async () => void window.dispatchEvent(new Event('online')));
    }
  });

  it('issue inconnue (requête d’écriture perdue, cas des scénarios R5) : message « non confirmée », aucun rejet non intercepté', async () => {
    const { b } = await user();
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application en ligne');
    const unhandled = watchUnhandled();
    b.sim.onRequest = (r) => {
      if (isApply(r)) b.sim.down = true; // réseau perdu au moment de l'envoi du lot
    };
    try {
      await click(tab.host);
      await until(() => tab.text().includes(fr['cloud.write.unconfirmed']), 'message d’écriture non confirmée');
      expect(unhandled.seen).toEqual([]);
      expect(b.sim.requests.filter(isApply)).toHaveLength(1);
    } finally {
      b.sim.onRequest = null;
      b.sim.down = false;
      unhandled.stop();
    }
  });

  it('en ligne (inchangé) : mode basculé, un seul lot envoyé, aucun message d’erreur', async () => {
    const { b, uid } = await user();
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application en ligne');
    const unhandled = watchUnhandled();
    try {
      await click(tab.host);
      await until(() => privacyButton(tab.host)?.getAttribute('aria-pressed') === 'true', 'mode confidentialité activé');
      expect(b.sim.requests.filter(isApply)).toHaveLength(1);
      expect(b.sim.server.rows(uid, 'settings')[0]).toMatchObject({ privacyMode: true });
      expect(tab.host.querySelector('[role="alert"]')).toBeNull();
      expect(unhandled.seen).toEqual([]);
    } finally {
      unhandled.stop();
    }
  });
});

describe('V4.4 (correctif) — bouton « Thème » : écriture refusée ou non confirmée → message, aucun rejet non intercepté', () => {
  const themeButton = (host: HTMLElement) => host.querySelector<HTMLButtonElement>(`button[aria-label="${fr['shell.toggleTheme']}"]`);
  const occurrences = (text: string, part: string) => text.split(part).length - 1;
  const other = (theme: string) => (theme === 'dark' ? 'light' : 'dark');
  /** Rejets de promesses non interceptés pendant le test (niveau du processus : jsdom ne les remonte pas à `window`). */
  function watchUnhandled() {
    const seen: unknown[] = [];
    const on = (reason: unknown) => void seen.push(reason);
    process.on('unhandledRejection', on);
    return { seen, stop: () => void process.off('unhandledRejection', on) };
  }
  async function click(host: HTMLElement) {
    const btn = themeButton(host);
    expect(btn, 'bouton « Thème »').toBeTruthy();
    await act(async () => btn!.click());
    await wait(50); // laisse aux rejets non interceptés le temps d'être signalés
  }
  const serverTheme = (b: SimBrowser, uid: string) => (b.sim.server.rows(uid, 'settings')[0] as { theme: string }).theme;

  it('démarrage hors ligne : message « consultation seule », thème inchangé, rien d’envoyé ni d’écrit', async () => {
    const { b } = await user();
    await firstOnlineUse(b);
    b.sim.down = true;
    const tab = await openApp(b);
    await until(() => tab.offlineSpaces.length === 1 && inApp(tab), 'application hors ligne');
    const before = (await tab.offlineSpaces[0].reader.snapshot())!.settings.theme;
    const unhandled = watchUnhandled();
    try {
      const from = b.sim.requests.length;
      await click(tab.host);
      await until(() => tab.text().includes(fr['cloud.offline.write']), 'message d’écriture refusée');
      expect(occurrences(tab.text(), fr['cloud.offline.write'])).toBe(1);
      expect(unhandled.seen).toEqual([]);
      expect((await tab.offlineSpaces[0].reader.snapshot())!.settings.theme).toBe(before);
      expect(b.sim.requests.slice(from)).toEqual([]);
    } finally {
      unhandled.stop();
    }
  });

  it('perte du réseau en session : même message, aucun lot envoyé, thème serveur inchangé, aucun rejet non intercepté', async () => {
    const { b, uid } = await user();
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application en ligne');
    const before = serverTheme(b, uid);
    await act(async () => void window.dispatchEvent(new Event('offline')));
    await until(() => tab.text().includes(fr['cloud.status.offline']), 'bandeau hors ligne en session');
    const unhandled = watchUnhandled();
    try {
      await click(tab.host);
      await until(() => tab.text().includes(fr['cloud.offline.write']), 'message d’écriture refusée');
      expect(unhandled.seen).toEqual([]);
      expect(b.sim.requests.filter(isApply)).toEqual([]);
      expect(serverTheme(b, uid)).toBe(before);
    } finally {
      unhandled.stop();
      await act(async () => void window.dispatchEvent(new Event('online')));
    }
  });

  it('issue inconnue (requête d’écriture perdue, cas R5) : message « non confirmée », aucun rejet non intercepté', async () => {
    const { b } = await user();
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application en ligne');
    const unhandled = watchUnhandled();
    b.sim.onRequest = (r) => {
      if (isApply(r)) b.sim.down = true; // réseau perdu au moment de l'envoi du lot
    };
    try {
      await click(tab.host);
      await until(() => tab.text().includes(fr['cloud.write.unconfirmed']), 'message d’écriture non confirmée');
      expect(unhandled.seen).toEqual([]);
      expect(b.sim.requests.filter(isApply)).toHaveLength(1);
    } finally {
      b.sim.onRequest = null;
      b.sim.down = false;
      unhandled.stop();
    }
  });

  it('en ligne (inchangé) : thème basculé côté serveur, un seul lot envoyé, aucun message d’erreur', async () => {
    const { b, uid } = await user();
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application en ligne');
    const before = serverTheme(b, uid);
    const unhandled = watchUnhandled();
    try {
      await click(tab.host);
      await until(() => serverTheme(b, uid) === other(before), 'thème basculé côté serveur');
      expect(b.sim.requests.filter(isApply)).toHaveLength(1);
      expect(tab.host.querySelector('[role="alert"]')).toBeNull();
      expect(unhandled.seen).toEqual([]);
    } finally {
      unhandled.stop();
    }
  });
});

describe('V4.4 — refus du démarrage hors ligne (items 2 à 6) : aucun accès', () => {
  type Mutate = (ctx: { b: SimBrowser; uid: string }) => Promise<void> | void;
  const setRecord = (b: SimBrowser, patch: Record<string, unknown>) => b.storage.setItem(OFFLINE_RECORD_KEY, JSON.stringify({ ...JSON.parse(b.storage.getItem(OFFLINE_RECORD_KEY)!), ...patch }));
  const cases: [string, Mutate, 'auth.err.offlineRefused' | 'auth.err.network'][] = [
    ['item 2 : dernière vérification il y a plus de 7 jours', ({ b }) => setRecord(b, { verifiedAt: Date.now() - 7 * DAY - 60_000, maxSeenAt: Date.now() - 7 * DAY - 60_000 }), 'auth.err.offlineRefused'],
    ['item 3 : enregistrement d’un autre utilisateur', ({ b }) => setRecord(b, { userId: randomUUID() }), 'auth.err.offlineRefused'],
    ['item 4 : chargement complet jamais validé (marqueur absent)', async ({ b, uid }) => {
      const db = new CloudCacheDB(cloudCacheName(uid), { userId: uid, dexie: { indexedDB: b.factory, IDBKeyRange } });
      await db.table(SYNC_STATE_TABLE).delete(LOAD_STATE_ID);
      db.close();
    }, 'auth.err.offlineRefused'],
    ['item 4 : aucune vérification enregistrée sur cet appareil', ({ b }) => b.storage.removeItem(OFFLINE_RECORD_KEY), 'auth.err.network'],
    ['item 5 : cache absent', async ({ b, uid }) => {
      await new Promise((r) => (b.factory.deleteDatabase(cloudCacheName(uid)).onsuccess = r));
    }, 'auth.err.offlineRefused'],
    ['item 5 : cache incompatible (base d’un autre schéma)', async ({ b, uid }) => {
      await new Promise((r) => (b.factory.deleteDatabase(cloudCacheName(uid)).onsuccess = r));
      await new Promise<void>((resolve) => {
        const req = b.factory.open(cloudCacheName(uid), 1);
        req.onupgradeneeded = () => req.result.createObjectStore('accounts');
        req.onsuccess = () => (req.result.close(), resolve());
      });
    }, 'auth.err.offlineRefused'],
    ['item 5 : format de session incompatible (conservé par le SDK, refusé par NEXORA : identifiant non UUID)', ({ b }) => {
      const s = JSON.parse(b.storage.getItem(b.storageKey)!);
      s.user.id = 'pas-un-uuid';
      b.storage.setItem(b.storageKey, JSON.stringify(s));
    }, 'auth.err.offlineRefused'],
    ['item 6 : date de vérification dans le futur', ({ b }) => setRecord(b, { verifiedAt: Date.now() + DAY, maxSeenAt: Date.now() + DAY }), 'auth.err.offlineRefused'],
    ['item 6 : horloge reculée de plus de 5 minutes', ({ b }) => setRecord(b, { maxSeenAt: Date.now() + 10 * 60_000 }), 'auth.err.offlineRefused'],
    ['item 6 : date invalide', ({ b }) => setRecord(b, { verifiedAt: 'hier' }), 'auth.err.offlineRefused'],
  ];
  it.each(cases)('%s', async (_label, mutate, message) => {
    const { b, uid } = await user();
    await firstOnlineUse(b);
    await mutate({ b, uid });
    b.sim.down = true;
    const tab = await openApp(b);
    await until(() => tab.text().includes(fr[message]), `message « ${message} »`);
    expect(tab.offlineSpaces).toHaveLength(0);
    expect(tab.spaces).toHaveLength(0);
    expect(inApp(tab)).toBe(false);
    expect(tab.button(fr['auth.retry'])).toBeTruthy();
  });
});

describe('V4.4 — session illisible pour le SDK lui-même (item 5)', () => {
  it('jeton de rafraîchissement absent : le SDK supprime la session → écran de connexion, aucun accès hors ligne', async () => {
    const { b } = await user();
    await firstOnlineUse(b);
    const s = JSON.parse(b.storage.getItem(b.storageKey)!);
    delete s.refresh_token;
    b.storage.setItem(b.storageKey, JSON.stringify(s));
    b.sim.down = true;
    const tab = await openApp(b);
    await until(() => tab.host.querySelector('input[type="password"]') !== null, 'écran de connexion');
    expect(tab.offlineSpaces).toHaveLength(0);
    expect(b.storage.getItem(OFFLINE_RECORD_KEY)).toBeNull(); // fin de session : enregistrement supprimé
  });
});

describe('V4.4 — retour du réseau après un démarrage hors ligne (items 10)', () => {
  it('online → getUser, chargement complet, PUIS récupération incrémentale ; espace en ligne, bandeau retiré, enregistrement renouvelé', async () => {
    const { b, uid } = await user();
    await firstOnlineUse(b);
    const firstRecord = JSON.parse(b.storage.getItem(OFFLINE_RECORD_KEY)!);
    b.sim.down = true;
    const tab = await openApp(b);
    await until(() => tab.text().includes(offlineBanner), 'bandeau hors ligne');
    b.sim.down = false;
    const from = b.sim.requests.length;
    await wait(5);
    await act(async () => void window.dispatchEvent(new Event('online')));
    await until(() => tab.spaces.length === 1 && inApp(tab) && !tab.text().includes(offlineBanner), 'espace en ligne');
    await until(() => b.sim.requests.slice(from).some(isPull), 'récupération incrémentale');
    const after = b.sim.requests.slice(from);
    const firstGetUser = after.findIndex(isGetUser);
    const firstData = after.findIndex(isData);
    const lastData = after.map(isData).lastIndexOf(true);
    const pulls = after.map((r, i) => (isPull(r) ? i : -1)).filter((i) => i >= 0);
    expect(firstGetUser).toBeGreaterThanOrEqual(0);
    expect(firstData).toBeGreaterThan(firstGetUser); // 1-2 avant 3
    expect(pulls.at(-1)!).toBeGreaterThan(lastData); // 4 après 3 (la borne A2-b est lue au début du chargement)
    expect(tab.transports()).toBe(1);
    expect(tab.spaces[0].userId).toBe(uid);
    expect(JSON.parse(b.storage.getItem(OFFLINE_RECORD_KEY)!).verifiedAt).toBeGreaterThanOrEqual(firstRecord.verifiedAt);
  });

  it('« Réessayer » dans le bandeau, réseau toujours coupé → de nouveau hors ligne, sans requête de données', async () => {
    const { b } = await user();
    await firstOnlineUse(b);
    b.sim.down = true;
    const tab = await openApp(b);
    await until(() => tab.text().includes(offlineBanner), 'bandeau hors ligne');
    const from = b.sim.requests.length;
    await tab.click(fr['cloud.status.retry']);
    await until(() => b.sim.requests.slice(from).some(isGetUser), 'nouvelle vérification');
    await until(() => tab.text().includes(offlineBanner) && tab.offlineSpaces.length === 2, 'de nouveau hors ligne');
    expect(b.sim.requests.slice(from).filter(isRest)).toEqual([]);
  });
});

describe('V4.4 — perte du réseau pendant une session en ligne', () => {
  it('offline → bandeau, écritures refusées ; online → session vérifiée, chargement complet, récupération ; écritures de nouveau acceptées', async () => {
    const { b } = await user();
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application en ligne');
    const space = tab.spaces[0];
    await act(async () => void window.dispatchEvent(new Event('offline')));
    await until(() => tab.text().includes(fr['cloud.status.offline']), 'bandeau hors ligne en session');
    const draft = { name: 'Pendant la coupure', type: 'bank' as const, currency: 'MAD', initialBalance: 0, initialBalanceDate: TODAY, archived: false, includeInTotal: true, color: '#000', order: 9 };
    await expect(space.repo.createAccount(draft)).rejects.toBeInstanceOf(CloudOfflineError);
    expect(b.sim.requests.filter(isApply)).toEqual([]);
    const from = b.sim.requests.length;
    await act(async () => void window.dispatchEvent(new Event('online')));
    await until(() => !tab.text().includes(fr['cloud.status.offline']) && !tab.text().includes(fr['cloud.status.reconnecting']), 'retour en ligne');
    const after = b.sim.requests.slice(from);
    const i = { user: after.findIndex(isGetUser), data: after.findIndex(isData), pull: after.map(isPull).lastIndexOf(true) };
    expect(i.user).toBe(0);
    expect(i.data).toBeGreaterThan(i.user);
    expect(i.pull).toBeGreaterThan(after.map(isData).lastIndexOf(true));
    await space.repo.createAccount(draft);
    expect(b.sim.requests.filter(isApply)).toHaveLength(1);
  });

  it('session révoquée pendant la coupure → au retour : déconnexion locale, aucun chargement, cache supprimé', async () => {
    const { b, uid } = await user();
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application en ligne');
    await act(async () => void window.dispatchEvent(new Event('offline')));
    b.sim.revokedSessions.add(uid);
    const from = b.sim.requests.length;
    await act(async () => void window.dispatchEvent(new Event('online')));
    await until(() => tab.text().includes(fr['auth.err.sessionExpired']), 'session expirée');
    expect(b.sim.requests.slice(from).filter(isData)).toEqual([]);
    await until(async () => !(await b.databases()).includes(cloudCacheName(uid)), 'cache supprimé');
    expect(b.storage.getItem(OFFLINE_RECORD_KEY)).toBeNull();
  });
});

describe('V4.4 — déconnexion hors ligne (C0, item 13)', () => {
  it('locale immédiate ; message exact ; session, enregistrement et cache supprimés ; une seule tentative de révocation, aucune reprise', async () => {
    expect(fr['auth.signedOutOffline']).toBe('Déconnecté de cet appareil ; révocation sur le serveur impossible hors ligne.');
    const { b, uid } = await user();
    await firstOnlineUse(b);
    b.sim.down = true;
    const tab = await openApp(b);
    await until(() => inApp(tab) && tab.offlineSpaces.length === 1, 'application hors ligne');
    await tab.go('/settings');
    await until(() => tab.button(fr['auth.logout']) !== null, 'bouton de déconnexion');
    const from = b.sim.requests.length;
    await tab.click(fr['auth.logout']);
    await until(() => tab.text().includes(fr['auth.signedOutOffline']), 'message de déconnexion hors ligne');
    expect(readSdkSession(b.storage, b.storageKey)).toEqual({ status: 'absent' });
    expect(b.storage.getItem(OFFLINE_RECORD_KEY)).toBeNull();
    await until(async () => !(await b.databases()).includes(cloudCacheName(uid)), 'cache supprimé');
    const logouts = () => b.sim.requests.slice(from).filter((r) => r.path === '/auth/v1/logout');
    expect(logouts()).toHaveLength(1);
    // Aucune reprise différée, même après le retour du réseau.
    b.sim.down = false;
    await act(async () => void window.dispatchEvent(new Event('online')));
    await wait(300);
    expect(logouts()).toHaveLength(1);
    for (const k of [b.storageKey, `${b.storageKey}-user`, `${b.storageKey}-code-verifier`, OFFLINE_RECORD_KEY]) expect(b.storage.getItem(k), k).toBeNull(); // aucun jeton conservé
    // Nouveau démarrage hors ligne impossible : écran de connexion.
    await tab.unmount();
    b.sim.down = true;
    const again = await openApp(b);
    await until(() => again.host.querySelector('input[type="password"]') !== null, 'écran de connexion');
    expect(again.offlineSpaces).toHaveLength(0);
  });

  it('en ligne : déconnexion normale (pas de message hors ligne), enregistrement supprimé', async () => {
    const { b } = await user();
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application en ligne');
    expect(b.storage.getItem(OFFLINE_RECORD_KEY)).not.toBeNull();
    await tab.go('/settings');
    await until(() => tab.button(fr['auth.logout']) !== null, 'bouton de déconnexion');
    await tab.click(fr['auth.logout']);
    await until(() => tab.host.querySelector('input[type="password"]') !== null, 'écran de connexion');
    expect(tab.text()).not.toContain(fr['auth.signedOutOffline']);
    expect(b.storage.getItem(OFFLINE_RECORD_KEY)).toBeNull();
  });
});

describe('V4.4 A1-d — persistance du stockage', () => {
  it('refusée → information affichée (masquable), l’application reste utilisable ; accordée → rien', async () => {
    const { resetStoragePersistenceForTests } = await import('@/data/cloud/storagePersistence');
    resetStoragePersistenceForTests();
    const persist = vi.fn(async () => false);
    Object.defineProperty(navigator, 'storage', { configurable: true, value: { persisted: async () => false, persist } });
    const { b } = await user();
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application en ligne');
    await until(() => tab.text().includes(fr['cloud.storage.notPersisted']), 'information de persistance');
    expect(persist).toHaveBeenCalledTimes(1);
    const close = tab.host.querySelector('[data-storage-persistence] button') as HTMLButtonElement;
    await act(async () => close.click());
    expect(tab.text()).not.toContain(fr['cloud.storage.notPersisted']);
    expect(inApp(tab)).toBe(true);
    await tab.unmount();
    resetStoragePersistenceForTests();
    Object.defineProperty(navigator, 'storage', { configurable: true, value: { persisted: async () => false, persist: async () => true } });
    const tab2 = await openApp(b);
    await until(() => inApp(tab2), 'application en ligne');
    await wait(50);
    expect(tab2.text()).not.toContain(fr['cloud.storage.notPersisted']);
    resetStoragePersistenceForTests();
  });
});

describe('V4.4 (assainissement) — écritures d’un clic : échec signalé par un message, aucun rejet non intercepté', () => {
  /** Utilisateur avec le jeu de démonstration complet (taux, valorisations, alertes) et une catégorie archivée. */
  async function fullUser() {
    const b = simBrowser();
    browsers.push(b);
    const uid = randomUUID();
    const demo = generateDemoData(uid, TODAY);
    const archived = demo.categories.find((c) => !c.parentId && c.kind === 'expense')!;
    const data = { ...demo, settings: [{ ...demo.settings, onboarded: true, displayName: 'Nadia' }], categories: demo.categories.map((c) => (c.id === archived.id ? { ...c, archived: true } : c)) };
    await seed(b.sim.server, uid, data as never);
    b.seedSession(uid);
    return { b, uid };
  }
  function watchUnhandled() {
    const seen: unknown[] = [];
    const on = (reason: unknown) => void seen.push(reason);
    process.on('unhandledRejection', on);
    return { seen, stop: () => void process.off('unhandledRejection', on) };
  }
  const byLabel = (root: ParentNode, label: string) => [...root.querySelectorAll<HTMLElement>(`[aria-label="${label}"]`)][0] ?? null;
  const byText = (root: ParentNode, text: string) => [...root.querySelectorAll<HTMLElement>('button')].find((x) => x.textContent?.includes(text)) ?? null;
  /** Attend l'élément (pages chargées à la demande), puis clique. */
  async function press(el: HTMLElement | null | (() => HTMLElement | null), what: string) {
    const get = typeof el === 'function' ? el : () => el;
    await until(() => get() !== null, what);
    await act(async () => get()!.click());
    await wait(50);
  }
  /** Lot perdu au moment de l'envoi (issue inconnue, cas R5) : message « non confirmée », un seul lot, aucun rejet non intercepté. */
  async function unknownOutcome(path: string, act1: (tab: Awaited<ReturnType<typeof openApp>>) => Promise<void>) {
    const { b } = await fullUser();
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application en ligne', 15000);
    await tab.go(path);
    await wait(100);
    const unhandled = watchUnhandled();
    const from = b.sim.requests.length;
    b.sim.onRequest = (r) => {
      if (isApply(r)) b.sim.down = true;
    };
    try {
      await act1(tab);
      await until(() => document.body.textContent!.includes(fr['cloud.write.unconfirmed']), 'message « non confirmée »');
      await wait(50);
      expect(unhandled.seen).toEqual([]);
      expect(b.sim.requests.slice(from).filter(isApply)).toHaveLength(1);
    } finally {
      b.sim.onRequest = null;
      b.sim.down = false;
      unhandled.stop();
    }
    return { b, tab };
  }

  it('Paramètres — réactivation d’une catégorie', async () => {
    await unknownOutcome('/settings', async (tab) => {
      const box = () => [...tab.host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((x) => x.parentElement?.textContent?.includes(fr['cat.showArchived'])) ?? null;
      await until(() => box() !== null, 'page des paramètres (chargée à la demande)');
      await press(box(), 'case « afficher les catégories archivées »');
      await press(() => byLabel(tab.host, fr['common.reactivate']), 'bouton « Réactiver »');
    });
  });

  it('Paramètres — suppression d’un taux de change', async () => {
    await unknownOutcome('/settings', async (tab) => press(() => byLabel(tab.host, fr['rate.delete']), 'bouton « Supprimer le taux »'));
  });

  it('Patrimoine — suppression d’une valorisation', async () => {
    await unknownOutcome('/net-worth', async (tab) => press(() => byLabel(tab.host, fr['nw.deleteValuation']), 'bouton « Supprimer la valorisation »'));
  });

  const openNotifications = async (tab: Awaited<ReturnType<typeof openApp>>) => {
    const trigger = () => [...tab.host.querySelectorAll<HTMLElement>('button[aria-label]')].find((x) => x.getAttribute('aria-label')!.startsWith(fr['shell.notifications'])) ?? null;
    await press(trigger, 'bouton « Notifications »');
  };
  const notificationItem = () => {
    const hide = byLabel(document.body, fr['shell.hide']);
    return hide?.parentElement?.querySelector<HTMLElement>('button:not([aria-label])') ?? null;
  };

  it('Notifications — tout marquer comme lu', async () => {
    await unknownOutcome('/', async (tab) => {
      await openNotifications(tab);
      await press(() => byText(document.body, fr['shell.markAllRead']), 'bouton « Tout marquer comme lu »');
    });
  });

  it('Notifications — marquer une alerte comme lue (ouverture)', async () => {
    await unknownOutcome('/', async (tab) => {
      await openNotifications(tab);
      await press(notificationItem, 'alerte');
    });
  });

  it('Notifications — masquer une alerte', async () => {
    await unknownOutcome('/', async (tab) => {
      await openNotifications(tab);
      await press(() => byLabel(document.body, fr['shell.hide']), 'bouton « Masquer »');
    });
  });

  const chooseLanguage = async (tab: Awaited<ReturnType<typeof openApp>>, lang: string) => {
    await until(() => tab.host.querySelector('#nx-language') !== null, 'sélecteur de langue');
    const select = tab.host.querySelector<HTMLSelectElement>('#nx-language');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, lang);
      select!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await wait(50);
  };

  it('Paramètres — langue : issue inconnue → message, langue NON changée, aucun rejet non intercepté', async () => {
    const { b, tab } = await unknownOutcome('/settings', async (t) => chooseLanguage(t, 'en'));
    expect(tab.host.querySelector<HTMLSelectElement>('#nx-language')!.value).toBe('fr');
    expect(tab.text()).toContain(fr['nav.settings']);
    expect(b.sim.requests.filter(isApply)).toHaveLength(1);
  });

  it('Paramètres — langue : perte du réseau en session → message « consultation seule », rien d’envoyé, langue inchangée', async () => {
    const { b } = await fullUser();
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application en ligne', 15000);
    await tab.go('/settings');
    await wait(100);
    await act(async () => void window.dispatchEvent(new Event('offline')));
    await until(() => tab.text().includes(fr['cloud.status.offline']), 'bandeau hors ligne en session');
    const unhandled = watchUnhandled();
    try {
      await chooseLanguage(tab, 'en');
      await until(() => tab.text().includes(fr['cloud.offline.write']), 'message d’écriture refusée');
      expect(tab.text().split(fr['cloud.offline.write']).length - 1).toBe(1);
      expect(unhandled.seen).toEqual([]);
      expect(tab.host.querySelector<HTMLSelectElement>('#nx-language')!.value).toBe('fr');
      expect(b.sim.requests.filter(isApply)).toEqual([]);
    } finally {
      unhandled.stop();
      await act(async () => void window.dispatchEvent(new Event('online')));
    }
  });
});

describe('V4.4 (assainissement) — risque R5 du cadrage : lot à l’issue inconnue, puis rechargement de la page', () => {
  it('lot APPLIQUÉ, réponse perdue, page rechargée → la donnée est là (chargement complet), le lot n’est ni renvoyé ni résolu', async () => {
    const { b, uid } = await user();
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application en ligne');
    // Le lot de l'application atteint le serveur (appliqué), puis la réponse est perdue.
    let delivered = false;
    b.sim.onRequest = async (r) => {
      if (!isApply(r) || delivered) return;
      delivered = true;
      await b.sim.fetch('http://simulateur.invalid/rest/v1/rpc/apply_changeset', { method: 'POST', headers: r.headers, body: JSON.stringify(r.body) });
      b.sim.down = true;
    };
    const privacy = () => tab.host.querySelector<HTMLButtonElement>(`button[aria-label="${fr['shell.privacyMode']}"]`)!;
    await act(async () => privacy().click());
    await until(() => tab.text().includes(fr['cloud.write.unconfirmed']), 'message « non confirmée »');
    expect((b.sim.server.rows(uid, 'settings')[0] as { privacyMode: boolean }).privacyMode).toBe(true); // appliqué
    b.sim.onRequest = null;
    await tab.unmount(); // rechargement : le lot en mémoire disparaît avec l'onglet (décision F)
    b.sim.down = false;
    const from = b.sim.requests.length;
    const tab2 = await openApp(b);
    await until(() => inApp(tab2), 'application rechargée');
    await wait(100);
    expect((await tab2.spaces[0].reader.snapshot())!.settings.privacyMode).toBe(true);
    expect(tab2.host.querySelector(`button[aria-label="${fr['shell.privacyMode']}"]`)!.getAttribute('aria-pressed')).toBe('true');
    expect(b.sim.requests.slice(from).filter(isApply)).toEqual([]);
    expect(b.sim.requests.slice(from).filter((r) => r.path === '/rest/v1/rpc/resolve_changeset')).toEqual([]);
  });

  it('lot perdu AVANT le serveur, page rechargée → rien appliqué, rien renvoyé ni résolu ; l’écriture suivante part dans un NOUVEAU lot', async () => {
    const { b, uid } = await user();
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application en ligne');
    const privacy = () => tab.host.querySelector<HTMLButtonElement>(`button[aria-label="${fr['shell.privacyMode']}"]`)!;
    b.sim.onRequest = (r) => {
      if (isApply(r)) b.sim.down = true;
    };
    await act(async () => privacy().click());
    await until(() => tab.text().includes(fr['cloud.write.unconfirmed']), 'message « non confirmée »');
    const lost = b.sim.requests.filter(isApply).map((r) => (r.body as { p_changeset?: { changesetId?: string } }).p_changeset?.changesetId);
    b.sim.onRequest = null;
    await tab.unmount();
    b.sim.down = false;
    const from = b.sim.requests.length;
    const tab2 = await openApp(b);
    await until(() => inApp(tab2), 'application rechargée');
    await wait(100);
    expect((b.sim.server.rows(uid, 'settings')[0] as { privacyMode: boolean }).privacyMode).toBe(false);
    expect(b.sim.requests.slice(from).filter(isApply)).toEqual([]);
    expect(b.sim.requests.slice(from).filter((r) => r.path === '/rest/v1/rpc/resolve_changeset')).toEqual([]);
    const privacy2 = tab2.host.querySelector<HTMLButtonElement>(`button[aria-label="${fr['shell.privacyMode']}"]`)!;
    await act(async () => privacy2.click());
    await until(() => privacy2.getAttribute('aria-pressed') === 'true', 'mode confidentialité activé');
    const sent = b.sim.requests.slice(from).filter(isApply).map((r) => (r.body as { p_changeset?: { changesetId?: string } }).p_changeset?.changesetId);
    expect(sent).toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(sent[0]).not.toBe(lost[0]);
  });
});

describe('V4.4 — démarrage hors ligne IMMÉDIAT : jeton d’accès expiré, SDK 2.119.0 en nouvelles tentatives de renouvellement', () => {
  const isToken = (r: RecordedRequest) => r.method === 'POST' && r.path === '/auth/v1/token';
  /** Première utilisation en ligne, puis jeton d'accès expiré (plus d'une heure sans utilisation). */
  async function expiredUser() {
    const { b, uid } = await user();
    await firstOnlineUse(b);
    b.seedSession(uid, undefined, { expired: true });
    return { b, uid };
  }

  it('navigateur hors ligne : consultation seule en moins de 2 s, AVANT la fin de l’initialisation ; aucune requête de données ; retour du réseau → vérification, chargement, espace en ligne', async () => {
    const { b, uid } = await expiredUser();
    b.sim.down = true;
    const n0 = b.sim.requests.length;
    const start = Date.now();
    const tab = await openApp(b, { autoRefreshToken: true, network: createNetworkCheck({ isOffline: () => b.sim.down }) });
    await until(() => tab.text().includes(offlineBanner), 'bandeau hors ligne', 2000);
    expect(Date.now() - start).toBeLessThan(2000);
    expect(tab.initSettled()).toBe(false); // le SDK réessaie toujours le renouvellement
    const during = b.sim.requests.slice(n0);
    expect(during.some(isToken)).toBe(true);
    expect(during.filter((r) => !isToken(r))).toEqual([]); // ni données, ni getUser
    expect(tab.transports()).toBe(0);
    expect(tab.spaces).toHaveLength(0);
    expect(tab.offlineSpaces.map((s) => s.userId)).toEqual([uid]);
    // Retour du réseau : reprise normale (renouvellement par le SDK, getUser, chargement complet).
    const n1 = b.sim.requests.length;
    b.sim.down = false;
    await act(async () => void window.dispatchEvent(new Event('online')));
    await until(() => tab.spaces.length === 1 && !tab.text().includes(offlineBanner) && inApp(tab), 'espace en ligne', 15_000);
    expect(tab.initSettled()).toBe(true);
    const after = b.sim.requests.slice(n1);
    const iGetUser = after.findIndex(isGetUser);
    expect(iGetUser).toBeGreaterThan(after.findIndex(isToken));
    expect(after.findIndex(isData)).toBeGreaterThan(iGetUser);
    expect(tab.transports()).toBe(1);
  });

  it('session révoquée pendant la coupure : au retour du réseau, connexion « session expirée » ; cache, enregistrement et session du SDK supprimés (qualification navigateur finale)', async () => {
    const { b, uid } = await expiredUser();
    b.sim.down = true;
    const tab = await openApp(b, { autoRefreshToken: true, network: createNetworkCheck({ isOffline: () => b.sim.down }) });
    await until(() => tab.text().includes(offlineBanner), 'bandeau hors ligne', 2000);
    expect(await b.databases()).toContain(cloudCacheName(uid));
    b.sim.refreshTokens.clear(); // session révoquée côté serveur pendant la coupure
    const n1 = b.sim.requests.length;
    b.sim.down = false;
    await act(async () => void window.dispatchEvent(new Event('online')));
    await until(() => tab.text().includes(fr['auth.err.sessionExpired']), 'connexion « session expirée »', 15_000);
    await until(async () => !(await b.databases()).includes(cloudCacheName(uid)), 'cache supprimé');
    expect(tab.text()).not.toContain(offlineBanner);
    expect(b.storage.getItem(OFFLINE_RECORD_KEY)).toBeNull();
    expect(b.sim.requests.slice(n1).filter(isData)).toEqual([]);
    expect(tab.spaces).toHaveLength(0);
  });

  it('jeton d’accès NON expiré, réseau coupé : une seule décision, aucune boucle (la session initiale lue dans le stockage n’est pas un retour du réseau)', async () => {
    const { b } = await user();
    await firstOnlineUse(b);
    b.sim.down = true;
    const n0 = b.sim.requests.length;
    const tab = await openApp(b, { autoRefreshToken: true, network: createNetworkCheck({ isOffline: () => b.sim.down }) });
    await until(() => tab.text().includes(offlineBanner), 'bandeau hors ligne', 2000);
    await wait(600);
    expect(tab.initSettled()).toBe(true);
    expect(tab.offlineSpaces).toHaveLength(1);
    expect(b.sim.requests.slice(n0).filter(isGetUser).length).toBeLessThanOrEqual(1);
    expect(tab.text()).toContain(offlineBanner);
  });

  it('accès refusé (dernière vérification > 7 jours) : refus affiché en moins de 2 s, aucun espace', async () => {
    const { b } = await expiredUser();
    b.storage.setItem(OFFLINE_RECORD_KEY, JSON.stringify({ ...JSON.parse(b.storage.getItem(OFFLINE_RECORD_KEY)!), verifiedAt: Date.now() - 8 * DAY, maxSeenAt: Date.now() - 8 * DAY }));
    b.sim.down = true;
    const start = Date.now();
    const tab = await openApp(b, { autoRefreshToken: true, network: createNetworkCheck({ isOffline: () => b.sim.down }) });
    await until(() => tab.text().includes(fr['auth.err.offlineRefused']), 'refus', 2000);
    expect(Date.now() - start).toBeLessThan(2000);
    expect(tab.initSettled()).toBe(false);
    expect(tab.offlineSpaces).toHaveLength(0);
    expect(tab.spaces).toHaveLength(0);
  });

  it('navigateur « en ligne » mais service injoignable : constat par la requête de joignabilité → consultation seule avant la fin de l’initialisation', async () => {
    const { b } = await expiredUser();
    b.sim.down = true;
    let probes = 0;
    const network = createNetworkCheck({ isOffline: () => false, probe: async () => (probes++, b.sim.down ? 'unreachable' : 'reachable'), delayMs: 200 });
    const start = Date.now();
    const tab = await openApp(b, { autoRefreshToken: true, network });
    await until(() => tab.text().includes(offlineBanner), 'bandeau hors ligne', 3000);
    expect(Date.now() - start).toBeLessThan(3000);
    expect(tab.initSettled()).toBe(false);
    expect(probes).toBe(1); // un seul constat, partagé par le démarrage et la barrière
    expect(tab.transports()).toBe(0);
  });

  it('en ligne (inchangé) : renouvellement, vérification, chargement ; aucune requête de joignabilité, aucun espace hors ligne', async () => {
    const { b } = await expiredUser();
    let probes = 0;
    const network = createNetworkCheck({ isOffline: () => false, probe: async () => (probes++, 'reachable') });
    const tab = await openApp(b, { autoRefreshToken: true, network });
    await until(() => tab.spaces.length === 1 && inApp(tab), 'espace en ligne');
    await wait(1700); // au-delà du délai avant la requête de joignabilité
    expect(probes).toBe(0);
    expect(tab.offlineSpaces).toHaveLength(0);
    expect(tab.text()).not.toContain(offlineBanner);
  });

  it('service de nouveau joignable pendant les nouvelles tentatives, navigateur toujours « hors ligne » : le renouvellement abouti reprend la vérification complète', async () => {
    const { b } = await expiredUser();
    b.sim.down = true;
    let offlineFlag = true;
    const tab = await openApp(b, { autoRefreshToken: true, network: createNetworkCheck({ isOffline: () => offlineFlag }) });
    await until(() => tab.text().includes(offlineBanner), 'bandeau hors ligne', 2000);
    b.sim.down = false; // aucun événement « online » : seul le SDK le constate (TOKEN_REFRESHED)
    offlineFlag = false;
    await until(() => tab.spaces.length === 1 && !tab.text().includes(offlineBanner), 'espace en ligne', 15_000);
    expect(tab.transports()).toBe(1);
  });
});
