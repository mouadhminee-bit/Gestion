/** V4.4 (A1-d) — demande de persistance du stockage et traitement du refus. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestStoragePersistence, resetStoragePersistenceForTests } from './storagePersistence';

afterEach(() => resetStoragePersistenceForTests());

describe('V4.4 A1-d — navigator.storage.persist()', () => {
  it('accordée → granted', async () => {
    const persist = vi.fn(async () => true);
    expect(await requestStoragePersistence({ persisted: async () => false, persist })).toBe('granted');
    expect(persist).toHaveBeenCalledTimes(1);
  });
  it('déjà persistant → granted, sans nouvelle demande', async () => {
    const persist = vi.fn(async () => true);
    expect(await requestStoragePersistence({ persisted: async () => true, persist })).toBe('granted');
    expect(persist).not.toHaveBeenCalled();
  });
  it('refusée → denied (le cache reste utilisable ; l’utilisateur est informé)', async () => {
    expect(await requestStoragePersistence({ persisted: async () => false, persist: async () => false })).toBe('denied');
  });
  it('erreur → denied ; API absente → unsupported', async () => {
    expect(await requestStoragePersistence({ persist: () => Promise.reject(new Error('x')) })).toBe('denied');
    resetStoragePersistenceForTests();
    expect(await requestStoragePersistence(undefined)).toBe('unsupported');
    resetStoragePersistenceForTests();
    expect(await requestStoragePersistence({})).toBe('unsupported');
  });
  it('une seule demande par page (résultat mémorisé)', async () => {
    const persist = vi.fn(async () => false);
    const storage = { persist };
    await requestStoragePersistence(storage);
    await requestStoragePersistence(storage);
    expect(persist).toHaveBeenCalledTimes(1);
  });
});
