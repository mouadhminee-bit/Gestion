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
 *
 * Connectivité (V4.4, D4 ; décisions V4.0 A1, R5) — uniquement avec `deps.reconnect` :
 *  - le transport peut être une FABRIQUE, appelée à l'ouverture seulement (aucun `HttpTransport`
 *    n'est créé tant qu'aucun espace en ligne n'est ouvert ; l'espace hors ligne de démarrage,
 *    `offlineWorkspace.ts`, n'en crée jamais) ;
 *  - perte du réseau (`offline`) → phase `offline` : lecture du cache uniquement, TOUTE écriture
 *    refusée avant d'atteindre le dépôt (`CloudOfflineError`), synchronisation suspendue ;
 *  - retour du réseau (`online`, retour au premier plan, « Réessayer ») → reconnexion, dans cet
 *    ordre : 1. vérification de la session (`getUser`) ; 2. identité et validité ; 3. chargement
 *    complet ; 4. récupération incrémentale ; 5. résolution du lot à l'issue inconnue (R5 :
 *    appliqué ou abandonné, jamais renvoyé) ; puis seulement, écritures de nouveau acceptées.
 *    Aucune file d'écritures hors ligne : rien n'est rejoué.
 */
import type { DexieOptions } from 'dexie';
import { REPOSITORY_METHODS, type NexoraRepository } from '../contracts';
import { WITH_BASE_VERSIONS, type BaseVersion } from '../baseVersions';
import type { ID } from '@/domain/types';
import { CloudCacheDB, cloudCacheName } from './CloudCacheDB';
import { CloudRepository, RESOLVE_UNCONFIRMED } from './CloudRepository';
import { createCloudSnapshotReader, type SnapshotSource } from './CloudSnapshotReader';
import { CloudReadError, type CloudReadSource } from './CloudReader';
import { CloudSync, createOperationQueue, type OperationQueue } from './CloudSync';
import { CloudConflictError, CloudTransportError, type CloudTransport } from './transport';
import type { CloudLoadContext, CloudLoadOutcome } from './cloudLoadCycle';
import { CloudOfflineError, READ_METHODS } from './offlineWorkspace';

export { CloudOfflineError, READ_METHODS };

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

/** Phase de connectivité de l'espace (V4.4). */
export type ConnectivityPhase = 'online' | 'offline' | 'reconnecting';

/** Échec de la dernière reconnexion : service injoignable, ou chargement refusé/échoué. */
export type ReconnectFailure = 'unavailable' | 'failed';

export type ReconnectOutcome =
  | { readonly status: 'online'; readonly unconfirmed: 'none' | 'applied' | 'abandoned' }
  | { readonly status: 'failed'; readonly failure: ReconnectFailure }
  /** Session refusée par le service : déconnexion locale (l'espace va être fermé). */
  | { readonly status: 'sessionRefused' }
  | { readonly status: 'closed' };

export interface CloudConnectivity {
  readonly phase: ConnectivityPhase;
  readonly lastFailure: ReconnectFailure | null;
  /** Appelé à chaque changement de phase ou d'échec. */
  subscribe(listener: () => void): () => void;
  /** Reconnexion (une seule à la fois ; un appel pendant une reconnexion rend la même promesse). */
  reconnect(): Promise<ReconnectOutcome>;
}

export interface CloudWorkspace {
  readonly userId: ID;
  readonly repo: NexoraRepository;
  readonly reader: SnapshotSource;
  /** Synchronisation incrémentale (V4.2), `null` sans source de récupération. */
  readonly sync: CloudSync | null;
  /** Connectivité (V4.4), `null` sans `deps.reconnect`. */
  readonly connectivity?: CloudConnectivity | null;
  close(): void;
}

export interface CloudWorkspaceOpenOptions {
  /**
   * V4.4 : espace ouvert au retour du réseau après un démarrage hors ligne (session vérifiée,
   * chargement complet réussi) : récupération incrémentale immédiate (étape 4 de la reconnexion).
   */
  readonly pullNow?: boolean;
}

export interface CloudWorkspacePort {
  open(userId: ID, options?: CloudWorkspaceOpenOptions): CloudWorkspace;
}

/** Environnement de connectivité (navigateur ; tests : environnement simulé). */
export interface ConnectivityEnvironment {
  readonly target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  readonly document: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
  isOnline(): boolean;
}

function browserConnectivity(): ConnectivityEnvironment | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  return { target: window, document, isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false) };
}

/** Dépendances de la reconnexion (V4.4). */
export interface CloudReconnectDeps {
  /** Étapes 1-2 : `getUser` ; identité et validité de la session pour `userId`. */
  verifySession(userId: ID): Promise<'valid' | 'refused' | 'unavailable'>;
  /** Étape 3 : chargement complet (`CloudDataPort.load`, mêmes contrôles qu'au démarrage). */
  load(userId: ID, ctx: CloudLoadContext): Promise<CloudLoadOutcome>;
  /** Vérification et chargement complet réussis : enregistrement d'accès hors ligne (A1). */
  onVerified?(userId: ID): void;
  /** Environnement (défaut : navigateur). `null` : aucun événement écouté. */
  readonly environment?: ConnectivityEnvironment | null;
}

export interface CloudWorkspaceDeps {
  /**
   * Transport des écritures (`HttpTransport` en production, lié à la session du client), ou
   * fabrique appelée à l'ouverture d'un espace en ligne seulement (V4.4).
   */
  readonly transport: CloudTransport | (() => CloudTransport);
  /** Reconnexion et mode hors ligne en cours de session (V4.4) ; sans elle : comportement V4.3. */
  readonly reconnect?: CloudReconnectDeps;
  /** Source de récupération des changements (`HttpReadSource` en production) : sans elle, aucune synchronisation. */
  readonly source?: CloudReadSource;
  /** Fabrique IndexedDB (tests : fabrique distincte). */
  readonly indexedDB?: IDBFactory;
  readonly IDBKeyRange?: typeof IDBKeyRange;
}

/**
 * Garde de connectivité (V4.4), EXTÉRIEURE au dépôt : hors de la phase `online`, toute méthode qui
 * n'est pas une lecture du cache est refusée (`CloudOfflineError`) sans atteindre le dépôt — aucun
 * appel réseau, aucune écriture locale, aucune mise en file. Une écriture dont l'issue reste
 * inconnue alors que le navigateur se déclare hors ligne fait passer l'espace hors ligne.
 */
export function refuseWhenOffline(repo: NexoraRepository, phase: () => ConnectivityPhase, onUnknownOutcome: (e: unknown) => void = () => undefined): NexoraRepository {
  return new Proxy(repo, {
    get(target, prop) {
      if (prop === WITH_BASE_VERSIONS) return forwardBaseVersions(target, (r) => refuseWhenOffline(r, phase, onUnknownOutcome));
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function' || typeof prop !== 'string' || !REPOSITORY_METHOD_SET.has(prop) || READ_METHODS.has(prop)) return value;
      return (...args: unknown[]) => {
        if (phase() !== 'online') return Promise.reject(new CloudOfflineError());
        return (value as (...a: unknown[]) => Promise<unknown>).apply(target, args).catch((e: unknown) => {
          onUnknownOutcome(e);
          throw e;
        });
      };
    },
  });
}

type Resolvable = { [RESOLVE_UNCONFIRMED]: () => Promise<'none' | 'applied' | 'abandoned'> };

export function createCloudWorkspacePort(deps: CloudWorkspaceDeps): CloudWorkspacePort {
  const dexie: DexieOptions | undefined = deps.indexedDB ? { indexedDB: deps.indexedDB, IDBKeyRange: deps.IDBKeyRange ?? globalThis.IDBKeyRange } : undefined;
  return {
    open(userId, options = {}) {
      const cache = new CloudCacheDB(cloudCacheName(userId), { userId, dexie });
      const queue = createOperationQueue();
      const sync = deps.source ? new CloudSync({ userId, cache, source: deps.source, queue }) : null;
      const transport = typeof deps.transport === 'function' ? deps.transport() : deps.transport;
      const cloudRepo = new CloudRepository(userId, { cache, transport, queue });
      const reader = createCloudSnapshotReader(cache, userId);
      const reconnectDeps = deps.reconnect;
      const connectivity = reconnectDeps ? createConnectivity(userId, reconnectDeps, cloudRepo as unknown as Resolvable, queue, sync) : null;
      const inner = reloadOnConflict(cloudRepo, sync);
      const repo = guardUnsupported(connectivity ? refuseWhenOffline(inner, () => connectivity.phase, (e) => connectivity.onWriteError(e)) : inner);
      // Avec la connectivité, le retour du réseau passe par la reconnexion (session vérifiée d'abord).
      sync?.start(undefined, undefined, { online: !connectivity });
      connectivity?.start();
      if (options.pullNow) void sync?.request();
      return {
        userId,
        repo,
        reader,
        sync,
        connectivity,
        close: () => {
          connectivity?.stop();
          sync?.stop();
          cache.close();
        },
      };
    },
  };
}

/** Issue d'une écriture inconnue (réseau perdu) : `CloudTransportError` sans refus définitif. */
function isUnknownOutcome(e: unknown): boolean {
  if (!(e instanceof CloudTransportError)) return false;
  const cause = e.cause as { definitive?: unknown } | undefined;
  return cause?.definitive !== true;
}

function createConnectivity(userId: ID, deps: CloudReconnectDeps, repo: Resolvable, queue: OperationQueue, sync: CloudSync | null) {
  const env = deps.environment === undefined ? browserConnectivity() : deps.environment;
  const listeners = new Set<() => void>();
  let phase: ConnectivityPhase = 'online';
  let lastFailure: ReconnectFailure | null = null;
  let running: Promise<ReconnectOutcome> | null = null;
  let closed = false;
  let detach: (() => void) | null = null;

  const set = (p: ConnectivityPhase, failure: ReconnectFailure | null) => {
    if (closed || (p === phase && failure === lastFailure)) return;
    phase = p;
    lastFailure = failure;
    sync?.setPaused(p !== 'online');
    for (const l of [...listeners]) l();
  };
  const goOffline = () => {
    if (phase === 'online') set('offline', null);
  };

  async function run(): Promise<ReconnectOutcome> {
    set('reconnecting', lastFailure);
    const fail = (failure: ReconnectFailure): ReconnectOutcome => {
      set('offline', failure);
      return closed ? { status: 'closed' } : { status: 'failed', failure };
    };
    // 1-2. Session vérifiée AVANT tout le reste (aucun lot résolu, aucune écriture avant).
    let verdict: 'valid' | 'refused' | 'unavailable';
    try {
      verdict = await deps.verifySession(userId);
    } catch {
      verdict = 'unavailable';
    }
    if (closed) return { status: 'closed' };
    if (verdict === 'refused') {
      set('offline', null); // la déconnexion locale ferme l'espace
      return { status: 'sessionRefused' };
    }
    if (verdict === 'unavailable') return fail('unavailable');
    // 3. Chargement complet, dans la file des opérations (jamais au milieu d'une écriture).
    try {
      const outcome = await queue.run(() => deps.load(userId, { isCurrent: () => !closed }));
      if (closed) return { status: 'closed' };
      if (outcome.status !== 'loaded') return fail('failed');
    } catch (e) {
      if (closed) return { status: 'closed' };
      return fail(e instanceof CloudReadError && e.transient ? 'unavailable' : 'failed');
    }
    deps.onVerified?.(userId);
    // 4. Récupération incrémentale (demande explicite : la synchronisation reste suspendue).
    if (sync) {
      const pulled = await sync.request();
      if (closed) return { status: 'closed' };
      if (pulled.status === 'failed') return fail(pulled.error instanceof CloudReadError && pulled.error.transient ? 'unavailable' : 'failed');
      if (pulled.status === 'skipped') return fail('failed');
    }
    // 5. R5 : lot à l'issue inconnue résolu (appliqué ou abandonné), jamais renvoyé.
    let unconfirmed: 'none' | 'applied' | 'abandoned';
    try {
      unconfirmed = await repo[RESOLVE_UNCONFIRMED]();
    } catch {
      return fail(closed ? 'failed' : 'unavailable');
    }
    if (closed) return { status: 'closed' };
    set('online', null);
    return { status: 'online', unconfirmed };
  }

  const reconnect = (): Promise<ReconnectOutcome> => {
    if (closed) return Promise.resolve({ status: 'closed' });
    running ??= run().finally(() => {
      running = null;
    });
    return running;
  };

  return {
    get phase() {
      return phase;
    },
    get lastFailure() {
      return lastFailure;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    reconnect,
    onWriteError(e: unknown) {
      if (!isUnknownOutcome(e)) return;
      // Issue inconnue : consultation seule jusqu'à la reconnexion complète (session vérifiée,
      // chargement, récupération, PUIS résolution du lot), même si le navigateur se dit en ligne.
      goOffline();
      if (!env || env.isOnline()) void reconnect();
    },
    start() {
      if (!env || detach || closed) return;
      const onOffline = () => goOffline();
      const onOnline = () => {
        if (phase !== 'online') void reconnect();
      };
      const onVisibility = () => {
        if (env.document.visibilityState === 'visible' && phase === 'offline' && env.isOnline()) void reconnect();
      };
      env.target.addEventListener('offline', onOffline);
      env.target.addEventListener('online', onOnline);
      env.document.addEventListener('visibilitychange', onVisibility);
      detach = () => {
        env.target.removeEventListener('offline', onOffline);
        env.target.removeEventListener('online', onOnline);
        env.document.removeEventListener('visibilitychange', onVisibility);
      };
      if (!env.isOnline()) goOffline();
    },
    stop() {
      closed = true;
      detach?.();
      detach = null;
      listeners.clear();
    },
  };
}
