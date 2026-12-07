/**
 * V4.4 — décision d'accès hors ligne (décisions V4.0 A1, A1-a, A1-b) : session du SDK (format de la
 * version figée 2.119.0), enregistrement de vérification, fenêtre de 7 jours, horloge, cache.
 *
 * Le format de session est éprouvé avec le VRAI SDK (supabase-js / auth-js 2.119.0) : c'est lui qui
 * écrit la session lue ici (A1-b, tests dédiés). Caches : moteur IndexedDB fake-indexeddb, chargés
 * par le cycle de chargement réel (`createCloudDataPort`). Aucune requête réelle.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { CloudCacheDB, LOAD_STATE_ID, SYNC_STATE_TABLE, cloudCacheName } from './CloudCacheDB';
import { createCloudDataPort } from './cloudLoadCycle';
import { MemoryTransport } from './MemoryTransport';
import {
  CLOCK_ROLLBACK_TOLERANCE_MS,
  OFFLINE_RECORD_KEY,
  OFFLINE_WINDOW_MS,
  checkOfflineCache,
  checkOfflineDates,
  createOfflineAccessPort,
  isOfflineRefusalWorthReporting,
  readOfflineRecord,
  readSdkSession,
  sdkStorageKey,
  type KeyValueStorage,
} from './offlineAccess';
import { seed } from '@/test/cloudData';
import { SIM_ANON_KEY, SIM_URL, postgrestSimulator, userToken } from '@/test/postgrestSimulator';

const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

function memoryStorage(): KeyValueStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

const KEY = 'sb-projet-auth-token';
const sdkSession = (uid: string, over: Record<string, unknown> = {}) =>
  JSON.stringify({ access_token: 'a.b.c', refresh_token: 'r', expires_in: 3600, expires_at: 1_900_000_000, token_type: 'bearer', user: { id: uid, email: 'x@exemple.invalid' }, ...over });

/** Cache de `uid` chargé par le cycle RÉEL (curseur et marqueur compris). */
async function loadedCache(uid: string, factory = new IDBFactory()) {
  const server = new MemoryTransport();
  await seed(server, uid);
  const port = createCloudDataPort({ source: server.readSource(uid), indexedDB: factory, IDBKeyRange });
  const outcome = await port.load(uid, { isCurrent: () => true });
  expect(outcome.status).toBe('loaded');
  return { factory, server };
}

describe('V4.4 A1-b — format de session du SDK figé (2.119.0), tests dédiés', () => {
  it('versions installées et déclarées : supabase-js et auth-js exactement 2.119.0', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> };
    expect(pkg.dependencies['@supabase/supabase-js']).toBe('2.119.0');
    for (const name of ['@supabase/supabase-js', '@supabase/auth-js']) {
      expect((JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')) as { version: string }).version, name).toBe('2.119.0');
    }
  });

  it('clé de stockage : celle calculée est celle du client réel (défauts de l’application)', () => {
    for (const url of ['https://abcdefghijklmnop.supabase.co', 'http://127.0.0.1:54321', 'https://projet.exemple.invalid']) {
      const client = createClient(url, SIM_ANON_KEY, { auth: { flowType: 'pkce', persistSession: false, autoRefreshToken: false } });
      expect((client.auth as unknown as { storageKey: string }).storageKey, url).toBe(sdkStorageKey(url));
    }
  });

  it('session écrite par le VRAI SDK (setSession) → présente, bon utilisateur ; déconnexion locale → absente', async () => {
    const uid = randomUUID();
    const sim = postgrestSimulator(new MemoryTransport());
    const storage = memoryStorage();
    const client = createClient(SIM_URL, SIM_ANON_KEY, { auth: { storage, storageKey: KEY, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch: sim.fetch } });
    const { error } = await client.auth.setSession({ access_token: userToken(uid), refresh_token: 'rafraichissement-fictif' });
    expect(error).toBeNull();
    const read = readSdkSession(storage, KEY);
    expect(read).toMatchObject({ status: 'present', userId: uid });
    await client.auth.signOut({ scope: 'local' });
    expect(readSdkSession(storage, KEY)).toEqual({ status: 'absent' });
    await (client.auth as unknown as { dispose?: () => Promise<void> }).dispose?.();
  });

  it('session restée dans le stockage après un échec RÉSEAU de déconnexion ? non : le SDK la supprime avant la révocation (C0)', async () => {
    const uid = randomUUID();
    const sim = postgrestSimulator(new MemoryTransport());
    const storage = memoryStorage();
    const client = createClient(SIM_URL, SIM_ANON_KEY, { auth: { storage, storageKey: KEY, persistSession: true, autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch: sim.fetch } });
    await client.auth.setSession({ access_token: userToken(uid), refresh_token: 'rafraichissement-fictif' });
    sim.down = true;
    const { error } = await client.auth.signOut({ scope: 'local' });
    expect(error?.name).toBe('AuthRetryableFetchError'); // révocation impossible hors ligne
    expect(readSdkSession(storage, KEY)).toEqual({ status: 'absent' }); // session locale supprimée
    expect(sim.requests.filter((r) => r.path === '/auth/v1/logout')).toHaveLength(1); // une tentative, immédiate
    await (client.auth as unknown as { dispose?: () => Promise<void> }).dispose?.();
  });

  it.each([
    ['JSON illisible', '{'],
    ['tableau', '[]'],
    ['chaîne', '"x"'],
    ['jeton d’accès absent', sdkSession(randomUUID(), { access_token: undefined })],
    ['jeton d’accès vide', sdkSession(randomUUID(), { access_token: '' })],
    ['jeton de rafraîchissement absent', sdkSession(randomUUID(), { refresh_token: undefined })],
    ['expires_at absent', sdkSession(randomUUID(), { expires_at: undefined })],
    ['expires_at non numérique', sdkSession(randomUUID(), { expires_at: '1900000000' })],
    ['utilisateur stocké à part (userStorage)', sdkSession(randomUUID(), { user: undefined })],
    ['identifiant non UUID', sdkSession('pas-un-uuid')],
    ['identifiant non chaîne', sdkSession(randomUUID(), { user: { id: 42 } })],
  ])('format inconnu ou incompatible (%s) → invalide (refus)', (_label, raw) => {
    const s = memoryStorage();
    s.setItem(KEY, raw);
    expect(readSdkSession(s, KEY)).toEqual({ status: 'invalid' });
  });

  it('stockage inaccessible → invalide (refus), jamais « présent »', () => {
    const s: KeyValueStorage = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => undefined, removeItem: () => undefined };
    expect(readSdkSession(s, KEY)).toEqual({ status: 'invalid' });
  });
});

describe('V4.4 A1-a — dates : fenêtre de 7 jours, dates invalides ou futures, recul d’horloge', () => {
  const rec = (verifiedAt: number, maxSeenAt = verifiedAt) => ({ verifiedAt, maxSeenAt });
  it.each([
    ['vérifié à l’instant', rec(T0), T0, null],
    ['6 j 23 h', rec(T0 - 7 * DAY + MIN), T0, null],
    ['exactement 7 jours', rec(T0 - 7 * DAY), T0, null],
    ['7 jours + 1 ms', rec(T0 - 7 * DAY - 1), T0, 'expired'],
    ['30 jours', rec(T0 - 30 * DAY), T0, 'expired'],
    ['date de vérification dans le futur', rec(T0 + 1), T0, 'future_date'],
    ['recul de 5 min exactement (toléré)', rec(T0 - DAY, T0 + 5 * MIN), T0, null],
    ['recul de 5 min + 1 ms', rec(T0 - DAY, T0 + 5 * MIN + 1), T0, 'clock_rollback'],
    ['recul d’une heure', rec(T0 - DAY, T0 + 60 * MIN), T0, 'clock_rollback'],
    ['incohérent : maxSeenAt < verifiedAt', rec(T0 - DAY, T0 - 2 * DAY), T0, 'record_invalid'],
    ['verifiedAt NaN', rec(Number.NaN), T0, 'record_invalid'],
    ['verifiedAt négatif', rec(-1), T0, 'record_invalid'],
    ['horloge courante invalide', rec(T0 - DAY), Number.NaN, 'record_invalid'],
  ])('%s', (_label, record, now, expected) => {
    expect(checkOfflineDates(record, now)).toBe(expected);
  });
  it('constantes : 7 jours, 5 minutes', () => {
    expect(OFFLINE_WINDOW_MS).toBe(7 * DAY);
    expect(CLOCK_ROLLBACK_TOLERANCE_MS).toBe(5 * MIN);
  });
});

describe('V4.4 — enregistrement d’accès hors ligne', () => {
  it.each([
    ['JSON illisible', '{'],
    ['version inconnue', JSON.stringify({ v: 2, userId: randomUUID(), verifiedAt: T0, maxSeenAt: T0 })],
    ['identifiant invalide', JSON.stringify({ v: 1, userId: 'x', verifiedAt: T0, maxSeenAt: T0 })],
    ['date non entière', JSON.stringify({ v: 1, userId: randomUUID(), verifiedAt: 1.5, maxSeenAt: T0 })],
    ['champ manquant', JSON.stringify({ v: 1, userId: randomUUID(), verifiedAt: T0 })],
  ])('enregistrement illisible (%s) → invalide', (_l, raw) => {
    const s = memoryStorage();
    s.setItem(OFFLINE_RECORD_KEY, raw);
    expect(readOfflineRecord(s)).toBe('invalid');
  });
  it('aucun jeton, aucune donnée métier : uniquement version, utilisateur et deux dates', () => {
    const s = memoryStorage();
    const uid = randomUUID();
    createOfflineAccessPort({ storage: s, sdkStorageKey: KEY, now: () => T0 }).recordVerification(uid);
    expect(JSON.parse(s.getItem(OFFLINE_RECORD_KEY)!)).toEqual({ v: 1, userId: uid, verifiedAt: T0, maxSeenAt: T0 });
  });
  it('clear() supprime l’enregistrement ; identifiant invalide jamais enregistré', () => {
    const s = memoryStorage();
    const port = createOfflineAccessPort({ storage: s, sdkStorageKey: KEY, now: () => T0 });
    port.recordVerification('pas-un-uuid');
    expect(s.getItem(OFFLINE_RECORD_KEY)).toBeNull();
    port.recordVerification(randomUUID());
    port.clear();
    expect(s.getItem(OFFLINE_RECORD_KEY)).toBeNull();
  });
});

describe('V4.4 — contrôle du cache (moteur IndexedDB, base jamais créée)', () => {
  it('cache chargé par le cycle réel → ok (marqueur écrit dans la transaction du chargement)', async () => {
    const uid = randomUUID();
    const { factory } = await loadedCache(uid);
    expect(await checkOfflineCache(uid, factory)).toBe('ok');
    const db = new CloudCacheDB(cloudCacheName(uid), { userId: uid, dexie: { indexedDB: factory, IDBKeyRange } });
    expect(await db.table(SYNC_STATE_TABLE).get(LOAD_STATE_ID)).toMatchObject({ userId: uid, completedAt: expect.any(Number) });
    db.close();
  });

  it('cache absent → cache_missing, et la base n’est PAS créée par le contrôle', async () => {
    const uid = randomUUID();
    const factory = new IDBFactory();
    expect(await checkOfflineCache(uid, factory)).toBe('cache_missing');
    expect((await factory.databases()).map((d) => d.name)).not.toContain(cloudCacheName(uid));
  });

  it('base présente mais chargement jamais validé (marqueur absent) → cache_incomplete', async () => {
    const uid = randomUUID();
    const factory = new IDBFactory();
    const db = new CloudCacheDB(cloudCacheName(uid), { userId: uid, dexie: { indexedDB: factory, IDBKeyRange } });
    await db.open();
    db.close();
    expect(await checkOfflineCache(uid, factory)).toBe('cache_incomplete');
  });

  it('marqueur d’un autre utilisateur, date invalide ou curseur illisible → cache_incomplete', async () => {
    const uid = randomUUID();
    const { factory } = await loadedCache(uid);
    const db = new CloudCacheDB(cloudCacheName(uid), { userId: uid, dexie: { indexedDB: factory, IDBKeyRange } });
    const marker = await db.table(SYNC_STATE_TABLE).get(LOAD_STATE_ID);
    for (const bad of [{ userId: randomUUID() }, { completedAt: -1 }, { completedAt: 'hier' }, { cursor: 'abc' }]) {
      await db.table(SYNC_STATE_TABLE).put({ ...marker, ...bad });
      expect(await checkOfflineCache(uid, factory), JSON.stringify(bad)).toBe('cache_incomplete');
    }
    await db.table(SYNC_STATE_TABLE).put(marker);
    expect(await checkOfflineCache(uid, factory)).toBe('ok');
    db.close();
  });

  it('base d’un autre schéma (table manquante) → cache_incomplete ; fabrique défaillante → cache_error', async () => {
    const uid = randomUUID();
    const factory = new IDBFactory();
    await new Promise<void>((resolve, reject) => {
      const req = factory.open(cloudCacheName(uid), 1);
      req.onupgradeneeded = () => req.result.createObjectStore('accounts');
      req.onsuccess = () => (req.result.close(), resolve());
      req.onerror = () => reject(req.error);
    });
    expect(await checkOfflineCache(uid, factory)).toBe('cache_incomplete');
    const broken = { open: () => { throw new Error('indisponible'); }, databases: () => Promise.reject(new Error('indisponible')) } as unknown as IDBFactory;
    expect(await checkOfflineCache(uid, broken)).toBe('cache_error');
  });
});

describe('V4.4 — décision complète (evaluate)', () => {
  async function setup(opts: { verifiedAt?: number; now?: number; uid?: string } = {}) {
    const uid = opts.uid ?? randomUUID();
    const { factory } = await loadedCache(uid);
    const storage = memoryStorage();
    let now = opts.now ?? T0;
    storage.setItem(KEY, sdkSession(uid));
    createOfflineAccessPort({ storage, sdkStorageKey: KEY, now: () => opts.verifiedAt ?? T0 - DAY }).recordVerification(uid);
    const port = createOfflineAccessPort({ storage, sdkStorageKey: KEY, indexedDB: factory, now: () => now });
    return { uid, storage, factory, port, setNow: (t: number) => (now = t) };
  }

  it('session, enregistrement, dates et cache valides → accordé (utilisateur, date de vérification)', async () => {
    const { uid, port } = await setup();
    expect(await port.evaluate()).toEqual({ status: 'granted', userId: uid, email: 'x@exemple.invalid', verifiedAt: T0 - DAY });
    expect(await port.evaluate(uid)).toMatchObject({ status: 'granted' });
  });

  it('accordé → date la plus avancée mémorisée : un recul ultérieur de plus de 5 min est refusé', async () => {
    const { storage, port, setNow } = await setup();
    setNow(T0 + 2 * 60 * MIN);
    expect((await port.evaluate()).status).toBe('granted');
    expect(JSON.parse(storage.getItem(OFFLINE_RECORD_KEY)!).maxSeenAt).toBe(T0 + 2 * 60 * MIN);
    setNow(T0);
    expect(await port.evaluate()).toMatchObject({ status: 'refused', reason: 'clock_rollback' });
  });

  it('refus : utilisateur attendu différent, session d’un autre utilisateur, aucune session, aucun enregistrement', async () => {
    const a = await setup();
    expect(await a.port.evaluate(randomUUID())).toMatchObject({ status: 'refused', reason: 'uid_mismatch' });
    a.storage.setItem(KEY, sdkSession(randomUUID()));
    expect(await a.port.evaluate()).toMatchObject({ status: 'refused', reason: 'uid_mismatch' });
    a.storage.removeItem(KEY);
    expect(await a.port.evaluate()).toEqual({ status: 'refused', reason: 'no_sdk_session', sdkSession: false });
    const b = await setup();
    b.storage.removeItem(OFFLINE_RECORD_KEY);
    expect(await b.port.evaluate()).toMatchObject({ status: 'refused', reason: 'no_record' });
  });

  it('refus : fenêtre dépassée, date future', async () => {
    expect(await (await setup({ verifiedAt: T0 - 8 * DAY })).port.evaluate()).toMatchObject({ status: 'refused', reason: 'expired' });
    expect(await (await setup({ verifiedAt: T0 + DAY })).port.evaluate()).toMatchObject({ status: 'refused', reason: 'future_date' });
  });

  it('refus : format du SDK inconnu, cache supprimé, cache d’un autre utilisateur', async () => {
    const a = await setup();
    a.storage.setItem(KEY, sdkSession(a.uid, { refresh_token: undefined }));
    expect(await a.port.evaluate()).toMatchObject({ status: 'refused', reason: 'sdk_format' });
    const b = await setup();
    await new Promise((r) => { b.factory.deleteDatabase(cloudCacheName(b.uid)).onsuccess = r; });
    expect(await b.port.evaluate()).toMatchObject({ status: 'refused', reason: 'cache_missing' });
  });

  it('motifs signalés : tous sauf « aucune session » et « aucun enregistrement »', () => {
    expect(isOfflineRefusalWorthReporting('no_sdk_session')).toBe(false);
    expect(isOfflineRefusalWorthReporting('no_record')).toBe(false);
    for (const r of ['expired', 'clock_rollback', 'future_date', 'cache_missing', 'uid_mismatch', 'sdk_format'] as const) expect(isOfflineRefusalWorthReporting(r)).toBe(true);
  });
});
