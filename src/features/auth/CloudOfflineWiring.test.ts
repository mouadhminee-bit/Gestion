// @vitest-environment jsdom
/**
 * V4.4 — câblage de PRODUCTION de `CloudApp` (aucun port injecté) : client Supabase réel créé par
 * `getSupabaseClient` (stockage du navigateur, clé par défaut), port d'accès hors ligne construit
 * par l'application (clé de session vérifiée sur le client), espace hors ligne réel.
 *
 *  - item 9 : au démarrage hors ligne, AUCUN `HttpTransport` ni `CloudRepository` n'est construit
 *    (constructeurs instrumentés) ; ils le sont au retour du réseau, une fois l'espace en ligne ouvert ;
 *  - C0 : une déconnexion dont la session n'a PAS été supprimée par le SDK n'est jamais présentée
 *    comme réussie.
 * Serveur simulé (fetch global remplacé), fake-indexeddb ; aucune requête réelle.
 */
import { randomUUID } from 'node:crypto';
import { act, createElement as h, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AuthRetryableFetchError } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { ToastProvider } from '@/components/ui/Toast';
import { ConfirmProvider } from '@/components/ui/Dialog';
import { selectBackend } from '@/data/backend';
import type { AuthPort } from '@/data/cloud/auth';
import { cloudCacheName } from '@/data/cloud/CloudCacheDB';
import { createCloudDataPort } from '@/data/cloud/cloudLoadCycle';
import { MemoryTransport } from '@/data/cloud/MemoryTransport';
import { OFFLINE_RECORD_KEY, createOfflineAccessPort, sdkStorageKey, type OfflineAccessPort } from '@/data/cloud/offlineAccess';
import { resetSupabaseClientForTests } from '@/data/cloud/supabaseClient';
import { generateDemoData } from '@/data/demo';
import { t } from '@/i18n/core';
import fr from '@/i18n/locales/fr';
import { seed, TODAY } from '@/test/cloudData';
import { SIM_ANON_KEY, SIM_URL, postgrestSimulator, userToken } from '@/test/postgrestSimulator';
import CloudApp, { CloudGate, offlinePortFor, type CloudOfflineSessionView } from './CloudApp';
import { stubWorkspace } from '@/test/cloudWorkspaceStub';

const H = vi.hoisted(() => ({ transports: 0, repositories: 0 }));
vi.mock('@/data/cloud/HttpTransport', async (orig) => {
  const m = await orig<typeof import('@/data/cloud/HttpTransport')>();
  class Counted extends m.HttpTransport {
    constructor(...args: ConstructorParameters<typeof m.HttpTransport>) {
      super(...args);
      H.transports++;
    }
  }
  return { ...m, HttpTransport: Counted };
});
vi.mock('@/data/cloud/CloudRepository', async (orig) => {
  const m = await orig<typeof import('@/data/cloud/CloudRepository')>();
  class Counted extends m.CloudRepository {
    constructor(...args: ConstructorParameters<typeof m.CloudRepository>) {
      super(...args);
      H.repositories++;
    }
  }
  return { ...m, CloudRepository: Counted };
});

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

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  localStorage.clear();
  sessionStorage.clear();
  resetSupabaseClientForTests();
  vi.unstubAllGlobals();
});

async function until(cond: () => boolean | Promise<boolean>, what: string, ms = 8000) {
  const start = Date.now();
  while (!(await cond())) {
    if (Date.now() - start > ms) throw new Error(`délai dépassé : ${what}`);
    await act(async () => new Promise((r) => setTimeout(r, 5)));
  }
}
const text = () => host?.textContent ?? '';
const mount = async (node: ReturnType<typeof h>) => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(h(I18nProvider, null, h(TooltipProvider, null, h(ToastProvider, null, h(ConfirmProvider, null, node))))));
};

describe('V4.4 item 9 — câblage de production : démarrage hors ligne sans CloudRepository ni HttpTransport', () => {
  it('hors ligne : 0 transport, 0 dépôt ; retour du réseau : un de chaque, espace en ligne', async () => {
    window.location.hash = '#/';
    const server = new MemoryTransport();
    const sim = postgrestSimulator(server);
    vi.stubGlobal('fetch', sim.fetch);
    const uid = randomUUID();
    const demo = generateDemoData(uid, TODAY);
    await seed(server, uid, { settings: [{ ...demo.settings, onboarded: true, displayName: 'Nadia' }], accounts: demo.accounts } as never);
    // État laissé par une utilisation en ligne : cache chargé (cycle réel), session du SDK, vérification enregistrée.
    expect((await createCloudDataPort({ source: server.readSource(uid) }).load(uid, { isCurrent: () => true })).status).toBe('loaded');
    const key = sdkStorageKey(SIM_URL);
    const now = Math.floor(Date.now() / 1000);
    localStorage.setItem(key, JSON.stringify({ access_token: userToken(uid), refresh_token: 'rafraichissement-fictif', expires_in: 3600, expires_at: now + 3600, token_type: 'bearer', user: { id: uid, email: 'n@exemple.invalid', aud: 'authenticated' } }));
    createOfflineAccessPort({ storage: localStorage, sdkStorageKey: key }).recordVerification(uid);
    H.transports = 0;
    H.repositories = 0;
    sim.down = true;
    const selection = selectBackend({ VITE_DATA_BACKEND: 'supabase', VITE_SUPABASE_URL: SIM_URL, VITE_SUPABASE_ANON_KEY: SIM_ANON_KEY });
    await mount(h(CloudApp, { selection }));
    const banner = fr['cloud.status.offlineUnverified'].split('{date}')[0];
    await until(() => text().includes(banner) && text().includes(fr['nav.settings']), 'espace hors ligne');
    expect(H.transports).toBe(0);
    expect(H.repositories).toBe(0);
    expect(sim.requests.filter((r) => r.path.startsWith('/rest/v1/'))).toEqual([]);
    // Retour du réseau.
    sim.down = false;
    await act(async () => void window.dispatchEvent(new Event('online')));
    await until(() => !text().includes(banner) && text().includes(fr['nav.settings']) && H.repositories === 1, 'espace en ligne');
    expect(H.transports).toBe(1);
    expect(JSON.parse(localStorage.getItem(OFFLINE_RECORD_KEY)!).userId).toBe(uid);
    expect(cloudCacheName(uid)).toMatch(/^nexora-cache-/);
  });
});

describe('V4.4 A1-b — clé de session vérifiée sur le client (refus par défaut)', () => {
  it('clé du client = clé calculée pour 2.119.0 → port créé ; clé différente ou absente → aucun mode hors ligne', () => {
    expect(offlinePortFor({ auth: { storageKey: sdkStorageKey(SIM_URL) } }, SIM_URL)).toBeDefined();
    expect(offlinePortFor({ auth: { storageKey: 'sb-autre-format' } }, SIM_URL)).toBeUndefined();
    expect(offlinePortFor({ auth: {} }, SIM_URL)).toBeUndefined();
    expect(offlinePortFor({ auth: { storageKey: sdkStorageKey(SIM_URL) } }, 'pas une adresse')).toBeUndefined();
  });
});

describe('V4.4 C0 — déconnexion jamais présentée comme réussie tant que la session reste présente', () => {
  function fakeAuth(signOutError: unknown) {
    const uid = randomUUID();
    let listener: ((e: string, s: unknown) => void) | null = null;
    const session = { user: { id: uid, email: 'x@exemple.invalid' }, access_token: 'a', refresh_token: 'r' };
    const auth = {
      initialize: async () => ({ error: null }),
      onAuthStateChange(cb: (e: string, s: unknown) => void) {
        listener = cb;
        setTimeout(() => cb('INITIAL_SESSION', session), 0);
        return { data: { subscription: { unsubscribe: () => (listener = null) } } };
      },
      getUser: async () => ({ data: { user: null }, error: new AuthRetryableFetchError('fetch failed', 0) }),
      signInWithPassword: async () => ({ data: { user: null, session: null }, error: null }),
      signUp: async () => ({ data: { user: null, session: null }, error: null }),
      signOut: vi.fn(async () => ({ error: signOutError })),
    };
    return { uid, auth: auth as unknown as AuthPort, signOut: auth.signOut, emit: (e: string) => listener?.(e, null) };
  }
  const offlinePort = (uid: string, present: () => boolean): OfflineAccessPort => ({
    evaluate: async () => ({ status: 'granted', userId: uid, email: 'x@exemple.invalid', verifiedAt: Date.now() - 1000 }),
    recordVerification: () => undefined,
    clear: vi.fn(),
    sdkSessionPresent: present,
  });
  function OfflineStub({ signOut }: CloudOfflineSessionView) {
    const [err, setErr] = useState<string | null>(null);
    return h('div', null, h('p', null, 'ESPACE-HORS-LIGNE'), err && h('p', { role: 'alert' }, err), h('button', { type: 'button', onClick: async () => { const k = await signOut(); setErr(k ? t(k) : 'OK'); } }, 'Déconnexion'));
  }
  const click = async () => {
    const b = [...host!.querySelectorAll('button')].find((x) => x.textContent === 'Déconnexion')!;
    await act(async () => b.click());
  };

  it('révocation impossible (réseau) MAIS session encore présente → échec signalé, toujours hors ligne, enregistrement conservé', async () => {
    const f = fakeAuth(new AuthRetryableFetchError('fetch failed', 0));
    const port = offlinePort(f.uid, () => true);
    await mount(h(CloudGate, { auth: f.auth, cloud: { load: async () => ({ status: 'cancelled', reason: 'superseded', cacheDeleted: false }), deleteCache: async () => 'deleted' } as never, workspace: stubWorkspace, offline: port, offlineWorkspace: (s: CloudOfflineSessionView) => h(OfflineStub, s) }));
    await until(() => text().includes('ESPACE-HORS-LIGNE'), 'espace hors ligne');
    await click();
    await until(() => text().includes(t('auth.err.network')), 'échec signalé');
    expect(text()).toContain('ESPACE-HORS-LIGNE');
    expect(text()).not.toContain(fr['auth.signedOutOffline']);
    expect(port.clear).not.toHaveBeenCalled();
  });

  it('révocation impossible (réseau), session supprimée par le SDK → déconnexion réussie avec le message exact', async () => {
    const f = fakeAuth(new AuthRetryableFetchError('fetch failed', 0));
    let present = true;
    f.signOut.mockImplementation(async () => {
      present = false;
      f.emit('SIGNED_OUT');
      return { error: new AuthRetryableFetchError('fetch failed', 0) };
    });
    const port = offlinePort(f.uid, () => present);
    await mount(h(CloudGate, { auth: f.auth, cloud: { load: async () => ({ status: 'cancelled', reason: 'superseded', cacheDeleted: false }), deleteCache: async () => 'deleted' } as never, workspace: stubWorkspace, offline: port, offlineWorkspace: (s: CloudOfflineSessionView) => h(OfflineStub, s) }));
    await until(() => text().includes('ESPACE-HORS-LIGNE'), 'espace hors ligne');
    await click();
    await until(() => text().includes(fr['auth.signedOutOffline']), 'message C0');
    expect(f.signOut).toHaveBeenCalledTimes(1);
    expect(port.clear).toHaveBeenCalled();
  });

  it('refus définitif de la révocation (non réseau) → jamais le message hors ligne', async () => {
    const f = fakeAuth(Object.assign(new Error('refus'), { status: 400, code: 'x' }));
    const port = offlinePort(f.uid, () => false);
    await mount(h(CloudGate, { auth: f.auth, cloud: { load: async () => ({ status: 'cancelled', reason: 'superseded', cacheDeleted: false }), deleteCache: async () => 'deleted' } as never, workspace: stubWorkspace, offline: port, offlineWorkspace: (s: CloudOfflineSessionView) => h(OfflineStub, s) }));
    await until(() => text().includes('ESPACE-HORS-LIGNE'), 'espace hors ligne');
    await click();
    await until(() => text().includes(t('auth.err.unknown')), 'erreur signalée');
    expect(text()).not.toContain(fr['auth.signedOutOffline']);
  });
});
