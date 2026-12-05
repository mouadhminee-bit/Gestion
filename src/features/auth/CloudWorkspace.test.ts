// @vitest-environment jsdom
/**
 * V3.5 — branchement de `CloudRepository` et onboarding Cloud, dans l'interface RÉELLE :
 * `CloudApp` → barrière de session → chargement initial (V3.4) → espace de données
 * (`CloudRepository(uid, HttpTransport)` + lecteur d'affichage, option O1) → `Workspace`
 * (onboarding ou application NEXORA).
 *
 * Vrai client Supabase (supabase-js, auth-js) ; serveur PostgREST / Auth simulé (lecture et
 * fonctions d'écriture `apply_changeset` / `resolve_changeset`) ; caches dans fake-indexeddb.
 * Données fictives ; aucune requête réelle, aucun accès DEV/PROD. Le comportement d'un vrai
 * navigateur (IndexedDB, multi-onglets) relève de V3.7.
 */
import { randomUUID } from 'node:crypto';
import { IDBKeyRange } from 'fake-indexeddb';
import { act, createElement as h, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { ToastProvider } from '@/components/ui/Toast';
import { ConfirmProvider } from '@/components/ui/Dialog';
import { selectBackend } from '@/data/backend';
import { cloudCacheName } from '@/data/cloud/CloudCacheDB';
import { CloudFeatureUnavailableError, createCloudWorkspacePort, type CloudWorkspace, type CloudWorkspacePort } from '@/data/cloud/cloudWorkspace';
import { HttpTransport } from '@/data/cloud/HttpTransport';
import { HttpReadSource } from '@/data/cloud/HttpReadSource';
import { keyString, type CloudTransport } from '@/data/cloud/transport';
import { versionMapKey } from '@/data/baseVersions';
import type { TableName } from '@/data/tables';
import { generateDemoData } from '@/data/demo';
import { LAST_ACCOUNT_KEY, MONTH_KEY } from '@/app/uiState';
import fr from '@/i18n/locales/fr';
import { simBrowser, type SimBrowser } from '@/test/cloudBrowser';
import { commitAs, del, put, seed, TODAY } from '@/test/cloudData';
import type { RecordedRequest } from '@/test/postgrestSimulator';
import CloudApp from './CloudApp';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// API absentes de jsdom, utilisées par les composants (aucun effet sur les données).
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

/** Attend qu'une condition soit vraie (timers réels, rendus React compris). */
async function until(cond: () => boolean | Promise<boolean>, what: string, ms = 6000) {
  const start = Date.now();
  while (!(await cond())) {
    if (Date.now() - start > ms) throw new Error(`délai dépassé : ${what}`);
    await act(async () => new Promise((r) => setTimeout(r, 5)));
  }
}

const isApply = (r: RecordedRequest) => r.method === 'POST' && r.path === '/rest/v1/rpc/apply_changeset';
const applied = (b: SimBrowser) => b.sim.requests.filter(isApply);
const opTables = (r: RecordedRequest) => [...new Set((r.body as { p_changeset: { ops: { table: string }[] } }).p_changeset.ops.map((o) => o.table))].sort();

/** Un onglet de l'application en mode Cloud (fournisseurs de `App`, `CloudApp` réel). */
async function openApp(b: SimBrowser, options: { wrapTransport?: (t: CloudTransport) => CloudTransport; strict?: boolean; sync?: boolean } = {}) {
  const { client, cloud } = b.tab();
  const http = new HttpTransport(client);
  // V4.2 : `sync` → synchronisation incrémentale réelle (HttpReadSource, déclencheurs du navigateur jsdom).
  const port = createCloudWorkspacePort({ transport: options.wrapTransport ? options.wrapTransport(http) : http, indexedDB: b.factory, IDBKeyRange, ...(options.sync ? { source: new HttpReadSource(client) } : {}) });
  const spaces: CloudWorkspace[] = [];
  const closed: string[] = [];
  const workspace: CloudWorkspacePort = {
    open(userId) {
      const s = port.open(userId);
      spaces.push(s);
      return { ...s, close: () => (closed.push(userId), s.close()) };
    },
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const app = h(I18nProvider, null, h(TooltipProvider, null, h(ToastProvider, null, h(ConfirmProvider, null, h(CloudApp, { selection: selectBackend({}), auth: client.auth, cloud, workspace })))));
  await act(async () => root.render(options.strict ? h(StrictMode, null, app) : app));
  const text = () => host.textContent ?? '';
  const button = (label: string) => [...host.querySelectorAll('button')].find((x) => x.textContent?.includes(label)) ?? null;
  return {
    client,
    host,
    spaces,
    closed,
    text,
    button,
    /** Dernier espace de données ouvert (dépôt d'écriture de la session). */
    space: () => spaces[spaces.length - 1],
    async click(label: string) {
      const el = button(label);
      expect(el, `bouton « ${label} »`).toBeTruthy();
      await act(async () => el!.click());
    },
    async type(input: HTMLInputElement, value: string) {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      await act(async () => {
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    },
    async go(path: string) {
      await act(async () => {
        window.location.hash = `#${path}`;
      });
    },
  };
}
type AppTab = Awaited<ReturnType<typeof openApp>>;

/** Application affichée (coque de navigation présente). */
const inApp = (tab: AppTab) => tab.text().includes(fr['nav.settings']) && !tab.text().includes(fr['onb.fresh']);

/** Nouvel utilisateur (profil créé à l'inscription, aucune autre donnée), session stockée. */
function newUser() {
  const b = simBrowser();
  browsers.push(b);
  const uid = randomUUID();
  b.sim.server.registerUser(uid);
  b.seedSession(uid);
  return { b, uid };
}

/** Onboarding Cloud complet par l'interface (prénom, puis « Démarrer »). */
async function onboard(tab: AppTab, name = 'Sara') {
  await until(() => tab.text().includes(fr['onb.fresh']), 'accueil Cloud');
  await tab.click(fr['onb.fresh']);
  await tab.type(tab.host.querySelector('input') as HTMLInputElement, name);
  await tab.click(fr['onb.start']);
}

describe('V3.5 — onboarding Cloud (nouvel utilisateur)', () => {
  it('T1–T3 : chargement, accueil sans démo, onboarding par lots via HttpTransport, application affichée sans rechargement', async () => {
    const { b, uid } = newUser();
    const tab = await openApp(b);
    await until(() => tab.text().includes(fr['onb.fresh']), 'accueil Cloud');
    // T1 : espace ouvert APRÈS le chargement, sur le cache de l'utilisateur ; démo désactivée.
    expect(tab.spaces.map((s) => s.userId)).toEqual([uid]);
    expect(tab.text()).not.toContain(fr['onb.demo']);
    expect(tab.button(fr['auth.logout'])).toBeTruthy();
    expect(applied(b)).toHaveLength(0); // aucune écriture avant l'action de l'utilisateur

    await onboard(tab);
    // T3 : l'application remplace l'accueil sans rechargement (lecteur suivi par Dexie).
    await until(() => inApp(tab), 'application après onboarding');

    // T2 : 1er lot = profil + paramètres + catégories initiales (jamais `meta`), puis les lots
    // des paramètres, du premier compte et de la fin d'onboarding (parcours inchangé, A1).
    const lots = applied(b);
    expect(lots.map(opTables)).toEqual([['categories', 'profiles', 'user_settings'], ['user_settings'], ['accounts'], ['user_settings']]);
    for (const r of lots) expect(JSON.stringify(r.body)).not.toContain('schemaVersion');
    const server = b.sim.server;
    expect(server.rows(uid, 'settings')).toHaveLength(1);
    expect((server.rows(uid, 'settings')[0] as { onboarded: boolean; displayName: string }).onboarded).toBe(true);
    expect((server.rows(uid, 'settings')[0] as { displayName: string }).displayName).toBe('Sara');
    expect(server.rows(uid, 'accounts')).toHaveLength(1);
    expect(server.rows(uid, 'categories').length).toBeGreaterThan(0);
    // Affichage = données confirmées du serveur.
    const snap = await tab.space().reader.snapshot();
    expect(snap?.accounts.map((a) => a.id)).toEqual(server.rows(uid, 'accounts').map((a) => (a as { id: string }).id));
    expect(snap?.categories).toHaveLength(server.rows(uid, 'categories').length);
    // Base locale jamais ouverte : seules les bases de ce navigateur, et uniquement le cache.
    expect(await b.databases()).toEqual([cloudCacheName(uid)]);
  });

  it('T3 : une écriture n’apparaît qu’une fois confirmée par le serveur, puis sans rechargement', async () => {
    const { b } = newUser();
    let hold: Promise<void> | null = null;
    let release = () => {};
    const tab = await openApp(b, {
      wrapTransport: (t) => ({
        kind: t.kind,
        async commit(c) {
          // Lot APPLIQUÉ par le serveur, confirmation retenue : il ne doit pas être affiché.
          const r = await t.commit(c);
          if (hold) await hold;
          return r;
        },
        resolve: (id, u) => t.resolve(id, u),
      }),
    });
    await onboard(tab);
    await until(() => inApp(tab), 'application');
    await tab.go('/accounts');
    await until(() => tab.text().includes(fr['nav.accounts']), 'page des comptes');
    hold = new Promise<void>((r) => (release = r));
    const before = applied(b).length;
    let done = false;
    const pending = tab.space().repo.createAccount({ name: 'Épargne Cloud', type: 'savings', currency: 'MAD', initialBalance: 0, initialBalanceDate: TODAY, archived: false, includeInTotal: true, color: '#5271FF', order: 1 }).then(() => (done = true));
    await until(() => applied(b).length === before + 1, 'lot envoyé');
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(done).toBe(false);
    expect(b.sim.server.rows(tab.space().userId, 'accounts')).toHaveLength(2); // appliqué côté serveur…
    expect(tab.text()).not.toContain('Épargne Cloud'); // …mais non confirmé à l'appareil : invisible
    hold = null;
    release();
    await pending;
    await until(() => tab.text().includes('Épargne Cloud'), 'compte affiché après confirmation');
  });

  it('T5 : onboarding interrompu (réseau) → message traduit, accueil conservé ; la reprise aboutit sans doublon', async () => {
    const { b, uid } = newUser();
    let n = 0;
    b.sim.onRequest = (r) => {
      if (isApply(r) && ++n === 2) b.sim.respondNext({ network: true }); // 2e lot : réponse perdue
    };
    const tab = await openApp(b);
    await onboard(tab);
    await until(() => tab.text().includes(fr['cloud.write.unconfirmed']), 'message d’enregistrement non confirmé');
    expect(tab.text()).not.toContain('Failed to fetch');
    expect(tab.text()).not.toContain('settings');
    expect(inApp(tab)).toBe(false);
    // Reprise : la saisie est conservée ; le lot non confirmé est résolu avant toute écriture.
    await tab.click(fr['onb.start']);
    await until(() => inApp(tab), 'application après reprise');
    expect(b.sim.requests.some((r) => r.path === '/rest/v1/rpc/resolve_changeset')).toBe(true);
    expect(b.sim.server.rows(uid, 'accounts')).toHaveLength(1);
    expect(b.sim.server.rows(uid, 'settings')).toHaveLength(1);
  });
});

describe('V3.5 — utilisateur déjà configuré, désactivations, compte', () => {
  async function existingUser() {
    const b = simBrowser();
    browsers.push(b);
    const uid = randomUUID();
    await seed(b.sim.server, uid, { settings: [{ ...generateDemoData(uid, TODAY).settings, onboarded: true, displayName: 'Nadia' }] } as never);
    b.seedSession(uid);
    return { b, uid };
  }

  it('T4 : utilisateur configuré → application directement, aucune écriture', async () => {
    const { b } = await existingUser();
    const before = applied(b).length;
    const tab = await openApp(b, { strict: true });
    await until(() => inApp(tab), 'application');
    expect(tab.text()).not.toContain(fr['onb.fresh']);
    expect(applied(b).length).toBe(before);
    // Mode strict : chaque montage a son propre espace ; les précédents sont fermés.
    expect(tab.closed.length).toBe(tab.spaces.length - 1);
  });

  it('T7 : démo, restauration et pièces jointes indisponibles (interface ET dépôt) ; export conservé', async () => {
    const { b } = await existingUser();
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application');
    await tab.go('/settings');
    await until(() => tab.text().includes(fr['set.exportBackup']), 'paramètres');
    expect(tab.host.querySelector('[data-testid="restore-input"]')).toBeNull();
    expect(tab.text()).not.toContain(fr['set.restoreBackup']);
    expect(tab.text()).not.toContain(fr['set.resetDemo']);
    expect(tab.text()).toContain(fr['cloud.limited']);
    // Formulaire d'opération : aucun champ de pièce jointe.
    await tab.click(fr['shell.addTransaction']);
    await until(() => !!document.querySelector('[role="dialog"]'), 'formulaire');
    const more = document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-expanded="false"]');
    expect(more).toBeTruthy();
    await act(async () => more!.click()); // section « plus d'options » (notes, pièce jointe)
    await until(() => (document.querySelector('[role="dialog"]')?.textContent ?? '').includes(fr['common.notes']), 'options détaillées');
    expect(document.querySelector('[role="dialog"]')!.textContent).not.toContain(fr['form.attachment']);
    expect(document.querySelector('[role="dialog"] input[type="file"]')).toBeNull();
    // Dépôt : refus explicite, aucune requête.
    const repo = tab.space().repo;
    const before = b.sim.requests.length;
    await expect(repo.addAttachment(randomUUID(), new File(['x'], 'r.pdf', { type: 'application/pdf' }))).rejects.toBeInstanceOf(CloudFeatureUnavailableError);
    await expect(repo.restoreBackup({})).rejects.toBeInstanceOf(CloudFeatureUnavailableError);
    await expect(repo.replaceWithSnapshot(generateDemoData(repo.userId, TODAY))).rejects.toBeInstanceOf(CloudFeatureUnavailableError);
    expect(b.sim.requests.length).toBe(before);
    expect((await tab.space().reader.snapshot())?.transactions).toHaveLength(0);
  });

  it('T8 : déconnexion depuis « Compte » → connexion, cache supprimé, états d’interface effacés', async () => {
    const { b, uid } = await existingUser();
    sessionStorage.setItem('nexora.tx-filters', JSON.stringify({ q: 'loyer Nadia' }));
    sessionStorage.setItem(MONTH_KEY, '2026-03');
    localStorage.setItem(LAST_ACCOUNT_KEY, randomUUID());
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application');
    await tab.go('/settings');
    await until(() => tab.text().includes(fr['cloud.signedInAs'].replace('{email}', `${uid.slice(0, 8)}@exemple.invalid`)), 'section Compte');
    await tab.click(fr['auth.logout']);
    await until(() => !!tab.host.querySelector('#auth-email'), 'écran de connexion');
    await until(async () => !(await b.databases()).includes(cloudCacheName(uid)), 'cache supprimé');
    expect(tab.closed).toEqual([uid]);
    expect(sessionStorage.getItem('nexora.tx-filters')).toBeNull();
    expect(sessionStorage.getItem(MONTH_KEY)).toBeNull();
    expect(localStorage.getItem(LAST_ACCOUNT_KEY)).toBeNull();
  });

  it('T8 : changement de compte → nouvel espace pour B, espace de A fermé, aucune donnée de A affichée', async () => {
    const { b, uid } = await existingUser();
    const u2 = randomUUID();
    await seed(b.sim.server, u2, { settings: [{ ...generateDemoData(u2, TODAY).settings, onboarded: true, displayName: 'Karim' }] } as never);
    const tab = await openApp(b);
    await until(() => inApp(tab), 'application A');
    await act(async () => {
      await tab.client.auth.setSession({ access_token: (await import('@/test/postgrestSimulator')).userToken(u2), refresh_token: 'rafraichissement-fictif' });
    });
    await until(() => tab.spaces.length === 2 && inApp(tab), 'application B');
    expect(tab.spaces.map((s) => s.userId)).toEqual([uid, u2]);
    expect(tab.closed).toEqual([uid]);
    await until(async () => (await b.databases()).join() === cloudCacheName(u2), 'seul le cache de B subsiste');
    expect((await tab.space().reader.snapshot())?.settings.displayName).toBe('Karim');
  });

  it('T9 : déconnexion dans un autre onglet → retour à la connexion, aucun écran d’erreur bloquant', async () => {
    const { b, uid } = await existingUser();
    const tabA = await openApp(b);
    await until(() => inApp(tabA), 'application onglet A');
    const tabB = await openApp(b);
    await until(() => inApp(tabB), 'application onglet B');
    await tabB.go('/settings');
    await until(() => !!tabB.button(fr['auth.logout']), 'section Compte B');
    await tabB.click(fr['auth.logout']);
    await until(() => !!tabA.host.querySelector('#auth-email'), 'onglet A : écran de connexion');
    expect(tabA.text()).not.toContain(fr['app.error.title']);
    await until(async () => !(await b.databases()).includes(cloudCacheName(uid)), 'cache supprimé');
  });
});

describe('V4.2 — synchronisation incrémentale dans l’application (vrai SDK, serveur simulé)', () => {
  const isPull = (r: RecordedRequest) => r.method === 'POST' && r.path === '/rest/v1/rpc/pull_changes';
  const isRead = (r: RecordedRequest) => (r.method === 'GET' || r.method === 'HEAD') && r.path.startsWith('/rest/v1/') && !r.path.startsWith('/rest/v1/rpc/');
  const online = () => act(async () => void window.dispatchEvent(new Event('online')));
  const subOf = (r: RecordedRequest) => JSON.parse(Buffer.from(String(r.headers.authorization).split('.')[1], 'base64url').toString()).sub;

  async function configured() {
    const b = simBrowser();
    browsers.push(b);
    const uid = randomUUID();
    await seed(b.sim.server, uid, { settings: [{ ...generateDemoData(uid, TODAY).settings, onboarded: true, displayName: 'Nadia' }], accounts: generateDemoData(uid, TODAY).accounts } as never);
    b.seedSession(uid);
    return { b, uid };
  }
  const newAccount = (uid: string, name: string) => ({ ...generateDemoData(uid, TODAY).accounts[0], id: randomUUID(), name });

  it('création, modification puis suppression faites ailleurs : affichées SANS rechargement après un déclenchement (retour du réseau)', async () => {
    const { b, uid } = await configured();
    const tab = await openApp(b, { sync: true });
    await until(() => inApp(tab), 'application');
    await tab.go('/accounts');
    const reads = b.sim.requests.filter(isRead).length;
    const server = b.sim.server;
    const acc = newAccount(uid, 'Créé sur un autre appareil');
    await commitAs(server, uid, [put('accounts', acc)]);
    await online();
    await until(() => tab.text().includes('Créé sur un autre appareil'), 'création affichée');
    await commitAs(server, uid, [put('accounts', { ...acc, name: 'Renommé ailleurs' }, 1)]);
    await online();
    await until(() => tab.text().includes('Renommé ailleurs') && !tab.text().includes('Créé sur un autre appareil'), 'modification affichée');
    await commitAs(server, uid, [del('accounts', acc.id, 2)]);
    await online();
    await until(() => !tab.text().includes('Renommé ailleurs'), 'suppression propagée');
    // Aucun rechargement : pas une seule nouvelle lecture de table, uniquement pull_changes.
    expect(b.sim.requests.filter(isRead).length).toBe(reads);
    expect(b.sim.requests.filter(isPull).length).toBeGreaterThanOrEqual(4); // borne du chargement + 3 synchronisations
    expect(tab.spaces).toHaveLength(1);
  });

  it('retour au premier plan : une synchronisation ; l’écriture locale suivante part de la version récupérée (aucun conflit)', async () => {
    const { b, uid } = await configured();
    const tab = await openApp(b, { sync: true });
    await until(() => inApp(tab), 'application');
    const acc = newAccount(uid, 'Venu d’ailleurs');
    await commitAs(b.sim.server, uid, [put('accounts', acc)]);
    const pulls = b.sim.requests.filter(isPull).length;
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    await until(async () => (await tab.space().reader.snapshot())!.accounts.some((a) => a.id === acc.id), 'compte récupéré');
    expect(b.sim.requests.filter(isPull).length).toBe(pulls + 1);
    await tab.space().repo.updateAccount(acc.id, { name: 'Modifié ici' });
    expect(b.sim.server.entry(uid, 'accounts', acc.id)).toMatchObject({ version: 2, row: { name: 'Modifié ici' } });
  });

  it('déconnexion : synchronisation arrêtée (plus aucune requête), cache supprimé et jamais recréé', async () => {
    const { b, uid } = await configured();
    const tab = await openApp(b, { sync: true });
    await until(() => inApp(tab), 'application');
    const sync = tab.space().sync!;
    await tab.go('/settings');
    await until(() => !!tab.button(fr['auth.logout']), 'section Compte');
    await tab.click(fr['auth.logout']);
    await until(() => !!tab.host.querySelector('#auth-email'), 'écran de connexion');
    await until(async () => !(await b.databases()).includes(cloudCacheName(uid)), 'cache supprimé');
    expect(sync.isStopped).toBe(true);
    const pulls = b.sim.requests.filter(isPull).length;
    await online();
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(b.sim.requests.filter(isPull).length).toBe(pulls);
    expect(await b.databases()).not.toContain(cloudCacheName(uid));
  });

  it('changement de compte : la synchronisation de l’ancien compte s’arrête ; seules des requêtes du nouveau compte', async () => {
    const { b, uid } = await configured();
    const u2 = randomUUID();
    await seed(b.sim.server, u2, { settings: [{ ...generateDemoData(u2, TODAY).settings, onboarded: true, displayName: 'Karim' }] } as never);
    const tab = await openApp(b, { sync: true });
    await until(() => inApp(tab), 'application A');
    const syncA = tab.space().sync!;
    await act(async () => {
      await tab.client.auth.setSession({ access_token: (await import('@/test/postgrestSimulator')).userToken(u2), refresh_token: 'rafraichissement-fictif' });
    });
    await until(() => tab.spaces.length === 2 && inApp(tab), 'application B');
    expect(syncA.isStopped).toBe(true);
    const from = b.sim.requests.length;
    await commitAs(b.sim.server, uid, [put('accounts', newAccount(uid, 'Donnée de A'))]);
    await online();
    await until(() => b.sim.requests.slice(from).some(isPull), 'synchronisation de B');
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    const pulls = b.sim.requests.slice(from).filter(isPull);
    expect(pulls.every((r) => subOf(r) === u2)).toBe(true);
    expect(JSON.stringify(await tab.space().reader.snapshot())).not.toContain('Donnée de A');
    await until(async () => (await b.databases()).join() === cloudCacheName(u2), 'seul le cache de B subsiste');
  });
});

describe('V4.3 — conflit dans l’application réelle (vrai SDK, serveur simulé)', () => {
  const isRead = (r: RecordedRequest) => (r.method === 'GET' || r.method === 'HEAD') && r.path.startsWith('/rest/v1/') && !r.path.startsWith('/rest/v1/rpc/');
  const bodyText = () => document.body.textContent ?? '';
  const button = (label: string) => [...document.querySelectorAll('button')].find((x) => x.textContent?.includes(label) || x.getAttribute('aria-label') === label) ?? null;
  const nameInput = () => document.querySelector<HTMLInputElement>('[role="dialog"] input[placeholder="Ex : Compte courant"]');

  async function configured() {
    const b = simBrowser();
    browsers.push(b);
    const uid = randomUUID();
    await seed(b.sim.server, uid, { settings: [{ ...generateDemoData(uid, TODAY).settings, onboarded: true, displayName: 'Nadia' }], accounts: generateDemoData(uid, TODAY).accounts } as never);
    b.seedSession(uid);
    return { b, uid };
  }

  it('formulaire ouvert, AUTRE champ modifié ailleurs entre-temps : message « données rechargées », formulaire FERMÉ, liste à jour sans rechargement ; rouvert puis enregistré, le changement fait ailleurs est CONSERVÉ (aucun écrasement)', async () => {
    const { b, uid } = await configured();
    const tab = await openApp(b, { sync: true });
    await until(() => inApp(tab), 'application');
    await tab.go('/accounts');
    const server = b.sim.server;
    const target = server.rows(uid, 'accounts')[0] as { id: string; name: string; color: string };
    const otherColor = target.color === '#123456' ? '#654321' : '#123456';
    await until(() => !!button(`Modifier ${target.name}`), 'compte affiché');
    await act(async () => button(`Modifier ${target.name}`)!.click());
    await until(() => !!nameInput(), 'formulaire ouvert');
    // Autre appareil : change la COULEUR du même compte (v2) pendant que le formulaire de B est ouvert.
    const row = server.entry(uid, 'accounts', target.id)!.row;
    await commitAs(server, uid, [put('accounts', { ...row, color: otherColor }, 1)]);
    const reads = b.sim.requests.filter(isRead).length;
    await tab.type(nameInput()!, 'Saisie locale');
    await act(async () => button(fr['common.save'])!.click());
    await until(() => bodyText().includes(fr['cloud.write.conflictReloaded']), 'message de conflit (données rechargées)');
    // Rien d'enregistré, rien fusionné : le serveur garde la version de l'autre appareil.
    expect(server.entry(uid, 'accounts', target.id)).toMatchObject({ version: 2, row: { name: target.name, color: otherColor } });
    // Formulaire FERMÉ : la copie périmée (ancienne couleur) ne peut plus être renvoyée telle quelle.
    await until(() => !nameInput(), 'formulaire fermé');
    await until(async () => (await tab.space().reader.snapshot())!.accounts.find((a) => a.id === target.id)?.color === otherColor, 'cache rechargé');
    expect(b.sim.requests.filter(isRead).length).toBe(reads); // aucun rechargement de page
    // L'utilisateur rouvre l'élément (version rechargée), refait sa modification et enregistre.
    await act(async () => button(`Modifier ${target.name}`)!.click());
    await until(() => !!nameInput(), 'formulaire rouvert');
    await tab.type(nameInput()!, 'Saisie locale');
    await act(async () => button(fr['common.save'])!.click());
    await until(() => server.entry(uid, 'accounts', target.id)?.version === 3, 'modification enregistrée');
    // Aucun écrasement : le nom de B ET la couleur choisie ailleurs.
    expect(server.entry(uid, 'accounts', target.id)!.row).toMatchObject({ name: 'Saisie locale', color: otherColor });
  });
});

describe('T5 — formulaire ouvert pendant une synchronisation : le serveur refuse l’écrasement silencieux (vrai SDK, serveur simulé)', () => {
  type Row = Record<string, unknown>;
  const online = () => act(async () => void window.dispatchEvent(new Event('online')));
  const bodyText = () => document.body.textContent ?? '';
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
  const saveButton = () => [...(dialog()?.querySelectorAll('button') ?? [])].find((x) => x.textContent?.trim() === fr['common.save']) ?? null;
  const byPlaceholder = (p: string) => () => dialog()?.querySelector<HTMLInputElement>(`input[placeholder="${p}"]`) ?? null;
  const firstInput = () => dialog()?.querySelector<HTMLInputElement>('input') ?? null;
  /** Bouton `label` (aria-label ou texte exact) de la ligne qui affiche `name` (plus petit conteneur ne contenant que ce bouton). */
  const rowButton = (label: string, name: string) => () => {
    const cands = [...document.querySelectorAll<HTMLButtonElement>('button')].filter((x) => x.getAttribute('aria-label') === label || x.textContent?.trim() === label);
    for (const btn of cands) {
      let box: HTMLElement = btn;
      while (box.parentElement && cands.filter((c) => box.parentElement!.contains(c)).length === 1) box = box.parentElement;
      if (box.textContent?.includes(name)) return btn;
    }
    return null;
  };
  const textButton = (text: string) => () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((x) => x.textContent?.includes(text)) ?? null;
  async function typeInto(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
    await act(async () => {
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  /** Utilisateur configuré, données de démonstration + une opération et un virement identifiables. */
  async function configured() {
    const b = simBrowser();
    browsers.push(b);
    const uid = randomUUID();
    const d = generateDemoData(uid, TODAY);
    const [a0, a1] = d.accounts;
    const exp = d.transactions.find((t) => t.type === 'expense' && !t.transferId && !t.recurringRuleId && !t.debtId)!;
    const tx = { ...exp, id: randomUUID(), label: 'Opération T5', date: TODAY, notes: undefined };
    const transferId = randomUUID();
    const leg = { userId: uid, type: 'transfer', amount: 5000, currency: a0.currency, categoryId: null, subcategoryId: null, transferId, label: 'Virement T5', date: TODAY, tags: [], status: 'cleared', createdAt: tx.createdAt, updatedAt: tx.updatedAt };
    const out = { ...leg, id: randomUUID(), direction: 'out', accountId: a0.id, counterpartAccountId: a1.id };
    const inc = { ...leg, id: randomUUID(), direction: 'in', accountId: a1.id, counterpartAccountId: a0.id };
    await seed(b.sim.server, uid, {
      settings: [{ ...d.settings, onboarded: true, displayName: 'Nadia' }],
      accounts: d.accounts, categories: d.categories, transactions: [...d.transactions, tx, out, inc], budgets: d.budgets, goals: d.goals, goalContributions: d.goalContributions,
      recurringRules: d.recurringRules, occurrences: d.occurrences, debts: d.debts, debtPayments: d.debtPayments, assets: d.assets, valuations: d.valuations, rates: d.rates,
    } as never);
    b.seedSession(uid);
    return { b, uid, d, tx, out, inc };
  }

  interface Case {
    path: string;
    table: TableName;
    id: string;
    /** Bouton qui ouvre le formulaire d'édition de l'élément. */
    open: () => HTMLButtonElement | null;
    /** Champ modifié par B dans le formulaire, colonne correspondante et valeur saisie. */
    field: () => HTMLInputElement | HTMLTextAreaElement | null;
    column: string;
    value: string;
    /** Modification de A (AUTRE champ), directement sur le serveur. */
    other: (row: Row) => Row;
    /** Ligne réellement modifiée par A (défaut : `id`) — virement : la ligne d'arrivée. */
    otherId?: string;
    /** Contenu attendu de la colonne de B après la réouverture et le nouvel enregistrement. */
    mine?: unknown;
  }

  /**
   * Scénario T5 : B ouvre le formulaire (copie + version v), A modifie un AUTRE champ (v+1), la
   * synchronisation V4.2 actualise le cache de B PENDANT que le formulaire est ouvert, puis B
   * enregistre. Attendu : refus serveur, données de A conservées, message V4.3, formulaire fermé ;
   * puis réouverture et nouvel enregistrement volontaire qui conserve la modification de A.
   */
  async function scenario(env: Awaited<ReturnType<typeof configured>>, c: Case, options: { reopen?: boolean } = { reopen: true }) {
    const { b, uid } = env;
    const server = b.sim.server;
    const tab = await openApp(b, { sync: true });
    await until(() => inApp(tab), 'application');
    await tab.go(c.path);
    await until(() => !!c.open(), `bouton d'édition (${c.table})`);
    await act(async () => c.open()!.click());
    await until(() => !!c.field(), 'formulaire ouvert');
    const before = server.entry(uid, c.table, c.id)!;
    const otherId = c.otherId ?? c.id;
    const otherBefore = server.entry(uid, c.table, otherId)!;
    const patch = c.other(otherBefore.row as Row);
    await commitAs(server, uid, [put(c.table, { ...(otherBefore.row as Row), ...patch }, otherBefore.version)]);
    // Synchronisation V4.2 pendant que le formulaire est ouvert : le cache de B passe à v+1.
    await online();
    await until(async () => (await tab.space().reader.snapshot())!.versions!.get(versionMapKey(c.table, keyString(otherId))) === otherBefore.version + 1, 'cache actualisé par la synchronisation');
    expect(c.field(), 'formulaire toujours ouvert après la synchronisation').toBeTruthy();
    const applies = applied(b).length;
    await typeInto(c.field()!, c.value);
    await act(async () => saveButton()!.click());
    await until(() => bodyText().includes(fr['cloud.write.conflictReloaded']), 'message de conflit (données rechargées)');
    expect(applied(b).length).toBe(applies + 1); // le refus vient bien du SERVEUR (un lot envoyé, refusé)
    // Serveur : rien de B, la modification de A intacte (versions inchangées).
    expect(server.entry(uid, c.table, otherId)).toMatchObject({ version: otherBefore.version + 1, row: patch });
    expect(server.entry(uid, c.table, c.id)!.version).toBe(otherId === c.id ? before.version + 1 : before.version);
    expect((server.entry(uid, c.table, c.id)!.row as Row)[c.column]).toEqual((before.row as Row)[c.column]);
    await until(() => !c.field(), 'formulaire fermé');
    if (!options.reopen) return { server, before, patch };
    // Réouverture (version à jour) puis nouvel enregistrement volontaire.
    await until(() => !!c.open(), 'élément de nouveau affiché');
    await act(async () => c.open()!.click());
    await until(() => !!c.field(), 'formulaire rouvert');
    await typeInto(c.field()!, c.value);
    await act(async () => saveButton()!.click());
    const target = (otherId === c.id ? before.version + 1 : before.version) + 1;
    await until(() => server.entry(uid, c.table, c.id)?.version === target, 'enregistrement volontaire accepté');
    const row = server.entry(uid, c.table, c.id)!.row as Row;
    expect(row[c.column]).toEqual(c.mine ?? c.value);
    if (otherId === c.id) expect(row).toMatchObject(patch); // aucun écrasement de A
    return { server, before, patch };
  }

  it('comptes : refus serveur, couleur de A conservée ; rouvert puis enregistré (nom de B + couleur de A)', async () => {
    const env = await configured();
    const acc = env.d.accounts[0];
    await scenario(env, {
      path: '/accounts', table: 'accounts', id: acc.id,
      open: () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((x) => x.getAttribute('aria-label') === `Modifier ${acc.name}`) ?? null,
      field: byPlaceholder('Ex : Compte courant'), column: 'name', value: 'Nom de B', other: (r) => ({ color: r.color === '#123456' ? '#654321' : '#123456' }),
    });
  });

  it('opérations : refus serveur, note de A conservée ; rouvert puis enregistré (libellé de B + note de A)', async () => {
    const env = await configured();
    sessionStorage.setItem('nexora.tx-filters', JSON.stringify({ period: 'all', q: 'Opération T5' }));
    await scenario(env, { path: '/transactions', table: 'transactions', id: env.tx.id, open: textButton('Opération T5'), field: byPlaceholder(fr['form.labelPlaceholder']), column: 'label', value: 'Libellé de B', other: () => ({ notes: 'note de A' }) });
  });

  it('virement : A ne modifie que la ligne d’arrivée → lot entier refusé, ligne de départ NON écrite (atomicité) ; rouvert puis enregistré, les deux lignes ensemble', async () => {
    const env = await configured();
    sessionStorage.setItem('nexora.tx-filters', JSON.stringify({ period: 'all', q: 'Virement T5' }));
    const { server } = await scenario(env, { path: '/transactions', table: 'transactions', id: env.out.id, otherId: env.inc.id, open: textButton('Virement T5'), field: byPlaceholder(fr['form.labelPlaceholder']), column: 'label', value: 'Virement de B', other: () => ({ notes: 'note de A' }) });
    expect(server.entry(env.uid, 'transactions', env.out.id)!.row).toMatchObject({ label: 'Virement de B' });
    expect(server.entry(env.uid, 'transactions', env.inc.id)).toMatchObject({ version: 3, row: { label: 'Virement de B' } });
  });

  it('dettes : refus serveur, contrepartie de A conservée ; rouvert puis enregistré', async () => {
    const env = await configured();
    const debt = env.d.debts[0];
    await scenario(env, { path: '/debts', table: 'debts', id: debt.id, open: rowButton(fr['common.edit'], debt.label), field: byPlaceholder(fr['debt.labelPlaceholder']), column: 'label', value: 'Dette de B', other: () => ({ counterparty: 'Contrepartie de A' }) });
  });

  it('objectifs : refus serveur, montant épargné de A conservé ; rouvert puis enregistré', async () => {
    const env = await configured();
    const goal = env.d.goals[0];
    await scenario(env, { path: '/goals', table: 'goals', id: goal.id, open: rowButton(fr['common.edit'], goal.name), field: byPlaceholder(fr['goal.namePlaceholder']), column: 'name', value: 'Objectif de B', other: (r) => ({ savedAmount: (r.savedAmount as number) + 12345 }) });
  });

  it('récurrences : refus serveur, montant de A conservé ; rouvert puis enregistré', async () => {
    const env = await configured();
    const rule = env.d.recurringRules[0];
    await scenario(env, { path: '/recurring', table: 'recurringRules', id: rule.id, open: () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((x) => x.getAttribute('aria-label') === `Modifier ${rule.label}`) ?? null, field: byPlaceholder(fr['rec.labelPlaceholder']), column: 'label', value: 'Règle de B', other: (r) => ({ amount: (r.amount as number) + 100 }) });
  });

  it('actifs : refus serveur, note de A conservée ; rouvert puis enregistré', async () => {
    const env = await configured();
    const asset = env.d.assets[0];
    await scenario(env, { path: '/net-worth', table: 'assets', id: asset.id, open: rowButton(fr['common.edit'], asset.name), field: byPlaceholder(fr['nw.namePlaceholder']), column: 'name', value: 'Actif de B', other: () => ({ notes: 'note de A' }) });
  });

  it('catégories : refus serveur, couleur de A conservée ; rouvert puis enregistré', async () => {
    const env = await configured();
    const cat = env.d.categories.find((c) => c.kind === 'expense' && !c.parentId && !c.archived && env.d.categories.filter((x) => x.name.includes(c.name)).length === 1)!;
    await scenario(env, { path: '/settings', table: 'categories', id: cat.id, open: rowButton(fr['common.edit'], cat.name), field: firstInput, column: 'name', value: 'Catégorie de B', other: (r) => ({ color: r.color === '#123456' ? '#654321' : '#123456' }) });
  });

  it('budgets : refus serveur, montant de A conservé (seuils de B non écrits) ; rouvert puis enregistré', async () => {
    const env = await configured();
    sessionStorage.setItem(MONTH_KEY, TODAY.slice(0, 7));
    const budget = env.d.budgets.find((x) => x.month === TODAY.slice(0, 7) && x.categoryId)!;
    const cat = env.d.categories.find((c) => c.id === budget.categoryId)!;
    await scenario(env, { path: '/budgets', table: 'budgets', id: budget.id, open: rowButton(fr['common.edit'], cat.name), field: byPlaceholder('50, 75, 90, 100'), column: 'alertThresholds', value: '50, 80', mine: [50, 80], other: (r) => ({ amount: (r.amount as number) + 100 }) });
  });
});
