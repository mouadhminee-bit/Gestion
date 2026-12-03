/**
 * V4.3 — traitement des conflits (Plan directeur V1, R3) : un conflit de version détecté à
 * l'écriture (`apply_changeset` → `CloudConflictError`, rien d'enregistré) déclenche le
 * rechargement des lignes concernées par la synchronisation V4.2, la mise à jour du cache et un
 * message ; jamais de fusion automatique, jamais de perte silencieuse.
 *
 * Espace de travail RÉEL (`createCloudWorkspacePort` : dépôt + garde + synchronisation), serveur
 * simulé (`MemoryTransport`, même contrat que `apply_changeset` / `pull_changes`), caches
 * fake-indexeddb : une fabrique par appareil. Aucune requête réelle, aucun accès DEV/PROD.
 */
import { randomUUID } from 'node:crypto';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type { Account } from '@/domain/types';
import { errorMessage } from '@/components/ui/Toast';
import fr from '@/i18n/locales/fr';
import { commitAs, put, seed } from '@/test/cloudData';
import { CloudCacheDB, cloudCacheName } from './CloudCacheDB';
import { loadCloudCache } from './CloudLoader';
import type { CloudReadSource } from './CloudReader';
import { createCloudWorkspacePort, type CloudWorkspace } from './cloudWorkspace';
import { CONFLICT_RELOAD_TIMEOUT_MS } from './CloudSync';
import { MemoryTransport } from './MemoryTransport';
import { CloudConflictError, CloudTransportError, keyString, type CloudTransport } from './transport';

type Row = Record<string, unknown>;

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

/**
 * Source de récupération espionne : appels pull, panne injectable, SESSION pilotable (`session` ;
 * `switchSessionAfter` = n : la session devient celle d'un autre utilisateur après n lectures).
 */
function spySource(server: MemoryTransport, uid: string) {
  const inner = server.readSource(uid);
  const state = { pulls: 0, fail: null as Error | null, hang: false, session: uid as string | null, sessionReads: 0, switchSessionAfter: null as number | null, otherSessionAtReads: new Set<number>() };
  const source: CloudReadSource = {
    ...inner,
    kind: 'espion',
    sessionUserId: async () => {
      state.sessionReads++;
      if (state.switchSessionAfter !== null && state.sessionReads > state.switchSessionAfter) return 'autre-utilisateur';
      if (state.otherSessionAtReads.has(state.sessionReads)) return 'autre-utilisateur';
      return state.session;
    },
    pull: async (r) => {
      state.pulls++;
      if (state.fail) throw state.fail;
      if (state.hang) await new Promise(() => {});
      return inner.pull(r);
    },
  };
  return { source, state };
}

/** Un appareil : cache chargé (avec curseur), puis espace de travail Cloud réel (sans déclencheurs : pas de navigateur). */
async function device(server: MemoryTransport, uid: string, wrap?: (t: CloudTransport) => CloudTransport) {
  const factory = new IDBFactory();
  const loader = new CloudCacheDB(cloudCacheName(uid), { userId: uid, dexie: { indexedDB: factory, IDBKeyRange } });
  await loadCloudCache(server.readSource(uid), loader, uid);
  loader.close();
  const spy = spySource(server, uid);
  const port = createCloudWorkspacePort({ transport: wrap ? wrap(server.as(uid)) : server.as(uid), source: spy.source, indexedDB: factory, IDBKeyRange });
  const space: CloudWorkspace = port.open(uid);
  const cache = new CloudCacheDB(cloudCacheName(uid), { userId: uid, dexie: { indexedDB: factory, IDBKeyRange } });
  return { space, repo: space.repo, cache, ...spy };
}

const reject = async (p: Promise<unknown>) => {
  const e = await p.then(
    () => {
      throw new Error('écriture acceptée à tort');
    },
    (err: unknown) => err,
  );
  return e as CloudConflictError;
};
const version = async (cache: CloudCacheDB, table: string, key: unknown) => (await cache.serverVersions.get([table, keyString(key as string)]))?.version;

describe('V4.3 — conflit détecté, lignes rechargées, cache à jour, message, aucune fusion', () => {
  it('modification concurrente : refus entier, rechargement de la ligne (version serveur entière, sans fusion), message « données rechargées » ; le nouvel essai réussit', async () => {
    const server = new MemoryTransport();
    const u = randomUUID();
    await seed(server, u);
    const A = await device(server, u);
    const B = await device(server, u);
    const acc = await A.repo.createAccount(account('Origine'));
    await B.space.sync!.request();
    await A.repo.updateAccount(acc.id, { name: 'Par A', color: '#111' }); // v2 sur le serveur
    const pullsBefore = B.state.pulls;
    const e = await reject(B.repo.updateAccount(acc.id, { name: 'Par B', description: 'note de B' })); // B part de la v1
    // 1. Détection : conflit de version, rien d'enregistré.
    expect(e).toBeInstanceOf(CloudConflictError);
    expect(e.conflicts).toEqual([expect.objectContaining({ table: 'accounts', key: acc.id, expectedVersion: 1, actualVersion: 2 })]);
    expect(server.entry(u, 'accounts', acc.id)).toMatchObject({ version: 2, row: { name: 'Par A', color: '#111' } });
    // 2–3. Rechargement : une récupération des changements, cache = version serveur ENTIÈRE.
    expect(B.state.pulls).toBe(pullsBefore + 1);
    expect(e.reloaded).toBe(true);
    const cached = (await B.cache.accounts.get(acc.id)) as unknown as Row;
    expect(cached).toMatchObject({ name: 'Par A', color: '#111' });
    expect(cached.description ?? null).not.toBe('note de B'); // 5. aucune fusion : rien de B n'est conservé
    expect(await version(B.cache, 'accounts', acc.id)).toBe(2);
    // 4. Information : message traduit « données rechargées », sans détail technique.
    expect(errorMessage(e)).toBe(fr['cloud.write.conflictReloaded']);
    expect((await B.space.reader.snapshot())!.accounts.find((a) => a.id === acc.id)?.name).toBe('Par A');
    // 6. Aucune perte : la modification de A est intacte ; B recommence explicitement, à partir de la v2.
    await B.repo.updateAccount(acc.id, { name: 'Par B après vérification' });
    expect(server.entry(u, 'accounts', acc.id)).toMatchObject({ version: 3, row: { name: 'Par B après vérification', color: '#111' } });
  });

  it('après rechargement, le nouvel essai ne reproduit pas le conflit ; SANS rechargement (synchronisation arrêtée), le même essai le reproduit (constat V3)', async () => {
    const server = new MemoryTransport();
    const u = randomUUID();
    await seed(server, u);
    const A = await device(server, u);
    const B = await device(server, u);
    const C = await device(server, u);
    const acc = await A.repo.createAccount(account('X'));
    await B.space.sync!.request();
    await C.space.sync!.request();
    await A.repo.updateAccount(acc.id, { name: 'A1' });
    // Avec rechargement (B) : le nouvel essai part de la version rechargée et réussit.
    const first = await reject(B.repo.updateAccount(acc.id, { name: 'B1' }));
    expect(first.reloaded).toBe(true);
    await expect(B.repo.updateAccount(acc.id, { name: 'B2' })).resolves.toBeUndefined();
    expect(server.entry(u, 'accounts', acc.id)?.version).toBe(3);
    // Sans rechargement (C, synchronisation arrêtée) : chaque essai reproduit le même conflit.
    C.space.sync!.stop();
    const c1 = await reject(C.repo.updateAccount(acc.id, { name: 'C1' }));
    const c2 = await reject(C.repo.updateAccount(acc.id, { name: 'C2' }));
    expect([c1, c2].every((e) => e instanceof CloudConflictError && e.reloaded === false)).toBe(true);
    expect(server.entry(u, 'accounts', acc.id)?.version).toBe(3);
  });

  it('suppression sur A, modification périmée sur B : conflit, la ligne disparaît du cache de B (version supprimée) ; le nouvel essai est refusé (aucune réactivation)', async () => {
    const server = new MemoryTransport();
    const u = randomUUID();
    await seed(server, u);
    const A = await device(server, u);
    const B = await device(server, u);
    const acc = await A.repo.createAccount(account('À supprimer'));
    await B.space.sync!.request();
    await A.repo.deleteAccount(acc.id); // v2 supprimée
    const e = await reject(B.repo.updateAccount(acc.id, { name: 'B modifie' }));
    expect(e).toBeInstanceOf(CloudConflictError);
    expect(e.conflicts[0]).toMatchObject({ actualVersion: 2, actualDeleted: true });
    expect(e.reloaded).toBe(true);
    expect(await B.cache.accounts.get(acc.id)).toBeUndefined();
    expect(await B.cache.serverVersions.get(['accounts', keyString(acc.id)])).toMatchObject({ version: 2, deleted: true });
    const retry = await B.repo.updateAccount(acc.id, { name: 'B insiste' }).catch((x: unknown) => x);
    expect(retry).toBeInstanceOf(Error);
    expect(retry).not.toBeInstanceOf(CloudConflictError); // ligne introuvable : refus métier, aucune écriture
    expect(server.entry(u, 'accounts', acc.id)).toMatchObject({ version: 2, deleted: true });
  });

  it('modification sur A, suppression périmée sur B : conflit, rien supprimé, B reçoit la version de A', async () => {
    const server = new MemoryTransport();
    const u = randomUUID();
    await seed(server, u);
    const A = await device(server, u);
    const B = await device(server, u);
    const acc = await A.repo.createAccount(account('Garde'));
    await B.space.sync!.request();
    await A.repo.updateAccount(acc.id, { name: 'Gardé par A' });
    const e = await reject(B.repo.deleteAccount(acc.id));
    expect(e.reloaded).toBe(true);
    expect(server.entry(u, 'accounts', acc.id)).toMatchObject({ version: 2, deleted: false, row: { name: 'Gardé par A' } });
    expect(await B.cache.accounts.get(acc.id)).toMatchObject({ name: 'Gardé par A' });
  });

  it('lot de plusieurs lignes dont une seule est périmée (contribution à un objectif modifié ailleurs) : lot entier refusé, contribution NON créée, montant non fusionné', async () => {
    const server = new MemoryTransport();
    const u = randomUUID();
    await seed(server, u);
    const A = await device(server, u);
    const B = await device(server, u);
    const goal = await A.repo.saveGoal({ name: 'Voyage', targetAmount: 100000, currency: 'MAD', savedAmount: 1000, priority: 'low', trackLinkedAccount: false, status: 'active', icon: 'X', color: '#fff' });
    await B.space.sync!.request();
    await A.repo.saveGoal({ ...goal, name: 'Voyage (renommé par A)' }); // objectif v2
    const contributions = server.rows(u, 'goalContributions').length;
    // B ajoute une contribution : un lot = objectif (montant épargné, périmé) + nouvelle contribution.
    const e = await reject(B.repo.addGoalContribution(goal.id, 500, '2026-03-02'));
    expect(e).toBeInstanceOf(CloudConflictError);
    expect(e.conflicts.map((c) => [c.table, c.key])).toEqual([['goals', goal.id]]);
    expect(e.reloaded).toBe(true);
    expect(server.rows(u, 'goalContributions')).toHaveLength(contributions); // rien d'appliqué (atomicité)
    expect(server.entry(u, 'goals', goal.id)).toMatchObject({ version: 2, row: { name: 'Voyage (renommé par A)', savedAmount: 1000 } });
    expect(await B.cache.table('goals').get(goal.id)).toMatchObject({ name: 'Voyage (renommé par A)', savedAmount: 1000 });
    expect((await B.cache.table('goalContributions').toArray()).some((c: Row) => c.goalId === goal.id)).toBe(false);
    // Nouvel essai explicite : contribution enregistrée une fois, sur l'objectif à jour.
    await B.repo.addGoalContribution(goal.id, 500, '2026-03-02');
    expect(server.entry(u, 'goals', goal.id)).toMatchObject({ version: 3, row: { name: 'Voyage (renommé par A)', savedAmount: 1500 } });
    expect(server.rows(u, 'goalContributions')).toHaveLength(contributions + 1);
  });
});

describe('V4.3 — rechargement impossible : message de repli, aucune écriture, aucune nouvelle tentative', () => {
  async function stale() {
    const server = new MemoryTransport();
    const u = randomUUID();
    await seed(server, u);
    const A = await device(server, u);
    const B = await device(server, u);
    const acc = await A.repo.createAccount(account('X'));
    await B.space.sync!.request();
    await A.repo.updateAccount(acc.id, { name: 'A' });
    return { server, u, A, B, acc };
  }

  it('récupération en échec (réseau) : reloaded = false, message « rechargez la page », cache inchangé', async () => {
    const { B, acc } = await stale();
    B.state.fail = new TypeError('Failed to fetch');
    const e = await reject(B.repo.updateAccount(acc.id, { name: 'B' }));
    expect(e.reloaded).toBe(false);
    expect(errorMessage(e)).toBe(fr['cloud.write.conflict']);
    expect(await version(B.cache, 'accounts', acc.id)).toBe(1);
    B.state.fail = null; // retour du réseau : la synchronisation suivante rattrape
    await B.space.sync!.request();
    expect(await version(B.cache, 'accounts', acc.id)).toBe(2);
  });

  it('récupération bloquée, appel direct : attente bornée au délai demandé, false', async () => {
    const { B, acc } = await stale();
    B.state.hang = true;
    const t0 = Date.now();
    expect(await B.space.sync!.reloadAfterConflict([{ table: 'accounts', key: acc.id, expectedVersion: 1, actualVersion: 2, actualDeleted: false }], { timeoutMs: 200 })).toBe(false);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('récupération bloquée, À TRAVERS l’enveloppe : l’erreur est rendue après le délai RÉEL de 10 s (pas avant, pas indéfiniment), reloaded = false', { timeout: 30_000 }, async () => {
    const { B, acc } = await stale();
    B.state.hang = true;
    expect(CONFLICT_RELOAD_TIMEOUT_MS).toBe(10_000);
    const t0 = Date.now();
    const e = await reject(B.repo.updateAccount(acc.id, { name: 'B' }));
    const elapsed = Date.now() - t0;
    expect(e).toBeInstanceOf(CloudConflictError);
    expect(e.reloaded).toBe(false);
    expect(errorMessage(e)).toBe(fr['cloud.write.conflict']);
    expect(elapsed).toBeGreaterThanOrEqual(10_000);
    expect(elapsed).toBeLessThan(13_000);
  });

  it('espace fermé (déconnexion, changement de compte) : aucun rechargement, reloaded = false', async () => {
    const { B, acc } = await stale();
    const sync = B.space.sync!;
    sync.stop();
    const e = await reject(B.repo.updateAccount(acc.id, { name: 'B' }));
    expect(e.reloaded).toBe(false);
  });

  it('conflit sans ligne serveur vérifiable (actualVersion nulle) : reloaded = false', async () => {
    const { B } = await stale();
    expect(await B.space.sync!.reloadAfterConflict([{ table: 'accounts', key: randomUUID(), expectedVersion: 1, actualVersion: null, actualDeleted: null }])).toBe(false);
    expect(await B.space.sync!.reloadAfterConflict([])).toBe(false);
  });

  it('autres erreurs (réseau, règle métier, élément introuvable) : même erreur, même message qu’avant V4.3, aucun rechargement déclenché', async () => {
    const { B, server, acc } = await stale();
    await B.space.sync!.request();
    const pulls = B.state.pulls;
    server.failNext = new TypeError('Failed to fetch');
    const network = await B.repo.updateAccount(acc.id, { name: 'B' }).catch((x: unknown) => x);
    expect(network).toBeInstanceOf(CloudTransportError);
    expect(errorMessage(network)).toBe(fr['cloud.write.unconfirmed']);
    const rule = await B.repo.updateAccount(acc.id, { name: '   ' }).catch((x: unknown) => x); // nom vide : règle métier
    expect((rule as Error).name).toBe('ValidationError');
    const missing = await B.repo.updateAccount(randomUUID(), { name: 'Z' }).catch((x: unknown) => x);
    expect(missing).toBeInstanceOf(Error);
    for (const e of [network, rule, missing]) {
      expect(e).not.toBeInstanceOf(CloudConflictError);
      expect((e as { reloaded?: unknown }).reloaded).toBeUndefined();
    }
    expect(B.state.pulls).toBe(pulls);
  });
});

describe('V4.3 — m1 : liste de conflits incomplète ou illisible → jamais « rechargé »', () => {
  /** Transport dont les conflits sont rendus incomplets (entrée serveur illisible, retirée par l'analyse). */
  const partial = (t: CloudTransport): CloudTransport => ({
    kind: 'partiel',
    commit: (c) => t.commit(c).catch((e: unknown) => {
      if (e instanceof CloudConflictError) throw new CloudConflictError(e.conflicts, { complete: false });
      throw e;
    }),
    resolve: (id, user) => t.resolve(id, user),
  });

  it('liste partielle : la ligne listée est bien rechargée, mais reloaded = false (lignes refusées non toutes identifiées) et message de repli', async () => {
    const server = new MemoryTransport();
    const u = randomUUID();
    await seed(server, u);
    const A = await device(server, u);
    const B = await device(server, u, partial);
    const acc = await A.repo.createAccount(account('X'));
    await B.space.sync!.request();
    await A.repo.updateAccount(acc.id, { name: 'A' });
    const e = await reject(B.repo.updateAccount(acc.id, { name: 'B' }));
    expect(e.complete).toBe(false);
    expect(await version(B.cache, 'accounts', acc.id)).toBe(2); // la récupération a bien eu lieu
    expect(e.reloaded).toBe(false); // … mais rien ne peut être affirmé
    expect(errorMessage(e)).toBe(fr['cloud.write.conflict']);
  });

  it('entrées inexploitables (table inconnue, clé vide, version serveur non entière) : false même si les autres lignes sont à jour', async () => {
    const server = new MemoryTransport();
    const u = randomUUID();
    await seed(server, u);
    const A = await device(server, u);
    const B = await device(server, u);
    const acc = await A.repo.createAccount(account('X'));
    await B.space.sync!.request();
    const ok = { table: 'accounts' as const, key: acc.id, expectedVersion: 0, actualVersion: 1, actualDeleted: false };
    expect(await B.space.sync!.reloadAfterConflict([ok])).toBe(true); // témoin : ligne valide et à jour
    for (const bad of [
      { ...ok, table: 'inconnue' as never },
      { ...ok, key: '' },
      { ...ok, actualVersion: 1.5 },
      { ...ok, actualVersion: 0 },
    ]) expect(await B.space.sync!.reloadAfterConflict([ok, bad])).toBe(false);
    expect(await B.space.sync!.reloadAfterConflict([ok], { complete: false })).toBe(false);
  });
});

describe('V4.3 — m2 : session changée pendant le rechargement → false', () => {
  async function upToDate() {
    const server = new MemoryTransport();
    const u = randomUUID();
    await seed(server, u);
    const A = await device(server, u);
    const B = await device(server, u);
    const acc = await A.repo.createAccount(account('X'));
    await A.repo.updateAccount(acc.id, { name: 'A' });
    await B.space.sync!.request(); // cache de B déjà à jour (v2) : la vérification des clés seule répondrait « vrai »
    const conflict = [{ table: 'accounts' as const, key: acc.id, expectedVersion: 1, actualVersion: 2, actualDeleted: false }];
    expect(await B.space.sync!.reloadAfterConflict(conflict)).toBe(true); // témoin
    return { B, conflict };
  }

  it('session d’un autre utilisateur dès le départ : false, aucune récupération', async () => {
    const { B, conflict } = await upToDate();
    const pulls = B.state.pulls;
    B.state.session = 'autre-utilisateur';
    expect(await B.space.sync!.reloadAfterConflict(conflict)).toBe(false);
    expect(B.state.pulls).toBe(pulls);
  });

  it('session changée pendant la récupération (récupération abandonnée) : false, même si le cache semble à jour', async () => {
    const { B, conflict } = await upToDate();
    B.state.sessionReads = 0;
    B.state.switchSessionAfter = 2; // départ, puis contrôle avant la requête : ensuite, un autre utilisateur
    expect(await B.space.sync!.reloadAfterConflict(conflict)).toBe(false);
  });

  it('session d’un autre utilisateur au moment de l’écriture, puis revenue : la récupération abandonnée suffit à répondre false', async () => {
    const { B, conflict } = await upToDate();
    B.state.sessionReads = 0;
    B.state.otherSessionAtReads = new Set([3]); // seul le contrôle avant l'écriture voit un autre utilisateur
    expect(await B.space.sync!.reloadAfterConflict(conflict)).toBe(false);
  });

  it('session changée APRÈS l’application, juste avant de conclure : false', async () => {
    const { B, conflict } = await upToDate();
    B.state.sessionReads = 0;
    B.state.switchSessionAfter = 3; // départ, avant la requête, avant l'écriture : le contrôle final voit un autre utilisateur
    const pulls = B.state.pulls;
    expect(await B.space.sync!.reloadAfterConflict(conflict)).toBe(false);
    expect(B.state.pulls).toBe(pulls + 1); // la récupération a bien eu lieu jusqu'au bout
  });
});

describe('V4.3 — isolation entre utilisateurs', () => {
  it('le rechargement après conflit ne lit que les lignes de l’utilisateur (aucune ligne d’un autre compte dans le cache)', async () => {
    const server = new MemoryTransport();
    const u = randomUUID();
    const other = randomUUID();
    await seed(server, u);
    await seed(server, other);
    const A = await device(server, u);
    const B = await device(server, u);
    const acc = await A.repo.createAccount(account('Mien'));
    await B.space.sync!.request();
    await A.repo.updateAccount(acc.id, { name: 'Mien v2' });
    await commitAs(server, other, [put('accounts', { id: randomUUID(), userId: other, ...account('Autre compte'), createdAt: '2026-03-01T00:00:00.000Z', updatedAt: '2026-03-01T00:00:00.000Z' })]);
    const e = await reject(B.repo.updateAccount(acc.id, { name: 'B' }));
    expect(e.reloaded).toBe(true);
    const all = (await B.cache.accounts.toArray()) as unknown as Row[];
    expect(all.every((r) => r.userId === u)).toBe(true);
    expect(all.some((r) => r.name === 'Autre compte')).toBe(false);
  });
});
