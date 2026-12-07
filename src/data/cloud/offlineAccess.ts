/**
 * Accès hors ligne (Plan directeur V1, V4.4 ; décisions V4.0 A1, A1-a, A1-b).
 *
 * Décide si l'application peut ouvrir, SANS RÉSEAU, un espace en LECTURE SEULE sur le cache de
 * l'utilisateur de la session précédente. Aucune requête réseau, aucune écriture métier, aucun
 * jeton copié : seuls sont lus le stockage de session du SDK (présence et identifiant), un
 * enregistrement propre à NEXORA et la marque de chargement complet du cache.
 *
 * Toutes les conditions suivantes sont exigées (sinon : refus, motif précis) :
 *  1. une session est toujours présente dans le stockage du SDK (aucun refus du serveur ne l'a
 *     supprimée), dans le format connu de la version figée du SDK (A1-b) ;
 *  2. l'enregistrement d'accès hors ligne existe, est lisible et cohérent ;
 *  3. il porte le MÊME identifiant que cette session (et que la session attendue, s'il y en a une) ;
 *  4. dates : la dernière vérification par le serveur date de moins de 7 jours (A1-a), n'est pas
 *     dans le futur ; l'horloge n'a pas reculé de plus de 5 minutes par rapport à la date la plus
 *     avancée déjà vue par l'application ;
 *  5. le cache `nexora-cache-<uid>` existe, contient toutes ses tables et la marque de chargement
 *     complet de CET utilisateur. Le cache est examiné sans jamais être créé.
 *
 * L'enregistrement n'est écrit qu'après une vérification réussie par le serveur (`getUser`) ET un
 * chargement complet réussi ; il est supprimé à toute fin de session.
 *
 * Limite assumée (V4.0, A1-a) : l'horloge et l'enregistrement sont modifiables par quelqu'un qui
 * contrôle l'appareil. La fenêtre de 7 jours est une règle d'usage, pas une barrière de sécurité :
 * elle n'ouvre l'accès qu'à des données DÉJÀ présentes en clair sur l'appareil.
 */
import type { ID } from '@/domain/types';
import { ALL_TABLES } from '../tables';
import { LOAD_STATE_ID, SERVER_VERSIONS_TABLE, SYNC_STATE_TABLE, XID8_TEXT, cloudCacheName } from './CloudCacheDB';

/** Fenêtre maximale hors ligne depuis la dernière vérification réussie (A1-a). */
export const OFFLINE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
/** Recul d'horloge toléré par rapport à la date la plus avancée déjà vue (A1-a). */
export const CLOCK_ROLLBACK_TOLERANCE_MS = 5 * 60 * 1000;
/** Clé de l'enregistrement d'accès hors ligne (stockage local du navigateur ; aucun jeton). */
export const OFFLINE_RECORD_KEY = 'nexora.cloud.offlineAccess';
/** Version du format de l'enregistrement. */
export const OFFLINE_RECORD_VERSION = 1;

/** Identifiant utilisateur Supabase (UUID) : seul format accepté. */
const UID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Enregistrement d'accès hors ligne : aucun jeton, aucune donnée métier. */
export interface OfflineAccessRecord {
  readonly v: typeof OFFLINE_RECORD_VERSION;
  readonly userId: ID;
  /** Dernière vérification réussie par le serveur suivie d'un chargement complet (ms, horloge locale). */
  readonly verifiedAt: number;
  /** Date la plus avancée vue par l'application (ms) : détection d'un recul de l'horloge. */
  readonly maxSeenAt: number;
}

export type OfflineRefusal =
  | 'no_sdk_session'
  | 'sdk_format'
  | 'no_record'
  | 'record_invalid'
  | 'uid_mismatch'
  | 'expired'
  | 'future_date'
  | 'clock_rollback'
  | 'cache_missing'
  | 'cache_incomplete'
  | 'cache_error';

export type OfflineDecision =
  | { readonly status: 'granted'; readonly userId: ID; readonly email: string; readonly verifiedAt: number }
  | { readonly status: 'refused'; readonly reason: OfflineRefusal; readonly sdkSession: boolean };

/** Stockage clé-valeur synchrone (`localStorage` en production). */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

// ---------------------------------------------------------------------------------------------
// A1-b : stockage interne du SDK (supabase-js / auth-js 2.119.0, version figée)
// ---------------------------------------------------------------------------------------------

/**
 * Clé de stockage de session du SDK pour une URL de projet : `sb-<premier libellé de l'hôte>-auth-token`
 * (supabase-js 2.119.0, `dist/index.cjs` : `defaultStorageKey`). Un test vérifie l'égalité avec la
 * clé réellement utilisée par le SDK figé.
 */
export function sdkStorageKey(supabaseUrl: string): string {
  return `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`;
}

export type SdkSessionRead = { readonly status: 'present'; readonly userId: ID; readonly email: string } | { readonly status: 'absent' } | { readonly status: 'invalid' };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Lit la session conservée par le SDK, dans le format de la version figée (A1-b) : objet JSON avec
 * `access_token` et `refresh_token` (chaînes non vides), `expires_at` (nombre fini) et
 * `user.id` (UUID). Seuls la PRÉSENCE, l'IDENTIFIANT et l'adresse (affichée à l'utilisateur
 * lui-même, `''` si absente) sont exploités ; aucun jeton n'est conservé ni copié. Tout autre format (stockage de l'utilisateur séparé, champ manquant, JSON
 * illisible…) est `invalid` : l'accès hors ligne est alors refusé, jamais accordé.
 */
export function readSdkSession(storage: KeyValueStorage, key: string): SdkSessionRead {
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return { status: 'invalid' };
  }
  if (raw === null) return { status: 'absent' };
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { status: 'invalid' };
  }
  if (!isObject(v)) return { status: 'invalid' };
  const nonEmpty = (x: unknown) => typeof x === 'string' && x.length > 0;
  if (!nonEmpty(v.access_token) || !nonEmpty(v.refresh_token)) return { status: 'invalid' };
  if (typeof v.expires_at !== 'number' || !Number.isFinite(v.expires_at)) return { status: 'invalid' };
  if (!isObject(v.user) || typeof v.user.id !== 'string' || !UID.test(v.user.id)) return { status: 'invalid' };
  return { status: 'present', userId: v.user.id, email: typeof v.user.email === 'string' ? v.user.email : '' };
}

// ---------------------------------------------------------------------------------------------
// Enregistrement d'accès hors ligne
// ---------------------------------------------------------------------------------------------

const isTime = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0;

/** Enregistrement lu et contrôlé (forme seulement) ; `null` absent ; `'invalid'` illisible. */
export function readOfflineRecord(storage: KeyValueStorage): OfflineAccessRecord | null | 'invalid' {
  let raw: string | null;
  try {
    raw = storage.getItem(OFFLINE_RECORD_KEY);
  } catch {
    return 'invalid';
  }
  if (raw === null) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return 'invalid';
  }
  if (!isObject(v) || v.v !== OFFLINE_RECORD_VERSION || typeof v.userId !== 'string' || !UID.test(v.userId) || !isTime(v.verifiedAt) || !isTime(v.maxSeenAt)) return 'invalid';
  return { v: OFFLINE_RECORD_VERSION, userId: v.userId, verifiedAt: v.verifiedAt, maxSeenAt: v.maxSeenAt };
}

function writeRecord(storage: KeyValueStorage, record: OfflineAccessRecord): void {
  storage.setItem(OFFLINE_RECORD_KEY, JSON.stringify(record));
}

/**
 * Dates de l'enregistrement face à l'horloge actuelle (A1-a). `null` : accès possible.
 * Ordre : forme, cohérence, futur, recul d'horloge, fenêtre.
 */
export function checkOfflineDates(record: Pick<OfflineAccessRecord, 'verifiedAt' | 'maxSeenAt'>, now: number): OfflineRefusal | null {
  if (!isTime(now)) return 'record_invalid';
  if (!isTime(record.verifiedAt) || !isTime(record.maxSeenAt) || record.maxSeenAt < record.verifiedAt) return 'record_invalid';
  if (record.verifiedAt > now) return 'future_date';
  if (record.maxSeenAt - now > CLOCK_ROLLBACK_TOLERANCE_MS) return 'clock_rollback';
  if (now - record.verifiedAt > OFFLINE_WINDOW_MS) return 'expired';
  return null;
}

// ---------------------------------------------------------------------------------------------
// Cache : examiné sans jamais être créé
// ---------------------------------------------------------------------------------------------

/** Tables attendues dans le cache : tables métier (schéma v1), versions serveur, état de synchronisation. */
const EXPECTED_STORES: readonly string[] = [...ALL_TABLES, SERVER_VERSIONS_TABLE, SYNC_STATE_TABLE];

/**
 * Le cache de `userId` est-il complet ? Ouverture IndexedDB SANS version : si la base n'existe pas,
 * la création est annulée (`onupgradeneeded` → abandon), aucune base vide n'est laissée. Exige
 * toutes les tables et la marque de chargement complet de CET utilisateur.
 */
export async function checkOfflineCache(userId: ID, factory: IDBFactory = globalThis.indexedDB): Promise<'ok' | 'cache_missing' | 'cache_incomplete' | 'cache_error'> {
  let name: string;
  try {
    name = cloudCacheName(userId);
  } catch {
    return 'cache_error';
  }
  if (!factory) return 'cache_error';
  const lister = factory as IDBFactory & { databases?: () => Promise<{ name?: string }[]> };
  if (typeof lister.databases === 'function') {
    try {
      const names = (await lister.databases()).map((d) => d.name);
      if (!names.includes(name)) return 'cache_missing';
    } catch {
      /* liste indisponible : l'ouverture ci-dessous tranche */
    }
  }
  const db = await new Promise<IDBDatabase | 'missing' | 'error'>((resolve) => {
    let created = false;
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(name);
    } catch {
      resolve('error');
      return;
    }
    request.onupgradeneeded = () => {
      // La base n'existait pas : sa création est annulée.
      created = true;
      request.transaction?.abort();
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(created ? 'missing' : 'error');
    request.onblocked = () => resolve('error');
  });
  if (db === 'missing') return 'cache_missing';
  if (db === 'error') return 'cache_error';
  try {
    const stores = new Set(Array.from(db.objectStoreNames));
    if (!EXPECTED_STORES.every((s) => stores.has(s))) return 'cache_incomplete';
    const marker = await new Promise<unknown>((resolve, reject) => {
      const req = db.transaction(SYNC_STATE_TABLE, 'readonly').objectStore(SYNC_STATE_TABLE).get(LOAD_STATE_ID);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (!isObject(marker) || marker.id !== LOAD_STATE_ID || marker.userId !== userId || !isTime(marker.completedAt)) return 'cache_incomplete';
    if (marker.cursor !== null && (typeof marker.cursor !== 'string' || !XID8_TEXT.test(marker.cursor))) return 'cache_incomplete';
    return 'ok';
  } catch {
    return 'cache_error';
  } finally {
    db.close();
  }
}

// ---------------------------------------------------------------------------------------------
// Port utilisé par la barrière de session
// ---------------------------------------------------------------------------------------------

export interface OfflineAccessPort {
  /**
   * Décision d'accès hors ligne. `expectedUserId` : utilisateur de la session en mémoire, s'il y
   * en a une (il doit être le même). Accordé → la date la plus avancée vue est mise à jour.
   */
  evaluate(expectedUserId?: ID): Promise<OfflineDecision>;
  /** Vérification réussie (`getUser`) ET chargement complet réussi pour `userId` : enregistrement (ré)écrit. */
  recordVerification(userId: ID): void;
  /** Fin de session (déconnexion, session refusée, changement de compte) : enregistrement supprimé. */
  clear(): void;
  /** Une session est-elle encore présente dans le stockage du SDK ? (contrôle après déconnexion) */
  sdkSessionPresent(): boolean;
}

export interface OfflineAccessDeps {
  /** Stockage de session du SDK et de l'enregistrement (`localStorage`). */
  readonly storage: KeyValueStorage;
  /** Clé de session du SDK (`sdkStorageKey(url)` en production). */
  readonly sdkStorageKey: string;
  readonly indexedDB?: IDBFactory;
  readonly now?: () => number;
}

export function createOfflineAccessPort(deps: OfflineAccessDeps): OfflineAccessPort {
  const now = deps.now ?? (() => Date.now());
  const refuse = (reason: OfflineRefusal, sdkSession: boolean): OfflineDecision => ({ status: 'refused', reason, sdkSession });
  return {
    async evaluate(expectedUserId) {
      const sdk = readSdkSession(deps.storage, deps.sdkStorageKey);
      if (sdk.status === 'absent') return refuse('no_sdk_session', false);
      if (sdk.status === 'invalid') return refuse('sdk_format', true);
      const record = readOfflineRecord(deps.storage);
      if (record === null) return refuse('no_record', true);
      if (record === 'invalid') return refuse('record_invalid', true);
      if (record.userId !== sdk.userId || (expectedUserId !== undefined && expectedUserId !== sdk.userId)) return refuse('uid_mismatch', true);
      const t = now();
      const dates = checkOfflineDates(record, t);
      if (dates) return refuse(dates, true);
      const cache = await checkOfflineCache(record.userId, deps.indexedDB);
      if (cache !== 'ok') return refuse(cache, true);
      // Rien n'a changé pendant l'examen du cache ?
      const again = readSdkSession(deps.storage, deps.sdkStorageKey);
      const recordAgain = readOfflineRecord(deps.storage);
      if (again.status !== 'present' || again.userId !== record.userId) return refuse(again.status === 'absent' ? 'no_sdk_session' : 'uid_mismatch', again.status !== 'absent');
      if (recordAgain === null || recordAgain === 'invalid' || recordAgain.userId !== record.userId) return refuse('no_record', true);
      try {
        if (t > recordAgain.maxSeenAt) writeRecord(deps.storage, { ...recordAgain, maxSeenAt: t });
      } catch {
        /* stockage plein ou refusé : la décision reste valable */
      }
      return { status: 'granted', userId: record.userId, email: again.email, verifiedAt: record.verifiedAt };
    },
    recordVerification(userId) {
      if (!UID.test(userId)) return;
      const t = now();
      if (!isTime(t)) return;
      try {
        writeRecord(deps.storage, { v: OFFLINE_RECORD_VERSION, userId, verifiedAt: t, maxSeenAt: t });
      } catch {
        /* stockage indisponible : pas d'accès hors ligne, sans autre effet */
      }
    },
    clear() {
      try {
        deps.storage.removeItem(OFFLINE_RECORD_KEY);
      } catch {
        /* rien à supprimer */
      }
    },
    sdkSessionPresent() {
      return readSdkSession(deps.storage, deps.sdkStorageKey).status !== 'absent';
    },
  };
}

/** Motifs de refus pour lesquels un message « consultation hors ligne impossible » est pertinent. */
export function isOfflineRefusalWorthReporting(reason: OfflineRefusal): boolean {
  return reason !== 'no_record' && reason !== 'no_sdk_session';
}
