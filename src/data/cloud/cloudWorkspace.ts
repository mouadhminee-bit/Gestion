/**
 * Espace de données Cloud d'une session (Plan directeur V1, V3.5) : ouvert une fois le
 * chargement initial RÉUSSI pour l'utilisateur (V3.4), fermé à la fin de la session.
 *
 *  - `repo` : `CloudRepository(uid, transport)` — toutes les écritures (lots soumis au serveur,
 *    cache mis à jour seulement après confirmation) ; démo, pièces jointes et restauration
 *    refusées jusqu'à V5 par une garde EXTÉRIEURE au dépôt (`guardUnsupported`) : le contrat
 *    de `CloudRepository` (aucune méthode métier redéfinie) est inchangé ;
 *  - `reader` : lecteur d'affichage du MÊME cache, qui ne voit que les données confirmées
 *    (`CloudSnapshotReader`, option O1) ;
 *  - `sync` (V4.2) : synchronisation incrémentale du MÊME cache (`CloudSync`), démarrée à
 *    l'ouverture (retour au premier plan, retour du réseau, toutes les 50 s), dans la même file
 *    d'opérations que le dépôt ; absente sans source de récupération ;
 *  - conflits (V4.3, R3 : `reloadOnConflict`) : une écriture refusée pour conflit de version
 *    (`CloudConflictError`, rien d'enregistré) déclenche le rechargement des lignes concernées par
 *    la synchronisation, AVANT que l'erreur ne soit rendue ; l'erreur indique si ce rechargement a
 *    abouti (`reloaded`), pour le message affiché. Aucune fusion, aucune nouvelle tentative
 *    automatique : c'est l'utilisateur qui recommence, à partir des données rechargées ;
 *  - `close()` : arrête la synchronisation (aucune écriture ne peut plus avoir lieu) PUIS ferme la
 *    connexion au cache (la suppression du cache à la déconnexion, D6, n'est alors pas retardée
 *    par cet onglet ; aucune réouverture automatique).
 * Le cache est toujours `nexora-cache-<uid>` : la base locale `nexora` n'est jamais ouverte.
 */
import type { DexieOptions } from 'dexie';
import { REPOSITORY_METHODS, type NexoraRepository } from '../contracts';
import { WITH_BASE_VERSIONS, type BaseVersion } from '../baseVersions';
import type { ID } from '@/domain/types';
import { CloudCacheDB, cloudCacheName } from './CloudCacheDB';
import { CloudRepository } from './CloudRepository';
import { createCloudSnapshotReader, type SnapshotSource } from './CloudSnapshotReader';
import type { CloudReadSource } from './CloudReader';
import { CloudSync, createOperationQueue } from './CloudSync';
import { CloudConflictError, type CloudTransport } from './transport';

/** Fonction non disponible en mode Cloud (jusqu'à V5) : refusée, sans aucune lecture ni écriture. */
export class CloudFeatureUnavailableError extends Error {
  constructor(public readonly feature: 'attachments' | 'restore' | 'demo') {
    super(`Fonction non disponible en mode Cloud (${feature}).`);
    this.name = 'CloudFeatureUnavailableError';
  }
}

/** Méthodes refusées en mode Cloud jusqu'à V5 et fonction concernée. */
const UNSUPPORTED: Readonly<Record<string, CloudFeatureUnavailableError['feature']>> = {
  addAttachment: 'attachments',
  restoreBackup: 'restore',
  replaceWithSnapshot: 'demo',
};

/**
 * Garde de l'application (V3.5) : les méthodes de `UNSUPPORTED` sont refusées AVANT d'atteindre
 * le dépôt (aucun appel au serveur, aucune écriture) ; toutes les autres sont transmises telles
 * quelles. N'affecte ni `CloudRepository` ni ses suites de contrat.
 */
export function guardUnsupported(repo: NexoraRepository): NexoraRepository {
  return new Proxy(repo, {
    get(target, prop) {
      if (prop === WITH_BASE_VERSIONS) return forwardBaseVersions(target, guardUnsupported); // T5 : même garde sur la vue
      if (typeof prop === 'string' && Object.prototype.hasOwnProperty.call(UNSUPPORTED, prop)) {
        const feature = UNSUPPORTED[prop];
        return () => Promise.reject(new CloudFeatureUnavailableError(feature));
      }
      return Reflect.get(target, prop, target);
    },
  });
}

const REPOSITORY_METHOD_SET = new Set<string>(REPOSITORY_METHODS);

/**
 * T5 : une enveloppe du dépôt s'applique AUSSI à la vue « versions de référence » du dépôt
 * enveloppé (`withBaseVersions`) ; sans cela, la vue contournerait la garde ou le traitement des
 * conflits de V4.3. `undefined` si le dépôt enveloppé n'offre pas cette vue (mode local).
 */
function forwardBaseVersions(target: NexoraRepository, wrap: (r: NexoraRepository) => NexoraRepository) {
  const view = (target as unknown as Record<symbol, unknown>)[WITH_BASE_VERSIONS];
  if (typeof view !== 'function') return undefined;
  return (b: readonly BaseVersion[]) => wrap((view as (x: readonly BaseVersion[]) => NexoraRepository).call(target, b));
}

/**
 * Traitement des conflits (V4.3, R3), EXTÉRIEUR au dépôt (contrat de `CloudRepository` inchangé) :
 * toute méthode du dépôt rejetée par un `CloudConflictError` attend le rechargement des lignes en
 * conflit (`CloudSync.reloadAfterConflict`), puis rejette LA MÊME erreur, marquée `reloaded`. Le
 * rechargement s'exécute après la fin de l'opération refusée (même file d'opérations) : il ne
 * peut pas la croiser. Sans synchronisation : erreur inchangée (`reloaded` nul).
 */
export function reloadOnConflict(repo: NexoraRepository, sync: CloudSync | null): NexoraRepository {
  if (!sync) return repo;
  return new Proxy(repo, {
    get(target, prop) {
      if (prop === WITH_BASE_VERSIONS) return forwardBaseVersions(target, (r) => reloadOnConflict(r, sync)); // T5 : même traitement des conflits
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function' || typeof prop !== 'string' || !REPOSITORY_METHOD_SET.has(prop)) return value;
      return (...args: unknown[]) =>
        (value as (...a: unknown[]) => Promise<unknown>).apply(target, args).catch(async (e: unknown) => {
          if (e instanceof CloudConflictError && e.reloaded === null) e.reloaded = await sync.reloadAfterConflict(e.conflicts, { complete: e.complete });
          throw e;
        });
    },
  });
}

export interface CloudWorkspace {
  readonly userId: ID;
  readonly repo: NexoraRepository;
  readonly reader: SnapshotSource;
  /** Synchronisation incrémentale (V4.2), `null` sans source de récupération. */
  readonly sync: CloudSync | null;
  close(): void;
}

export interface CloudWorkspacePort {
  open(userId: ID): CloudWorkspace;
}

export interface CloudWorkspaceDeps {
  /** Transport des écritures (`HttpTransport` en production, lié à la session du client). */
  readonly transport: CloudTransport;
  /** Source de récupération des changements (`HttpReadSource` en production) : sans elle, aucune synchronisation. */
  readonly source?: CloudReadSource;
  /** Fabrique IndexedDB (tests : fabrique distincte). */
  readonly indexedDB?: IDBFactory;
  readonly IDBKeyRange?: typeof IDBKeyRange;
}

export function createCloudWorkspacePort(deps: CloudWorkspaceDeps): CloudWorkspacePort {
  const dexie: DexieOptions | undefined = deps.indexedDB ? { indexedDB: deps.indexedDB, IDBKeyRange: deps.IDBKeyRange ?? globalThis.IDBKeyRange } : undefined;
  return {
    open(userId) {
      const cache = new CloudCacheDB(cloudCacheName(userId), { userId, dexie });
      const queue = createOperationQueue();
      const sync = deps.source ? new CloudSync({ userId, cache, source: deps.source, queue }) : null;
      const repo = guardUnsupported(reloadOnConflict(new CloudRepository(userId, { cache, transport: deps.transport, queue }), sync));
      const reader = createCloudSnapshotReader(cache, userId);
      sync?.start(); // déclencheurs du navigateur (aucun hors navigateur)
      return {
        userId,
        repo,
        reader,
        sync,
        close: () => {
          sync?.stop();
          cache.close();
        },
      };
    },
  };
}
