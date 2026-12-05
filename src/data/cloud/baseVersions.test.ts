/**
 * T5 — prévention des écrasements silencieux (qualification de P63).
 *
 * Un formulaire d'édition garde la version serveur de sa copie, lue à son ouverture
 * (`baseVersionsOf`), et enregistre par `withBaseVersions` : le SERVEUR (`apply_changeset`, simulé
 * par `MemoryTransport` sous le même contrat) compare cette version à la version courante et refuse
 * le lot entier si l'élément a changé entre-temps, même si la synchronisation V4.2 a déjà actualisé
 * le cache de l'appareil. Le traitement V4.3 s'applique alors (rechargement, message).
 *
 * Chaque cas vérifie les données PERSISTÉES côté serveur (`server.entry`), pas seulement l'erreur.
 * Les cas « témoin » rejouent le même scénario SANS version de référence : ils montrent le défaut
 * d'origine (écriture acceptée, modification de A perdue) et servent de contrôle négatif.
 *
 * Espace de travail RÉEL (`createCloudWorkspacePort` : dépôt + garde + traitement des conflits +
 * synchronisation), caches fake-indexeddb, aucune requête réelle, aucun accès DEV/PROD.
 */
import { randomUUID } from 'node:crypto';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type { NexoraRepository } from '../contracts';
import type { Account, Transaction } from '@/domain/types';
import type { TransactionDraft } from '@/domain/validation';
import { errorMessage } from '@/components/ui/Toast';
import fr from '@/i18n/locales/fr';
import { commitAs, put, seed } from '@/test/cloudData';
import { baseVersionsOf, canonicalKey, versionMapKey, withBaseVersions, type BaseVersion } from '../baseVersions';
import { CloudCacheDB, cloudCacheName } from './CloudCacheDB';
import { loadCloudCache } from './CloudLoader';
import { CloudFeatureUnavailableError, createCloudWorkspacePort, type CloudWorkspace } from './cloudWorkspace';
import { MemoryTransport } from './MemoryTransport';
import { CloudConflictError, keyString, type CloudTransport } from './transport';

type Row = Record<string, unknown>;

/** Transport qui compte les lots envoyés au serveur. */
function counting(inner: CloudTransport) {
  const state = { commits: 0 };
  const t: CloudTransport = { ...inner, kind: 'compteur', commit: (c) => (state.commits++, inner.commit(c)) };
  return { t, state };
}

/** Un appareil : cache chargé (avec curseur), puis espace de travail Cloud réel. */
async function device(server: MemoryTransport, uid: string) {
  const factory = new IDBFactory();
  const loader = new CloudCacheDB(cloudCacheName(uid), { userId: uid, dexie: { indexedDB: factory, IDBKeyRange } });
  await loadCloudCache(server.readSource(uid), loader, uid);
  loader.close();
  const { t, state } = counting(server.as(uid));
  const port = createCloudWorkspacePort({ transport: t, source: server.readSource(uid), indexedDB: factory, IDBKeyRange });
  const space: CloudWorkspace = port.open(uid);
  const cache = new CloudCacheDB(cloudCacheName(uid), { userId: uid, dexie: { indexedDB: factory, IDBKeyRange } });
  /** Ce que fait un formulaire à son ouverture : instantané affiché, copie et versions de référence. */
  const open = async <T extends { id: string }>(table: 'accounts' | 'transactions' | 'goals', id: string) => {
    const snap = (await space.reader.snapshot())!;
    const copy = (snap[table] as unknown as T[]).find((r) => r.id === id)!;
    return { snap, copy: structuredClone(copy), bases: baseVersionsOf(snap, table, [id]) };
  };
  return { space, repo: space.repo, cache, commits: state, open };
}

const rejected = async (p: Promise<unknown>) =>
  (await p.then(
    () => {
      throw new Error('écriture acceptée à tort');
    },
    (err: unknown) => err,
  )) as CloudConflictError;

/** A modifie la ligne directement sur le serveur (autre appareil, autre champ). */
async function changeOnServer(server: MemoryTransport, uid: string, table: 'accounts' | 'transactions', id: string, patch: Row) {
  const cur = server.entry(uid, table, id)!;
  await commitAs(server, uid, [put(table, { ...(cur.row as Row), ...patch }, cur.version)]);
}

async function setup() {
  const server = new MemoryTransport();
  const u = randomUUID();
  const data = await seed(server, u);
  return { server, u, data, A: await device(server, u), B: await device(server, u) };
}

const transferDraft = (out: Transaction, amount: number): TransactionDraft =>
  ({ type: 'transfer', amount, date: out.date, label: out.label, accountId: out.accountId, toAccountId: out.counterpartAccountId, categoryId: out.categoryId, subcategoryId: null, tags: [], status: out.status, notes: out.notes }) as TransactionDraft;

describe('T5 — le serveur refuse l’écrasement silencieux (versions de référence)', () => {
  it('comptes : A change la couleur, B (synchronisé, formulaire ouvert avant) enregistre le nom → refus serveur 409, données de A conservées ; réouverture puis nouvel enregistrement', async () => {
    const { server, u, data, A, B } = await setup();
    const id = (data.accounts![0] as unknown as Account).id;
    const before = server.entry(u, 'accounts', id)!;
    const form = await B.open<Account>('accounts', id); // B ouvre le formulaire (v1)
    expect(form.bases).toEqual([{ table: 'accounts', key: id, version: before.version }]);

    await A.repo.updateAccount(id, { color: '#a1a1a1' }); // A, autre champ → v2
    await B.space.sync!.request(); // la synchronisation V4.2 actualise le cache de B (v2)
    expect((await B.cache.serverVersions.get(['accounts', keyString(id)]))?.version).toBe(before.version + 1);

    const e = await rejected(withBaseVersions(B.repo, form.bases).updateAccount(id, { ...form.copy, name: 'Nom de B' }));
    expect(e).toBeInstanceOf(CloudConflictError);
    expect(e.conflicts).toEqual([expect.objectContaining({ table: 'accounts', key: id, expectedVersion: before.version, actualVersion: before.version + 1 })]);
    expect(e.reloaded).toBe(true); // V4.3 : lignes rechargées
    expect(errorMessage(e)).toBe(fr['cloud.write.conflictReloaded']);
    // Serveur : la version de A, intacte ; rien de B.
    expect(server.entry(u, 'accounts', id)).toMatchObject({ version: before.version + 1, row: { color: '#a1a1a1', name: (before.row as Row).name } });

    // B rouvre l'élément (copie et version actuelles) et enregistre volontairement.
    const again = await B.open<Account>('accounts', id);
    expect(again.copy.color).toBe('#a1a1a1');
    await withBaseVersions(B.repo, again.bases).updateAccount(id, { ...again.copy, name: 'Nom de B' });
    expect(server.entry(u, 'accounts', id)).toMatchObject({ version: before.version + 2, row: { color: '#a1a1a1', name: 'Nom de B' } });
  });

  it('témoin (contrôle négatif) : même scénario SANS version de référence → accepté, la couleur de A est écrasée en silence', async () => {
    const { server, u, data, A, B } = await setup();
    const id = (data.accounts![0] as unknown as Account).id;
    const oldColor = (server.entry(u, 'accounts', id)!.row as Row).color;
    const form = await B.open<Account>('accounts', id);
    await A.repo.updateAccount(id, { color: '#a1a1a1' });
    await B.space.sync!.request();
    await B.repo.updateAccount(id, { ...form.copy, name: 'Nom de B' }); // aucune erreur
    expect(server.entry(u, 'accounts', id)!.row).toMatchObject({ name: 'Nom de B', color: oldColor });
    expect(oldColor).not.toBe('#a1a1a1');
  });

  it('pas de faux conflit : élément inchangé ailleurs (autre compte modifié par A) → enregistrement accepté', async () => {
    const { server, u, data, A, B } = await setup();
    const [a0, a1] = data.accounts as unknown as Account[];
    const form = await B.open<Account>('accounts', a0.id);
    await A.repo.updateAccount(a1.id, { color: '#a1a1a1' });
    await B.space.sync!.request();
    await withBaseVersions(B.repo, form.bases).updateAccount(a0.id, { ...form.copy, name: 'Nom de B' });
    expect(server.entry(u, 'accounts', a0.id)).toMatchObject({ version: 2, row: { name: 'Nom de B' } });
    expect(server.entry(u, 'accounts', a1.id)!.row).toMatchObject({ color: '#a1a1a1' });
  });

  it('lecteur : les versions de l’instantané sont celles du cache (`serverVersions`, lignes actives), lues avec les lignes', async () => {
    const { B } = await setup();
    const snap = (await B.space.reader.snapshot())!;
    const recs = (await B.cache.serverVersions.toArray()).filter((r) => !r.deleted);
    expect(snap.versions!.size).toBe(recs.length);
    for (const r of recs) expect(snap.versions!.get(versionMapKey(r.table, r.key))).toBe(r.version);
    for (const a of snap.accounts) expect(snap.versions!.get(versionMapKey('accounts', keyString(a.id)))).toBe(1);
    // La forme canonique de `baseVersions` (mode local sans module Cloud) est celle du transport.
    for (const k of ['abc', ['2026-03', 'cat'], ['x', null]] as never[]) expect(canonicalKey(k)).toBe(keyString(k));
  });

  it('virement (2 lignes) : A ne modifie que la ligne d’arrivée → le lot ENTIER est refusé, aucune ligne écrite (atomicité)', async () => {
    const { server, u, data, A, B } = await setup();
    const [a0, a1] = data.accounts as unknown as Account[];
    const [out, inc] = await A.repo.createTransaction(transferDraft({ date: '2026-03-10', label: 'Virement', accountId: a0.id, counterpartAccountId: a1.id, categoryId: null, status: 'cleared' } as Transaction, 5000));
    await B.space.sync!.request();
    const snap = (await B.space.reader.snapshot())!;
    const bases = baseVersionsOf(snap, 'transactions', [out.id, inc.id]); // le formulaire protège le groupe entier
    expect(bases.map((b) => b.version)).toEqual([1, 1]);

    await changeOnServer(server, u, 'transactions', inc.id, { notes: 'note de A' }); // v2 de la ligne d'arrivée seulement
    await B.space.sync!.request();
    const e = await rejected(withBaseVersions(B.repo, bases).updateTransaction(out.id, transferDraft(out, 7000)));
    expect(e).toBeInstanceOf(CloudConflictError);
    expect(e.conflicts).toEqual([expect.objectContaining({ table: 'transactions', key: inc.id, expectedVersion: 1, actualVersion: 2 })]);
    // Ligne de départ NON écrite (pas d'application partielle) ; ligne d'arrivée = version de A.
    expect(server.entry(u, 'transactions', out.id)).toMatchObject({ version: 1, row: { amount: 5000 } });
    expect(server.entry(u, 'transactions', inc.id)).toMatchObject({ version: 2, row: { amount: 5000, notes: 'note de A' } });

    // Réouverture puis enregistrement volontaire : les deux lignes passent ensemble.
    const snap2 = (await B.space.reader.snapshot())!;
    const out2 = snap2.transactions.find((t) => t.id === out.id)!;
    await withBaseVersions(B.repo, baseVersionsOf(snap2, 'transactions', [out.id, inc.id])).updateTransaction(out.id, transferDraft({ ...out2, notes: 'note de A' }, 7000));
    expect(server.entry(u, 'transactions', out.id)).toMatchObject({ version: 2, row: { amount: 7000 } });
    expect(server.entry(u, 'transactions', inc.id)).toMatchObject({ version: 3, row: { amount: 7000, notes: 'note de A' } });
  });

  it('témoin virement (contrôle négatif) : seule la ligne de départ protégée → accepté, la note de A sur la ligne d’arrivée est perdue', async () => {
    const { server, u, data, A, B } = await setup();
    const [a0, a1] = data.accounts as unknown as Account[];
    const [out, inc] = await A.repo.createTransaction(transferDraft({ date: '2026-03-10', label: 'Virement', accountId: a0.id, counterpartAccountId: a1.id, categoryId: null, status: 'cleared' } as Transaction, 5000));
    await B.space.sync!.request();
    const bases = baseVersionsOf((await B.space.reader.snapshot())!, 'transactions', [out.id]);
    await changeOnServer(server, u, 'transactions', inc.id, { notes: 'note de A' });
    await B.space.sync!.request();
    await withBaseVersions(B.repo, bases).updateTransaction(out.id, transferDraft(out, 7000));
    expect(server.entry(u, 'transactions', inc.id)!.row).toMatchObject({ amount: 7000 });
    expect((server.entry(u, 'transactions', inc.id)!.row as Row).notes ?? null).toBeNull();
  });

  it('suppression : élément modifié ailleurs depuis l’ouverture → suppression refusée, ligne de A conservée (non supprimée)', async () => {
    const { server, u, data, A, B } = await setup();
    const tx = (data.transactions as unknown as Transaction[]).find((t) => !t.transferId && t.type === 'expense')!;
    const form = await B.open<Transaction>('transactions', tx.id);
    await A.repo.updateTransaction(tx.id, { type: 'expense', amount: tx.amount, date: tx.date, label: 'Libellé de A', accountId: tx.accountId, categoryId: tx.categoryId, subcategoryId: tx.subcategoryId, tags: [], status: tx.status } as TransactionDraft);
    await B.space.sync!.request();
    const e = await rejected(withBaseVersions(B.repo, form.bases).deleteTransactions([tx.id]));
    expect(e).toBeInstanceOf(CloudConflictError);
    expect(server.entry(u, 'transactions', tx.id)).toMatchObject({ version: 2, row: { label: 'Libellé de A' } });
    expect(server.rows(u, 'transactions').some((r) => (r as Row).id === tx.id)).toBe(true);
  });

  it('version de référence invalide → opération refusée AVANT tout envoi au serveur', async () => {
    const { server, u, data, B } = await setup();
    const id = (data.accounts![0] as unknown as Account).id;
    const bad: BaseVersion[][] = [
      [{ table: 'accounts', key: id, version: 0 }],
      [{ table: 'accounts', key: id, version: 1.5 }],
      [{ table: 'meta' as never, key: id, version: 1 }],
      [{ table: 'inconnue' as never, key: id, version: 1 }],
    ];
    for (const b of bad) {
      await expect(withBaseVersions(B.repo, b).updateAccount(id, { name: 'X' })).rejects.toThrow(/Version de référence invalide/);
    }
    expect(B.commits.commits).toBe(0);
    expect(server.entry(u, 'accounts', id)!.version).toBe(1);
  });

  it('la vue reste soumise à la garde V3.5 (pièces jointes refusées sans envoi) et au traitement V4.3', async () => {
    const { B, data } = await setup();
    const tx = (data.transactions as unknown as Transaction[])[0];
    const bases = baseVersionsOf((await B.space.reader.snapshot())!, 'transactions', [tx.id]);
    await expect(withBaseVersions(B.repo, bases).addAttachment(tx.id, new File(['x'], 'x.txt'))).rejects.toBeInstanceOf(CloudFeatureUnavailableError);
    expect(B.commits.commits).toBe(0);
  });

  it('mode local, ou aucune version : le dépôt est rendu tel quel', () => {
    const local = { updateAccount: async () => {} } as unknown as NexoraRepository; // dépôt sans vue Cloud
    expect(withBaseVersions(local, [{ table: 'accounts', key: 'x', version: 1 }])).toBe(local);
    expect(withBaseVersions(local, [])).toBe(local);
    expect(withBaseVersions(local, null)).toBe(local);
    expect(baseVersionsOf({}, 'accounts', ['x'])).toEqual([]); // instantané local : aucune version
  });
});
