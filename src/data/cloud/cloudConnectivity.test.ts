/**
 * V4.4 — connectivité d'un espace en ligne (`cloudWorkspace.ts`) : perte du réseau → consultation
 * seule, écritures refusées AVANT le dépôt ; retour → reconnexion dans l'ordre imposé (décision
 * V4.0, D) : 1-2. session vérifiée, 3. chargement complet, 4. récupération incrémentale, 5. lot à
 * l'issue inconnue résolu (R5 : appliqué ou abandonné, jamais renvoyé, jamais en double).
 *
 * Serveur simulé (`MemoryTransport`, mêmes contrats que `apply_changeset` / `resolve_changeset` /
 * `pull_changes`), cycle de chargement RÉEL (`createCloudDataPort`), caches fake-indexeddb,
 * environnement de connectivité simulé. Aucune requête réelle.
 */
import { randomUUID } from 'node:crypto';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type { Account } from '@/domain/types';
import { commitAs, put, seed } from '@/test/cloudData';
import { CloudReadError, type CloudReadSource } from './CloudReader';
import { createCloudDataPort } from './cloudLoadCycle';
import { CloudOfflineError, CloudSessionEndedError, createCloudWorkspacePort, type CloudWorkspace, type ConnectivityEnvironment } from './cloudWorkspace';
import { MemoryTransport } from './MemoryTransport';
import { UNCONFIRMED_CHANGESET } from './CloudRepository';
import { CloudTransportError, type CloudTransport } from './transport';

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

function fakeEnv() {
  const target = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
  const state = { online: true };
  const env: ConnectivityEnvironment = { target, document: doc as unknown as ConnectivityEnvironment['document'], isOnline: () => state.online };
  return {
    env,
    goOffline() {
      state.online = false;
      target.dispatchEvent(new Event('offline'));
    },
    goOnline() {
      state.online = true;
      target.dispatchEvent(new Event('online'));
    },
    state,
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

/**
 * V4.5 (P56) : chaque écriture en ligne est précédée d'une vérification de la session. Verdicts
 * successifs : le premier (vérification avant l'écriture) puis les suivants ; le dernier se répète.
 */
const verdicts = (...seq: ('valid' | 'refused' | 'unavailable')[]) => {
  let i = 0;
  return async () => seq[Math.min(i++, seq.length - 1)];
};

/** Appareil : cache chargé (cycle réel), espace ouvert avec connectivité ; tout est journalisé. */
async function device(options: { verdict?: () => Promise<'valid' | 'refused' | 'unavailable'>; failLoad?: () => Error | null } = {}) {
  const server = new MemoryTransport();
  const uid = randomUUID();
  await seed(server, uid);
  const factory = new IDBFactory();
  const data = createCloudDataPort({ source: server.readSource(uid), indexedDB: factory, IDBKeyRange });
  expect((await data.load(uid, { isCurrent: () => true })).status).toBe('loaded');
  const log: string[] = [];
  const inner = server.as(uid);
  const transport: CloudTransport = {
    kind: 'espion',
    commit: (c) => (log.push('commit'), inner.commit(c)),
    resolve: (id, u) => (log.push('resolve'), inner.resolve(id, u)),
  };
  const read = server.readSource(uid);
  const source: CloudReadSource = { kind: 'espion', sessionUserId: () => read.sessionUserId(), page: (q, o, l) => read.page(q, o, l), count: (q) => read.count(q), pull: (r) => (log.push('pull'), read.pull(r)) };
  const net = fakeEnv();
  let transports = 0;
  const port = createCloudWorkspacePort({
    transport: () => (transports++, transport),
    source,
    indexedDB: factory,
    IDBKeyRange,
    reconnect: {
      verifySession: async () => (log.push('verify'), options.verdict ? options.verdict() : 'valid'),
      load: async (u, ctx) => {
        log.push('load');
        const e = options.failLoad?.();
        if (e) throw e;
        return data.load(u, ctx);
      },
      onVerified: () => log.push('record'),
      environment: net.env,
    },
  });
  const space = port.open(uid);
  const base = server.commits.length; // lot(s) du jeu de données initial
  return { server, uid, space, log, net, accepted: () => server.commits.length - base, transports: () => transports, conn: space.connectivity!, accounts: async () => (await space.reader.snapshot())?.accounts.map((a) => a.name) ?? [] };
}

const pending = (s: CloudWorkspace) => (s.repo as unknown as Record<symbol, unknown>)[UNCONFIRMED_CHANGESET] ?? null;

describe('V4.4 — perte du réseau pendant la session : consultation seule', () => {
  it('transport créé à l’ouverture de l’espace en ligne seulement (fabrique), une fois', async () => {
    const d = await device();
    expect(d.transports()).toBe(1);
    d.space.close();
  });

  it('événement offline → phase offline, synchronisation suspendue ; écriture refusée SANS appel au transport ni écriture locale ; lectures OK', async () => {
    const d = await device();
    const before = await d.accounts();
    d.net.goOffline();
    expect(d.conn.phase).toBe('offline');
    expect(d.space.sync?.isPaused).toBe(true);
    await expect(d.space.repo.createAccount(account('Hors ligne'))).rejects.toBeInstanceOf(CloudOfflineError);
    await expect(d.space.repo.updateSettings({ privacyMode: true })).rejects.toBeInstanceOf(CloudOfflineError);
    await expect(d.space.repo.deleteAccount('x')).rejects.toBeInstanceOf(CloudOfflineError);
    expect(d.log).toEqual([]); // ni commit, ni resolve, ni pull
    expect(await d.accounts()).toEqual(before);
    expect(d.server.rows(d.uid, 'accounts').map((a) => (a as { name: string }).name)).not.toContain('Hors ligne');
    // Lectures du cache (aucune requête).
    expect((await d.space.repo.exportBackup()).data.accounts.length).toBe(before.length);
    expect(await d.space.repo.getSettings()).toBeTruthy();
    expect(d.log).toEqual([]);
    d.space.close();
  });

  it('écriture dont l’issue est inconnue alors que le navigateur est hors ligne → l’espace passe hors ligne', async () => {
    const d = await device();
    d.net.state.online = false; // pas encore d'événement
    d.server.failNext = new TypeError('fetch failed');
    await expect(d.space.repo.createAccount(account('Perdu'))).rejects.toBeInstanceOf(CloudTransportError);
    expect(d.conn.phase).toBe('offline');
    d.space.close();
  });
});

describe('V4.4 — reconnexion : ordre imposé', () => {
  it('online → vérification, chargement complet, enregistrement, récupération, (résolution) ; puis écritures acceptées', async () => {
    const d = await device();
    d.net.goOffline();
    // Modification faite ailleurs pendant la coupure.
    await commitAs(d.server, d.uid, [put('accounts', { id: randomUUID(), userId: d.uid, ...account('Ailleurs'), createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' })]);
    d.net.goOnline();
    const outcome = await d.conn.reconnect(); // même promesse que celle lancée par l'événement
    expect(outcome).toEqual({ status: 'online', unconfirmed: 'none' });
    expect(d.log).toEqual(['verify', 'load', 'record', 'pull']);
    expect(d.conn.phase).toBe('online');
    expect(d.space.sync?.isPaused).toBe(false);
    expect(await d.accounts()).toContain('Ailleurs');
    await d.space.repo.createAccount(account('Après retour'));
    expect(d.log.at(-1)).toBe('commit');
    d.space.close();
  });

  it('session non vérifiable (réseau) → rien d’autre : ni chargement, ni récupération, ni résolution ; toujours hors ligne', async () => {
    const d = await device({ verdict: async () => 'unavailable' });
    d.net.goOffline();
    expect(await d.conn.reconnect()).toEqual({ status: 'failed', failure: 'unavailable' });
    expect(d.log).toEqual(['verify']);
    expect(d.conn.phase).toBe('offline');
    expect(d.conn.lastFailure).toBe('unavailable');
    await expect(d.space.repo.createAccount(account('X'))).rejects.toBeInstanceOf(CloudOfflineError);
    d.space.close();
  });

  it('session refusée → aucune autre étape (la déconnexion locale fermera l’espace)', async () => {
    const d = await device({ verdict: async () => 'refused' });
    d.net.goOffline();
    expect(await d.conn.reconnect()).toEqual({ status: 'sessionRefused' });
    expect(d.log).toEqual(['verify']);
    // V4.5 (P56) : session refusée → écriture refusée comme « session terminée », sans aucun envoi.
    await expect(d.space.repo.createAccount(account('X'))).rejects.toBeInstanceOf(CloudSessionEndedError);
    expect(d.log).toEqual(['verify']);
    d.space.close();
  });

  it('chargement complet en échec (réseau) → ni récupération ni résolution ; écritures toujours refusées', async () => {
    const d = await device({ failLoad: () => new CloudReadError('unavailable', 'réseau') });
    d.net.goOffline();
    expect(await d.conn.reconnect()).toEqual({ status: 'failed', failure: 'unavailable' });
    expect(d.log).toEqual(['verify', 'load']);
    await expect(d.space.repo.createAccount(account('X'))).rejects.toBeInstanceOf(CloudOfflineError);
    d.space.close();
  });

  it('pendant la reconnexion : écritures refusées ; appels concurrents → une seule reconnexion', async () => {
    let release!: (v: 'valid') => void;
    const d = await device({ verdict: () => new Promise((r) => (release = r)) });
    d.net.goOffline();
    const a = d.conn.reconnect();
    const b = d.conn.reconnect();
    expect(a).toBe(b);
    expect(d.conn.phase).toBe('reconnecting');
    await expect(d.space.repo.createAccount(account('Pendant'))).rejects.toBeInstanceOf(CloudOfflineError);
    release('valid');
    expect((await a).status).toBe('online');
    expect(d.log.filter((x) => x === 'verify')).toHaveLength(1);
    d.space.close();
  });

  it('espace fermé pendant la reconnexion → abandon (closed), aucune étape suivante', async () => {
    let release!: (v: 'valid') => void;
    const d = await device({ verdict: () => new Promise((r) => (release = r)) });
    d.net.goOffline();
    const p = d.conn.reconnect();
    d.space.close();
    release('valid');
    expect(await p).toEqual({ status: 'closed' });
    expect(d.log).toEqual(['verify']);
  });
});

describe('V4.4 — R5 : lot à l’issue inconnue, résolu au retour du réseau, jamais en double', () => {
  it('appliqué par le serveur, réponse perdue → résolu « appliqué » APRÈS vérification et chargement ; jamais renvoyé ; une seule application', async () => {
    const d = await device();
    d.net.state.online = false;
    d.server.loseResponseNext = new TypeError('fetch failed');
    await expect(d.space.repo.createAccount(account('Incertain'))).rejects.toBeInstanceOf(CloudTransportError);
    const id = pending(d.space);
    expect(id).toEqual(expect.any(String));
    expect(d.accepted()).toBe(1); // appliqué une fois côté serveur
    d.net.goOffline();
    // Hors ligne : aucune résolution tentée, aucune écriture possible.
    await expect(d.space.repo.createAccount(account('Autre'))).rejects.toBeInstanceOf(CloudOfflineError);
    expect(d.log).toEqual(['verify', 'commit']); // V4.5 (P56) : session vérifiée avant l'écriture
    d.net.goOnline();
    expect(await d.conn.reconnect()).toEqual({ status: 'online', unconfirmed: 'applied' });
    expect(d.log).toEqual(['verify', 'commit', 'verify', 'load', 'record', 'pull', 'resolve']);
    expect(pending(d.space)).toBeNull();
    expect(d.accepted()).toBe(1); // jamais renvoyé
    expect((await d.accounts()).filter((n) => n === 'Incertain')).toHaveLength(1);
    // Écriture suivante : seul le nouveau lot part.
    await d.space.repo.createAccount(account('Suivant'));
    expect(d.accepted()).toBe(2);
    expect(d.server.commits.at(-1)!.ops.some((o) => ((o as { row?: { name?: string } }).row)?.name === 'Incertain')).toBe(false);
    expect(d.server.rows(d.uid, 'accounts').filter((a) => (a as { name: string }).name === 'Incertain')).toHaveLength(1);
    d.space.close();
  });

  it('perdu avant le serveur → résolu « abandonné » ; rien appliqué, rien dans le cache ; un renvoi tardif serait refusé', async () => {
    const d = await device();
    d.net.state.online = false;
    d.server.failNext = new TypeError('fetch failed');
    await expect(d.space.repo.createAccount(account('Jamais'))).rejects.toBeInstanceOf(CloudTransportError);
    const id = pending(d.space) as string;
    expect(id).toEqual(expect.any(String));
    d.net.goOnline();
    expect(await d.conn.reconnect()).toEqual({ status: 'online', unconfirmed: 'abandoned' });
    expect(d.accepted()).toBe(0);
    expect(await d.accounts()).not.toContain('Jamais');
    expect(d.server.rows(d.uid, 'accounts').map((a) => (a as { name: string }).name)).not.toContain('Jamais');
    expect(pending(d.space)).toBeNull();
    // Le serveur a marqué le lot abandonné : sa résolution reste « abandonné » (aucune application possible).
    expect(await d.server.as(d.uid).resolve(id, d.uid)).toMatchObject({ status: 'abandoned' });
    d.space.close();
  });

  it('résolution impossible (réseau) → reste hors ligne, lot conservé en mémoire, nouvel essai plus tard → appliqué une fois', async () => {
    const d = await device();
    d.net.state.online = false;
    d.server.loseResponseNext = new TypeError('fetch failed');
    await expect(d.space.repo.createAccount(account('Plus tard'))).rejects.toBeInstanceOf(CloudTransportError);
    d.server.resolveFailure = new TypeError('fetch failed');
    d.net.goOnline();
    expect(await d.conn.reconnect()).toEqual({ status: 'failed', failure: 'unavailable' });
    expect(d.conn.phase).toBe('offline');
    expect(pending(d.space)).toEqual(expect.any(String));
    d.server.resolveFailure = null;
    expect(await d.conn.reconnect()).toEqual({ status: 'online', unconfirmed: 'applied' });
    expect(d.accepted()).toBe(1);
    expect((await d.accounts()).filter((n) => n === 'Plus tard')).toHaveLength(1);
    d.space.close();
  });
});

describe('V4.4 — R5 sans passage hors ligne (navigateur toujours « en ligne ») : session vérifiée AVANT la résolution', () => {
  /** Attend la fin de la reconnexion déclenchée automatiquement par l'issue inconnue (aucune autre n'est lancée). */
  async function settled(d: Awaited<ReturnType<typeof device>>) {
    for (let i = 0; i < 200 && d.conn.phase === 'reconnecting'; i++) await flush();
    for (let i = 0; i < 5; i++) await flush();
  }

  it('lot appliqué, réponse perdue → consultation seule ; reconnexion automatique : verify, load, pull, PUIS resolve ; une seule application', async () => {
    const d = await device();
    d.server.loseResponseNext = new TypeError('fetch failed');
    await expect(d.space.repo.createAccount(account('Incertain'))).rejects.toBeInstanceOf(CloudTransportError);
    expect(d.conn.phase).not.toBe('online');
    await expect(d.space.repo.createAccount(account('Pendant'))).rejects.toBeInstanceOf(CloudOfflineError);
    await settled(d);
    expect(d.conn.phase).toBe('online');
    expect(d.log).toEqual(['verify', 'commit', 'verify', 'load', 'record', 'pull', 'resolve']); // V4.5 (P56) : vérification avant l'écriture
    expect(pending(d.space)).toBeNull();
    await d.space.repo.createAccount(account('Suivant'));
    expect(d.accepted()).toBe(2);
    expect(d.server.rows(d.uid, 'accounts').filter((a) => (a as { name: string }).name === 'Incertain')).toHaveLength(1);
    expect((await d.accounts()).filter((n) => n === 'Incertain')).toHaveLength(1);
    d.space.close();
  });

  it('lot perdu avant le serveur → résolu « abandonné » après vérification ; rien appliqué', async () => {
    const d = await device();
    d.server.failNext = new TypeError('fetch failed');
    await expect(d.space.repo.createAccount(account('Jamais'))).rejects.toBeInstanceOf(CloudTransportError);
    await settled(d);
    expect(d.conn.phase).toBe('online');
    expect(d.log).toEqual(['verify', 'commit', 'verify', 'load', 'record', 'pull', 'resolve']); // V4.5 (P56) : vérification avant l'écriture
    expect(pending(d.space)).toBeNull();
    expect(d.accepted()).toBe(0);
    expect(d.server.rows(d.uid, 'accounts').map((a) => (a as { name: string }).name)).not.toContain('Jamais');
    d.space.close();
  });

  it('session refusée → aucune résolution, aucune écriture ; le lot n’est jamais renvoyé', async () => {
    // V4.5 (P56) : session valide à l'écriture, révoquée avant la reconnexion.
    const d = await device({ verdict: verdicts('valid', 'refused') });
    d.server.loseResponseNext = new TypeError('fetch failed');
    await expect(d.space.repo.createAccount(account('Incertain'))).rejects.toBeInstanceOf(CloudTransportError);
    await settled(d);
    await expect(d.space.repo.createAccount(account('Après révocation'))).rejects.toBeInstanceOf(CloudSessionEndedError);
    expect(d.log).toEqual(['verify', 'commit', 'verify']);
    expect(d.accepted()).toBe(1);
    d.space.close();
  });

  it('service injoignable → reste en consultation seule, lot conservé, rien résolu ; plus tard : appliqué une seule fois', async () => {
    // V4.5 (P56) : session valide à l'écriture, service injoignable à la reconnexion automatique.
    const next = verdicts('valid', 'unavailable');
    let recovered = false;
    const d = await device({ verdict: () => (recovered ? Promise.resolve('valid' as const) : next()) });
    d.server.loseResponseNext = new TypeError('fetch failed');
    await expect(d.space.repo.createAccount(account('Plus tard'))).rejects.toBeInstanceOf(CloudTransportError);
    await settled(d);
    expect(d.conn.phase).toBe('offline');
    expect(d.conn.lastFailure).toBe('unavailable');
    expect(pending(d.space)).toEqual(expect.any(String));
    expect(d.log).toEqual(['verify', 'commit', 'verify']);
    recovered = true;
    expect(await d.conn.reconnect()).toEqual({ status: 'online', unconfirmed: 'applied' });
    expect(d.accepted()).toBe(1);
    d.space.close();
  });
});

describe('V4.4 — sans connectivité (dépendance absente) : comportement V4.3 inchangé', () => {
  it('aucune garde, aucune phase ; transport passé en instance accepté', async () => {
    const server = new MemoryTransport();
    const uid = randomUUID();
    await seed(server, uid);
    const factory = new IDBFactory();
    await createCloudDataPort({ source: server.readSource(uid), indexedDB: factory, IDBKeyRange }).load(uid, { isCurrent: () => true });
    const space = createCloudWorkspacePort({ transport: server.as(uid), indexedDB: factory, IDBKeyRange }).open(uid);
    expect(space.connectivity).toBeNull();
    const base = server.commits.length;
    await space.repo.createAccount(account('V43'));
    await flush();
    expect(server.commits.length - base).toBe(1);
    space.close();
  });
});
