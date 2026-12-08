/**
 * V4.5 — P56 : session révoquée côté Auth alors que le jeton d'accès reste accepté par PostgREST
 * (signature seule, jusqu'à son expiration). L'application revérifie la session (`getUser`) avant
 * chaque écriture et chaque page de récupération incrémentale ; refusée → rien n'est envoyé,
 * synchronisation arrêtée, déconnexion locale.
 *
 * Unitaires (`createSessionCheck`, `requireSession`, `guardSource`) puis intégration : vrai SDK
 * (supabase-js / auth-js 2.119.0), `HttpTransport`, `HttpReadSource`, serveur PostgREST / Auth simulé
 * (révocation : `revokedSessions`, `logout?scope=global`), caches fake-indexeddb. Données fictives.
 */
import { randomUUID } from 'node:crypto';
import { IDBKeyRange } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Account } from '@/domain/types';
import type { NexoraRepository } from '../contracts';
import { simBrowser, type SimBrowser } from '@/test/cloudBrowser';
import { seed } from '@/test/cloudData';
import type { RecordedRequest } from '@/test/postgrestSimulator';
import { verifySessionUser } from './auth';
import { CloudReadError, type CloudReadSource } from './CloudReader';
import { HttpReadSource } from './HttpReadSource';
import { HttpTransport } from './HttpTransport';
import { cloudCacheName } from './CloudCacheDB';
import {
  CloudOfflineError,
  CloudSessionEndedError,
  SESSION_CHECK_FRESH_MS,
  createCloudWorkspacePort,
  createSessionCheck,
  guardSource,
  requireSession,
  type ConnectivityEnvironment,
  type SessionVerdict,
} from './cloudWorkspace';

const account = (name: string): Omit<Account, 'id' | 'userId' | 'createdAt' | 'updatedAt'> => ({
  name,
  type: 'bank',
  currency: 'MAD',
  initialBalance: 0,
  initialBalanceDate: '2026-01-01',
  archived: false,
  includeInTotal: true,
  color: '#000',
  order: 0,
});

describe('P56 — vérification de session : dédoublonnée, fenêtre de fraîcheur, refus définitif', () => {
  it('fenêtre par défaut : 5 s', () => {
    expect(SESSION_CHECK_FRESH_MS).toBe(5_000);
  });

  it('appels simultanés → UNE vérification ; dans la fenêtre → aucune ; au-delà → nouvelle vérification', async () => {
    let now = 1_000;
    let release!: (v: SessionVerdict) => void;
    const verify = vi.fn(() => new Promise<SessionVerdict>((r) => (release = r)));
    const s = createSessionCheck(verify, { freshMs: 5_000, now: () => now });
    const all = Promise.all([s.check(), s.check(), s.check()]);
    release('valid');
    expect(await all).toEqual(['valid', 'valid', 'valid']);
    expect(verify).toHaveBeenCalledTimes(1);
    now += 4_999;
    expect(await s.check()).toBe('valid');
    expect(verify).toHaveBeenCalledTimes(1);
    now += 1;
    const again = s.check();
    release('valid');
    expect(await again).toBe('valid');
    expect(verify).toHaveBeenCalledTimes(2);
  });

  it('fenêtre comptée depuis l’ENVOI de la vérification (réponse lente : pas de prolongation)', async () => {
    let now = 0;
    let release!: (v: SessionVerdict) => void;
    const verify = vi.fn(() => new Promise<SessionVerdict>((r) => (release = r)));
    const s = createSessionCheck(verify, { freshMs: 5_000, now: () => now });
    const p = s.check();
    now = 4_000; // réponse reçue 4 s après l'envoi
    release('valid');
    await p;
    now = 5_000;
    const q = s.check();
    expect(verify).toHaveBeenCalledTimes(2);
    release('valid');
    await q;
  });

  it('`force` ignore la fenêtre (reconnexion) ; `unavailable` et exception ne sont jamais mémorisés', async () => {
    const verdicts: SessionVerdict[] = ['valid', 'unavailable', 'valid'];
    const verify = vi.fn(async () => verdicts.shift() ?? 'valid');
    const s = createSessionCheck(verify, { freshMs: 60_000 });
    expect(await s.check()).toBe('valid');
    expect(await s.check(true)).toBe('unavailable');
    expect(await s.check()).toBe('valid'); // rien de mémorisé après « injoignable »
    expect(verify).toHaveBeenCalledTimes(3);
    const thrower = createSessionCheck(async () => Promise.reject(new Error('réseau')));
    expect(await thrower.check()).toBe('unavailable');
  });

  it('refus → définitif (aucune nouvelle vérification), `onRefused` appelé une fois', async () => {
    const verify = vi.fn(async (): Promise<SessionVerdict> => 'refused');
    const onRefused = vi.fn();
    const s = createSessionCheck(verify, { onRefused });
    expect(await s.check()).toBe('refused');
    expect(await s.check(true)).toBe('refused');
    expect(s.ended).toBe(true);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(onRefused).toHaveBeenCalledTimes(1);
  });
});

describe('P56 — gardes extérieures au dépôt', () => {
  const repoSpy = () => {
    const calls: string[] = [];
    const repo = {
      createAccount: async () => (calls.push('createAccount'), 'ok'),
      snapshot: async () => (calls.push('snapshot'), 'lu'),
    } as unknown as NexoraRepository;
    return { repo, calls };
  };

  it('écriture en ligne : vérification AVANT le dépôt ; refusée → `CloudSessionEndedError`, rien transmis', async () => {
    const { repo, calls } = repoSpy();
    const s = createSessionCheck(async () => 'refused');
    const unavailable = vi.fn();
    const guarded = requireSession(repo, () => 'online', s, unavailable);
    await expect(guarded.createAccount(account('X'))).rejects.toBeInstanceOf(CloudSessionEndedError);
    expect(calls).toEqual([]);
    expect(unavailable).not.toHaveBeenCalled();
  });

  it('vérification impossible → `CloudOfflineError` (rien transmis) et passage en consultation seule', async () => {
    const { repo, calls } = repoSpy();
    const unavailable = vi.fn();
    const guarded = requireSession(repo, () => 'online', createSessionCheck(async () => 'unavailable'), unavailable);
    await expect(guarded.createAccount(account('X'))).rejects.toBeInstanceOf(CloudOfflineError);
    expect(calls).toEqual([]);
    expect(unavailable).toHaveBeenCalledTimes(1);
  });

  it('lectures du cache jamais vérifiées ; hors ligne : aucune vérification (la garde de connectivité refuse)', async () => {
    const { repo, calls } = repoSpy();
    const verify = vi.fn(async (): Promise<SessionVerdict> => 'valid');
    const online = requireSession(repo, () => 'online', createSessionCheck(verify), () => undefined);
    expect(await online.snapshot()).toBe('lu');
    expect(verify).not.toHaveBeenCalled();
    const offline = requireSession(repo, () => 'offline', createSessionCheck(verify), () => undefined);
    expect(await offline.createAccount(account('X'))).toBe('ok'); // transmis tel quel à la garde suivante
    expect(verify).not.toHaveBeenCalled();
    expect(calls).toEqual(['snapshot', 'createAccount']);
  });

  it('session déjà refusée : même hors de la phase `online`, écriture refusée « session terminée »', async () => {
    const { repo, calls } = repoSpy();
    const s = createSessionCheck(async () => 'refused');
    await s.check();
    await expect(requireSession(repo, () => 'offline', s, () => undefined).createAccount(account('X'))).rejects.toBeInstanceOf(CloudSessionEndedError);
    expect(calls).toEqual([]);
  });

  it('source de récupération : `pull` vérifié (refus → `unauthorized`, injoignable → `unavailable`), rien envoyé ; autres méthodes inchangées', async () => {
    const pulls: unknown[] = [];
    const source: CloudReadSource = { kind: 'espion', sessionUserId: async () => 'u', page: async () => ({ rows: [], total: 0 }) as never, count: async () => 0, pull: async (r) => (pulls.push(r), { rows: [] }) };
    const refused = guardSource(source, createSessionCheck(async () => 'refused'));
    await expect(refused.pull({ cursor: null, bound: null, after: null, limit: 10 } as never)).rejects.toMatchObject({ name: 'CloudReadError', code: 'unauthorized', reason: 'session_ended' });
    const down = guardSource(source, createSessionCheck(async () => 'unavailable'));
    const e = await down.pull({ cursor: null, bound: null, after: null, limit: 10 } as never).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(CloudReadError);
    expect((e as CloudReadError).transient).toBe(true);
    expect(pulls).toEqual([]);
    expect(await refused.sessionUserId()).toBe('u');
    expect(await refused.count({} as never)).toBe(0);
    const ok = guardSource(source, createSessionCheck(async () => 'valid'));
    await ok.pull({ cursor: null, bound: null, after: null, limit: 10 } as never);
    expect(pulls).toHaveLength(1);
  });
});

// ——— Intégration : vrai SDK, transport HTTP, serveur simulé ———

const browsers: SimBrowser[] = [];
afterEach(async () => {
  for (const b of browsers.splice(0)) await b.close();
});

const isApply = (r: RecordedRequest) => r.path === '/rest/v1/rpc/apply_changeset';
const isPull = (r: RecordedRequest) => r.path === '/rest/v1/rpc/pull_changes';
const isGetUser = (r: RecordedRequest) => r.method === 'GET' && r.path === '/auth/v1/user';

function env(online = true) {
  const target = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
  const state = { online };
  return { state, env: { target, document: doc as unknown as ConnectivityEnvironment['document'], isOnline: () => state.online } satisfies ConnectivityEnvironment };
}

/** Appareil connecté : session stockée, cache chargé, espace ouvert comme en production (sans fenêtre de fraîcheur). */
async function device(b: SimBrowser, uid: string, options: { freshMs?: number; online?: boolean } = {}) {
  const { client, cloud } = b.tab();
  expect((await cloud.load(uid, { isCurrent: () => true })).status).toBe('loaded');
  const e = env(options.online ?? true);
  const signedOut: string[] = [];
  client.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') signedOut.push(event);
  });
  const space = createCloudWorkspacePort({
    transport: () => new HttpTransport(client),
    source: new HttpReadSource(client),
    indexedDB: b.factory,
    IDBKeyRange,
    reconnect: { verifySession: (u) => verifySessionUser(client.auth, u), load: (u, ctx) => cloud.load(u, ctx), environment: e.env, sessionFreshMs: options.freshMs ?? 0 },
  }).open(uid);
  return { client, cloud, space, env: e, signedOut };
}

async function user() {
  const b = simBrowser();
  browsers.push(b);
  const uid = randomUUID();
  await seed(b.sim.server, uid);
  b.seedSession(uid);
  return { b, uid };
}

describe('P56 — intégration (vrai SDK) : session révoquée pendant l’utilisation', () => {
  it('session valide : `getUser` PUIS `apply_changeset` ; écriture acceptée', async () => {
    const { b, uid } = await user();
    const d = await device(b, uid);
    const from = b.sim.requests.length;
    await d.space.repo.createAccount(account('Avant'));
    const during = b.sim.requests.slice(from).map((r) => (isGetUser(r) ? 'getUser' : isApply(r) ? 'apply' : r.path));
    expect(during).toEqual(['getUser', 'apply']);
    d.space.close();
  });

  it('révoquée sur le serveur (autre appareil : mot de passe changé, « tous les appareils ») → écriture refusée SANS envoi, déconnexion locale, synchronisation arrêtée', async () => {
    const { b, uid } = await user();
    const d = await device(b, uid);
    await d.space.repo.createAccount(account('Avant'));
    const applied = b.sim.server.rows(uid, 'accounts').length;
    b.sim.revokedSessions.add(uid); // PostgREST accepterait encore le jeton (signature seule)
    const from = b.sim.requests.length;
    await expect(d.space.repo.createAccount(account('Après révocation'))).rejects.toBeInstanceOf(CloudSessionEndedError);
    const during = b.sim.requests.slice(from);
    expect(during.filter(isApply)).toEqual([]);
    expect(during.filter(isGetUser)).toHaveLength(1);
    expect(b.sim.server.rows(uid, 'accounts')).toHaveLength(applied);
    // Le SDK a supprimé la session de ce navigateur (SIGNED_OUT) : la barrière supprimera le cache (D6).
    expect(b.storedUserId()).toBeNull();
    expect(d.signedOut).toEqual(['SIGNED_OUT']);
    // Synchronisation arrêtée : aucune récupération ne part plus.
    expect(await d.space.sync!.request()).toMatchObject({ status: 'skipped' });
    // Toute écriture suivante : refus immédiat, sans nouvelle requête.
    const after = b.sim.requests.length;
    await expect(d.space.repo.updateAccount('inconnu', { name: 'x' })).rejects.toBeInstanceOf(CloudSessionEndedError);
    expect(b.sim.requests.length).toBe(after);
    expect(b.sim.requests.slice(from).filter(isPull)).toEqual([]);
    d.space.close();
  });

  it('révocation par « se déconnecter de tous les appareils » sur un autre appareil (`logout?scope=global`) → refus ici', async () => {
    const { b, uid } = await user();
    const here = await device(b, uid);
    // « Autre appareil » : un second client du même utilisateur. Le simulateur partage le stockage
    // de ce navigateur ; la session de cet appareil-ci est donc réinscrite après la déconnexion
    // globale (dans la réalité, chaque appareil garde son propre jeton, révoqué sur le serveur).
    const otherClient = b.tab().client;
    expect((await otherClient.auth.signOut({ scope: 'global' })).error).toBeNull();
    expect(b.sim.requests.some((r) => r.path === '/auth/v1/logout' && new URLSearchParams(r.query).get('scope') === 'global')).toBe(true);
    expect(b.sim.revokedSessions.has(uid)).toBe(true);
    b.seedSession(uid);
    await expect(here.space.repo.createAccount(account('Après global'))).rejects.toBeInstanceOf(CloudSessionEndedError);
    here.space.close();
  });

  it('récupération incrémentale : session révoquée → `pull_changes` jamais envoyé, synchronisation arrêtée, déconnexion locale', async () => {
    const { b, uid } = await user();
    const d = await device(b, uid);
    b.sim.revokedSessions.add(uid);
    const from = b.sim.requests.length;
    // Cycle abandonné : la session a pris fin pendant le cycle (synchronisation arrêtée), rien appliqué.
    const outcome = await d.space.sync!.request();
    expect(outcome.status).toBe('skipped');
    expect(b.sim.requests.slice(from).filter(isPull)).toEqual([]);
    expect(b.sim.requests.slice(from).filter(isGetUser)).toHaveLength(1);
    expect(b.storedUserId()).toBeNull();
    expect(await d.space.sync!.request()).toMatchObject({ status: 'skipped', reason: 'stopped' });
    await expect(d.space.repo.createAccount(account('X'))).rejects.toBeInstanceOf(CloudSessionEndedError);
    d.space.close();
  });

  it('service d’authentification injoignable avant une écriture → rien envoyé, consultation seule (`CloudOfflineError`), puis reprise après reconnexion', async () => {
    const { b, uid } = await user();
    const d = await device(b, uid, { online: false });
    d.env.state.online = true; // démarré « hors ligne » pour éviter une reconnexion automatique non maîtrisée
    expect((await d.space.connectivity!.reconnect()).status).toBe('online');
    b.sim.respondNext({ network: true }); // `getUser` de la garde
    const from = b.sim.requests.length;
    d.env.state.online = false; // la reconnexion automatique attendra le retour du réseau
    await expect(d.space.repo.createAccount(account('Injoignable'))).rejects.toBeInstanceOf(CloudOfflineError);
    expect(b.sim.requests.slice(from).filter(isApply)).toEqual([]);
    expect(d.space.connectivity!.phase).toBe('offline');
    expect(b.storedUserId()).toBe(uid); // rien supprimé : aucune conclusion sur la session
    d.env.state.online = true;
    expect((await d.space.connectivity!.reconnect()).status).toBe('online');
    await d.space.repo.createAccount(account('Après retour'));
    expect(b.sim.server.rows(uid, 'accounts').map((a) => (a as { name: string }).name)).toContain('Après retour');
    d.space.close();
  });

  it('fenêtre de fraîcheur (production : 5 s) : écritures rapprochées → une seule vérification', async () => {
    const { b, uid } = await user();
    const d = await device(b, uid, { freshMs: SESSION_CHECK_FRESH_MS });
    const from = b.sim.requests.length;
    await d.space.repo.createAccount(account('Un'));
    await d.space.repo.createAccount(account('Deux'));
    const during = b.sim.requests.slice(from);
    expect(during.filter(isGetUser)).toHaveLength(1);
    expect(during.filter(isApply)).toHaveLength(2);
    d.space.close();
  });

  it('cache de l’utilisateur intact tant que la barrière ne l’a pas supprimé (suppression : D6, testée dans l’interface)', async () => {
    const { b, uid } = await user();
    const d = await device(b, uid);
    b.sim.revokedSessions.add(uid);
    await expect(d.space.repo.createAccount(account('X'))).rejects.toBeInstanceOf(CloudSessionEndedError);
    d.space.close();
    expect(await b.databases()).toContain(cloudCacheName(uid));
  });
});
