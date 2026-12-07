/**
 * V4.4 (décision V4.0 A) — coquille hors ligne : script généré au build Cloud, exécuté ici dans un
 * environnement de service worker simulé (caches, réseau), et enregistrement. Le comportement dans
 * un VRAI navigateur (démarrage à froid sans réseau) est qualifié à part (Playwright, pile locale).
 */
import { describe, expect, it } from 'vitest';
import { APP_SHELL_CACHE_PREFIX, appShellWorkerSource, registerAppShellWorker } from './appShellWorker';

const ORIGIN = 'https://nexora.test';
const FILES = ['/index.html', '/assets/index-abc123.js', '/assets/CloudApp-def456.js', '/favicon.svg'];

type Listener = (event: never) => void;

/** Service worker simulé : exécute le script généré avec des caches et un réseau en mémoire. */
function runWorker(source: string, network: { up: boolean; calls: string[] }) {
  const listeners: Record<string, Listener> = {};
  const stores = new Map<string, Map<string, Response>>();
  const keyOf = (r: string | Request) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).pathname;
  const fetchImpl = async (r: string | Request) => {
    const path = keyOf(r);
    network.calls.push(path);
    if (!network.up) throw new TypeError('Failed to fetch');
    return new Response(`réseau:${path}`, { status: 200 });
  };
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name)!;
    return {
      async addAll(urls: string[]) {
        for (const u of urls) store.set(keyOf(u), new Response(`cache:${keyOf(u)}`));
      },
      async match(r: string | Request) {
        return store.get(keyOf(r))?.clone();
      },
    };
  };
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const self = { location: { origin: ORIGIN }, addEventListener: (type: string, fn: Listener) => void (listeners[type] = fn) };
  new Function('self', 'caches', 'fetch', 'Response', 'URL', source)(self, caches, fetchImpl, Response, URL);
  const lifecycle = async (type: 'install' | 'activate') => {
    const waits: Promise<unknown>[] = [];
    listeners[type]({ waitUntil: (p: Promise<unknown>) => void waits.push(p) } as never);
    await Promise.all(waits);
  };
  const request = async (url: string, init: { method?: string; mode?: string } = {}) => {
    let responded: Promise<Response> | null = null;
    const req = { url: new URL(url, ORIGIN).href, method: init.method ?? 'GET', mode: init.mode ?? 'cors' };
    listeners.fetch({ request: req, respondWith: (p: Promise<Response>) => void (responded = p) } as never);
    const r = responded as Promise<Response> | null;
    return r ? { intercepted: true, response: await r } : { intercepted: false, response: null };
  };
  return { stores, lifecycle, request };
}

describe('V4.4 — coquille hors ligne : script généré', () => {
  it('liste triée, sans doublon, coquille obligatoire, version vérifiée', () => {
    const src = appShellWorkerSource({ version: 'abcdef0123456789', files: [...FILES, '/index.html'] });
    expect(src).toContain(`"${APP_SHELL_CACHE_PREFIX}abcdef0123456789"`);
    expect(src).toContain(JSON.stringify([...new Set(FILES)].sort()));
    expect(() => appShellWorkerSource({ version: 'abcdef0123456789', files: ['/assets/a.js'] })).toThrow(/coquille/);
    expect(() => appShellWorkerSource({ version: 'pas-une-empreinte', files: FILES })).toThrow(/version/);
  });

  it('installation : tous les fichiers du build en cache ; activation : seuls les anciens caches de coquille supprimés', async () => {
    const network = { up: true, calls: [] as string[] };
    const w = runWorker(appShellWorkerSource({ version: '1111111111111111', files: FILES }), network);
    w.stores.set(`${APP_SHELL_CACHE_PREFIX}0000000000000000`, new Map());
    w.stores.set('autre-cache', new Map());
    await w.lifecycle('install');
    expect([...w.stores.get(`${APP_SHELL_CACHE_PREFIX}1111111111111111`)!.keys()].sort()).toEqual([...FILES].sort());
    await w.lifecycle('activate');
    expect([...w.stores.keys()].sort()).toEqual(['autre-cache', `${APP_SHELL_CACHE_PREFIX}1111111111111111`]);
  });

  it('navigation : réseau d’abord (version fraîche) ; réseau coupé → coquille en cache (démarrage hors ligne)', async () => {
    const network = { up: true, calls: [] as string[] };
    const w = runWorker(appShellWorkerSource({ version: '2222222222222222', files: FILES }), network);
    await w.lifecycle('install');
    const online = await w.request('/', { mode: 'navigate' });
    expect(await online.response!.text()).toBe('réseau:/');
    network.up = false;
    const offline = await w.request('/', { mode: 'navigate' });
    expect(await offline.response!.text()).toBe('cache:/index.html');
  });

  it('fichiers du build : cache d’abord, sans réseau ; tout le reste n’est PAS intercepté (API, autre origine, écriture, fichier inconnu)', async () => {
    const network = { up: false, calls: [] as string[] };
    const w = runWorker(appShellWorkerSource({ version: '3333333333333333', files: FILES }), network);
    network.up = true;
    await w.lifecycle('install');
    network.up = false;
    network.calls.length = 0;
    const asset = await w.request('/assets/CloudApp-def456.js');
    expect(await asset.response!.text()).toBe('cache:/assets/CloudApp-def456.js');
    expect(network.calls).toEqual([]);
    expect((await w.request('https://projet.supabase.co/rest/v1/accounts')).intercepted).toBe(false);
    expect((await w.request('/rest/v1/rpc/apply_changeset', { method: 'POST' })).intercepted).toBe(false);
    expect((await w.request('/assets/inconnu-999.js')).intercepted).toBe(false);
  });
});

describe('V4.4 — coquille hors ligne : enregistrement', () => {
  it('build de production seulement ; navigateur compatible ; échec sans conséquence', async () => {
    const calls: unknown[][] = [];
    const ok = { serviceWorker: { register: async (...a: unknown[]) => void calls.push(a) } };
    expect(await registerAppShellWorker(ok, false)).toBe('disabled');
    expect(calls).toEqual([]);
    expect(await registerAppShellWorker({}, true)).toBe('unsupported');
    expect(await registerAppShellWorker(undefined, true)).toBe('unsupported');
    expect(await registerAppShellWorker(ok, true)).toBe('registered');
    expect(calls).toEqual([['/sw.js', { scope: '/' }]]);
    expect(await registerAppShellWorker({ serviceWorker: { register: async () => Promise.reject(new Error('refus')) } }, true)).toBe('failed');
  });
});
