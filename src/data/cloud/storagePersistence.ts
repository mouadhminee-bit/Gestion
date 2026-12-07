/**
 * Persistance du stockage (Plan directeur V1, V4.4 ; décision V4.0 A1-d).
 *
 * Après le premier chargement complet réussi, l'application demande au navigateur de conserver
 * durablement son stockage (`navigator.storage.persist()`). Ce n'est jamais une garantie : le
 * navigateur ou l'utilisateur peut toujours effacer le cache, et l'accès hors ligne est alors
 * refusé proprement.
 *
 *  - `granted` : stockage déclaré persistant par le navigateur ;
 *  - `denied` : demande refusée — le cache reste utilisable tant qu'il existe, mais l'utilisateur
 *    est informé que sa conservation n'est pas garantie ;
 *  - `unsupported` : API absente (même information que `denied`).
 *
 * Une seule demande par page (le résultat est mémorisé) ; aucune erreur n'est propagée.
 */
export type StoragePersistence = 'granted' | 'denied' | 'unsupported';

export interface StorageManagerLike {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
}

let pending: Promise<StoragePersistence> | null = null;

async function ask(storage: StorageManagerLike | undefined): Promise<StoragePersistence> {
  if (!storage || typeof storage.persist !== 'function') return 'unsupported';
  try {
    if (typeof storage.persisted === 'function' && (await storage.persisted())) return 'granted';
    return (await storage.persist()) ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

/** Demande (une fois par page) la persistance du stockage ; résultat mémorisé. */
export function requestStoragePersistence(storage: StorageManagerLike | undefined = typeof navigator === 'undefined' ? undefined : navigator.storage): Promise<StoragePersistence> {
  pending ??= ask(storage);
  return pending;
}

/** Réservé aux tests : oublie le résultat mémorisé. */
export function resetStoragePersistenceForTests(): void {
  pending = null;
}
