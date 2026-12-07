/**
 * Navigateur SIMULÉ pour les tests du cycle de session Cloud (V3.4-c) — RÉSERVÉ AUX TESTS.
 *
 * Un « navigateur » = un stockage de session partagé (comme `localStorage`), une clé de
 * stockage unique (donc un `BroadcastChannel` du SDK propre à ce navigateur), une fabrique
 * IndexedDB propre (fake-indexeddb) et le serveur PostgREST / Auth simulé. Un « onglet » =
 * un VRAI client Supabase (supabase-js, auth-js) branché sur ce stockage et ce serveur.
 * Sous jsdom, le SDK crée son `BroadcastChannel` (implémentation réelle de Node) : une
 * déconnexion dans un onglet est diffusée aux autres, comme dans un navigateur. Cela ne
 * remplace pas une validation multi-onglets dans un vrai navigateur (V3.7).
 */
import { randomUUID } from 'node:crypto';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { HttpReadSource } from '@/data/cloud/HttpReadSource';
import { MemoryTransport, REGISTERED_AT } from '@/data/cloud/MemoryTransport';
import { createCloudDataPort, type CloudDataPort } from '@/data/cloud/cloudLoadCycle';
import { SIM_ANON_KEY, SIM_URL, postgrestSimulator, userToken } from './postgrestSimulator';

export function simBrowser(options: { maxRows?: number } = {}) {
  const sim = postgrestSimulator(new MemoryTransport(), options);
  const factory = new IDBFactory();
  const storageKey = `sb-test-${randomUUID()}`;
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  const clients: SupabaseClient[] = [];

  return {
    sim,
    factory,
    storageKey,
    /** Stockage partagé (équivalent de `localStorage`) : session du SDK, enregistrement hors ligne (V4.4). */
    storage,
    /** Session enregistrée dans le stockage partagé (comme après une connexion). */
    seedSession(uid: string, token = userToken(uid), options: { expired?: boolean } = {}) {
      const now = Math.floor(Date.now() / 1000);
      // V4.4 : session au jeton d'accès EXPIRÉ (renouvelable auprès du simulateur), comme après
      // plus d'une heure sans utilisation.
      const refreshToken = options.expired ? `rafraichissement-${randomUUID()}` : 'rafraichissement-fictif';
      if (options.expired) sim.refreshTokens.set(refreshToken, uid);
      store.set(
        storageKey,
        JSON.stringify({
          access_token: options.expired ? userToken(uid, { expired: true }) : token,
          refresh_token: refreshToken,
          expires_in: 3600,
          expires_at: options.expired ? now - 7200 : now + 3600,
          token_type: 'bearer',
          user: { id: uid, aud: 'authenticated', role: 'authenticated', email: `${uid.slice(0, 8)}@exemple.invalid`, app_metadata: {}, user_metadata: {}, created_at: REGISTERED_AT },
        }),
      );
    },
    /** Session retirée du stockage partagé sans passer par un client (onglet fermé entre-temps…). */
    dropSession() {
      store.delete(storageKey);
    },
    /** Utilisateur de la session stockée (ou `null`). */
    storedUserId(): string | null {
      const raw = store.get(storageKey);
      return raw ? (JSON.parse(raw) as { user: { id: string } }).user.id : null;
    },
    /** Nouvel onglet : vrai client Supabase sur le stockage partagé. */
    tab(options: { autoRefreshToken?: boolean } = {}) {
      const client = createClient(SIM_URL, SIM_ANON_KEY, {
        // V4.4 : `autoRefreshToken` comme en production (renouvellement à l'initialisation) si demandé.
        auth: { storage, storageKey, persistSession: true, autoRefreshToken: options.autoRefreshToken ?? false, detectSessionInUrl: false },
        global: { fetch: sim.fetch },
      });
      clients.push(client);
      const cloud: CloudDataPort = createCloudDataPort({ source: new HttpReadSource(client), indexedDB: factory, IDBKeyRange });
      return { client, cloud };
    },
    /** Noms des bases IndexedDB de ce navigateur. */
    async databases(): Promise<string[]> {
      return (await factory.databases()).map((d) => d.name ?? '').sort();
    },
    /** Libère les clients (abonnements, `BroadcastChannel`). */
    async close() {
      for (const c of clients) await (c.auth as unknown as { dispose?: () => Promise<void> }).dispose?.();
    },
  };
}

export type SimBrowser = ReturnType<typeof simBrowser>;
