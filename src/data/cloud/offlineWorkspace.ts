/**
 * Espace de données HORS LIGNE (Plan directeur V1, V4.4 — D4 ; décisions V4.0 A1, A1-b).
 *
 * Ouvert seulement quand le démarrage n'a pas pu vérifier la session auprès du service (réseau
 * indisponible) ET que l'accès hors ligne a été accordé (`offlineAccess.ts` : session du SDK
 * présente, même utilisateur, dernière vérification complète de moins de 7 jours, horloge
 * cohérente, cache complet et marqué chargé).
 *
 * Lecture seule par construction :
 *  - AUCUN `CloudRepository`, AUCUN `HttpTransport`, AUCUNE synchronisation : ce module n'importe
 *    ni le dépôt Cloud, ni le transport, ni la source de lecture HTTP (vérifié par les tests) ;
 *  - `reader` : instantané du cache (`CloudSnapshotReader`, données confirmées uniquement) ;
 *  - `repo` : seules les méthodes de LECTURE du cache (`READ_METHODS`) sont exécutées, par les
 *    règles de lecture communes (`RepositoryCore`) ; toute autre méthode est refusée
 *    (`CloudOfflineError`) avant toute lecture ou écriture — aucune file d'écritures ;
 *  - aucun appel réseau : seul IndexedDB est lu.
 */
import type { DexieOptions } from 'dexie';
import { REPOSITORY_METHODS, type NexoraRepository } from '../contracts';
import { RepositoryCore } from '../RepositoryCore';
import type { StoragePort } from '../storage';
import type { TableName } from '../tables';
import { DexieStorage } from '../local/DexieStorage';
import type { ID } from '@/domain/types';
import { CloudCacheDB, cloudCacheName } from './CloudCacheDB';
import { createCloudSnapshotReader, type SnapshotSource } from './CloudSnapshotReader';

/** Écriture refusée : l'application est hors ligne (lecture seule). Rien n'est enregistré ni mis en file. */
export class CloudOfflineError extends Error {
  constructor() {
    super('Hors ligne : consultation uniquement, aucune modification n’est enregistrée.');
    this.name = 'CloudOfflineError';
  }
}

/** Méthodes du dépôt qui ne font que lire le cache (aucun appel réseau, aucune écriture). */
export const READ_METHODS: ReadonlySet<string> = new Set(['snapshot', 'getSettings', 'getTransactionGroup', 'getAttachment', 'categoryUsage', 'exportBackup']);

const METHOD_SET = new Set<string>(REPOSITORY_METHODS);

/** Stockage en lecture seule : toute transaction (écriture) est refusée. */
class ReadOnlyStorage implements StoragePort {
  private readonly inner: DexieStorage;
  constructor(cache: CloudCacheDB) {
    this.inner = new DexieStorage(cache);
  }
  get name(): string {
    return this.inner.name;
  }
  get tables() {
    return this.inner.tables;
  }
  transaction<R>(_tables: readonly TableName[], _fn: () => Promise<R>): Promise<R> {
    return Promise.reject(new CloudOfflineError());
  }
}

/** Règles de lecture communes, sur le cache tel qu'il est. */
class OfflineReader extends RepositoryCore {}

export interface OfflineWorkspace {
  readonly userId: ID;
  readonly repo: NexoraRepository;
  readonly reader: SnapshotSource;
  close(): void;
}

export interface OfflineWorkspaceDeps {
  readonly indexedDB?: IDBFactory;
  readonly IDBKeyRange?: typeof IDBKeyRange;
}

/** Ouvre l'espace hors ligne de `userId` (cache existant uniquement, jamais créé : voir `checkOfflineCache`). */
export function openOfflineWorkspace(userId: ID, deps: OfflineWorkspaceDeps = {}): OfflineWorkspace {
  const dexie: DexieOptions | undefined = deps.indexedDB ? { indexedDB: deps.indexedDB, IDBKeyRange: deps.IDBKeyRange ?? globalThis.IDBKeyRange } : undefined;
  const cache = new CloudCacheDB(cloudCacheName(userId), { userId, dexie });
  const reader = createCloudSnapshotReader(cache, userId);
  const core = new OfflineReader(new ReadOnlyStorage(cache), userId);
  const repo = new Proxy(core as unknown as NexoraRepository, {
    get(target, prop) {
      if (typeof prop !== 'string' || !METHOD_SET.has(prop)) return undefined; // ni vue « versions », ni symbole
      if (prop === 'snapshot') return () => reader.snapshot();
      if (READ_METHODS.has(prop)) {
        const fn = Reflect.get(target, prop, target) as (...a: unknown[]) => Promise<unknown>;
        return (...args: unknown[]) => fn.apply(target, args);
      }
      return () => Promise.reject(new CloudOfflineError());
    },
  });
  return { userId, repo, reader, close: () => cache.close() };
}
