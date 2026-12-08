/**
 * Vérification du mot de passe ACTUEL (Plan directeur V1, V4.5 — section « Compte »).
 *
 * Le service ne contrôle pas l'ancien mot de passe lors d'un changement (`current_password` est
 * ignoré tant que l'option correspondante n'est pas activée côté Auth — constaté sur GoTrue
 * v2.197.0, pile locale). NEXORA le vérifie donc lui-même, SANS toucher à la session de
 * l'application :
 *  - connexion sur un client Supabase JETABLE : stockage en mémoire (jamais le stockage du
 *    navigateur, jamais la clé de session de l'application), ni renouvellement automatique, ni
 *    lecture de l'adresse, ni diffusion entre onglets ;
 *  - la session ainsi ouverte est aussitôt révoquée (`scope: 'local'` : cette seule session) ;
 *  - aucun jeton ni mot de passe conservé ; le client est abandonné après l'appel.
 * Issues : `valid` ; `invalid` (identifiants refusés) ; `{ error }` (réseau, délai, limite de débit…
 * — rien n'est conclu, le changement n'est pas tenté).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AUTH_TIMEOUT_MS, authMessageKey, withTimeout, type PasswordVerifier } from './auth';

/** Clé de stockage du client jetable (distincte de celle de l'application). */
export const PASSWORD_CHECK_STORAGE_KEY = 'nexora-password-check';

type ThrowawayAuth = Pick<SupabaseClient['auth'], 'signInWithPassword' | 'signOut'>;

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
}

/** Vérificateur fondé sur une fabrique de clients jetables (un client par vérification). */
export function createPasswordVerifier(make: () => ThrowawayAuth, timeoutMs: number = AUTH_TIMEOUT_MS): PasswordVerifier {
  return async (email, password) => {
    const auth = make();
    let result: Awaited<ReturnType<ThrowawayAuth['signInWithPassword']>>;
    try {
      result = await withTimeout(auth.signInWithPassword({ email: email.trim(), password }), timeoutMs);
    } catch (e) {
      return { error: authMessageKey(e) };
    }
    if (result.error) {
      const key = authMessageKey(result.error);
      return key === 'auth.err.invalidCredentials' ? 'invalid' : { error: key };
    }
    // Session de vérification révoquée aussitôt (sans effet sur la session de l'application).
    await withTimeout(auth.signOut({ scope: 'local' }), timeoutMs).catch(() => undefined);
    return 'valid';
  };
}

/** Vérificateur de production : clients jetables sur le projet configuré (clé publique seulement). */
export function passwordVerifierFor(url: string, anonKey: string, create: typeof createClient = createClient): PasswordVerifier {
  return createPasswordVerifier(
    () =>
      create(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: PASSWORD_CHECK_STORAGE_KEY, storage: memoryStorage(), flowType: 'pkce' },
      }).auth,
  );
}
