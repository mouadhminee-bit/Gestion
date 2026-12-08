/**
 * Authentification Cloud (V2.5) : outils communs autour du SDK Supabase.
 *
 *  - `AuthPort` : sous-ensemble EXACT de `supabase.auth` utilisé par l'application
 *    (aucun mécanisme parallèle, aucun jeton manipulé par NEXORA : la session est gérée et
 *    conservée par le SDK) ;
 *  - `withTimeout` : borne chaque appel réseau (aucun chargement interminable) ;
 *  - `authMessageKey` : erreur du SDK → message compréhensible (clé de traduction), sans
 *    jamais reprendre le texte brut du serveur (qui peut contenir l'adresse saisie).
 *
 * Aucune opération sur les données : seules les routes d'authentification sont appelées.
 */
import { isAuthApiError, isAuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js';
import type { MessageKey } from '@/i18n/core';

/**
 * Méthodes d'authentification utilisées (celles du client Supabase). `initialize` : fin de
 * l'initialisation du SDK, échange du code PKCE compris (V3.7). V4.5 : `resetPasswordForEmail`
 * (mot de passe oublié) et `updateUser` (nouveau mot de passe).
 */
export type AuthPort = Pick<SupabaseClient['auth'], 'initialize' | 'onAuthStateChange' | 'getUser' | 'signInWithPassword' | 'signUp' | 'signOut' | 'resetPasswordForEmail' | 'updateUser'>;

/** Délai maximal d'un appel au service d'authentification. */
export const AUTH_TIMEOUT_MS = 15_000;

/**
 * Hors ligne (V4.4) : au-delà des ~30 s de nouvelles tentatives de renouvellement du SDK 2.119.0
 * pendant son initialisation, que tout appel au SDK attend (démarrage, déconnexion hors ligne).
 */
export const OFFLINE_BOOT_TIMEOUT_MS = 45_000;

export type AuthMessageKey = Extract<MessageKey, `auth.${string}`>;

/** Le service n'a pas répondu dans le délai imparti. */
export class AuthTimeoutError extends Error {
  constructor() {
    super('Délai dépassé : le service d’authentification ne répond pas.');
    this.name = 'AuthTimeoutError';
  }
}

/** Rejette avec `AuthTimeoutError` si `promise` n'aboutit pas dans le délai. */
export function withTimeout<T>(promise: Promise<T>, ms: number = AUTH_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AuthTimeoutError()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Erreur due au réseau ou au délai (la session n'a pas pu être vérifiée, sans être refusée). */
export function isTransientAuthError(e: unknown): boolean {
  if (e instanceof AuthTimeoutError || isAuthRetryableFetchError(e)) return true;
  const status = (e as { status?: unknown } | null)?.status;
  return e instanceof TypeError || status === 0 || (typeof status === 'number' && status >= 500);
}

const BY_CODE: Readonly<Record<string, AuthMessageKey>> = {
  invalid_credentials: 'auth.err.invalidCredentials',
  email_not_confirmed: 'auth.err.emailNotConfirmed',
  weak_password: 'auth.err.weakPassword',
  email_address_invalid: 'auth.err.emailInvalid',
  validation_failed: 'auth.err.emailInvalid',
  email_address_not_authorized: 'auth.err.emailNotAuthorized',
  user_already_exists: 'auth.err.userExists',
  email_exists: 'auth.err.userExists',
  signup_disabled: 'auth.err.signupDisabled',
  email_provider_disabled: 'auth.err.signupDisabled',
  over_request_rate_limit: 'auth.err.rateLimit',
  over_email_send_rate_limit: 'auth.err.rateLimit',
  // V4.5 : nouveau mot de passe.
  same_password: 'auth.err.samePassword',
  reauthentication_needed: 'auth.err.reauthNeeded',
  reauthentication_not_valid: 'auth.err.reauthNeeded',
  session_not_found: 'auth.err.sessionExpired',
  session_expired: 'auth.err.sessionExpired',
  refresh_token_not_found: 'auth.err.sessionExpired',
};

/** Message à afficher pour une erreur d'authentification (jamais le texte brut du serveur). */
export function authMessageKey(e: unknown): AuthMessageKey {
  if (e instanceof AuthTimeoutError) return 'auth.err.timeout';
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && Object.prototype.hasOwnProperty.call(BY_CODE, code)) return BY_CODE[code];
  const status = (e as { status?: unknown } | null)?.status;
  if (status === 429) return 'auth.err.rateLimit';
  if (isTransientAuthError(e)) return 'auth.err.network';
  if (isAuthApiError(e) && status === 400 && /invalid login credentials/i.test(e.message)) return 'auth.err.invalidCredentials';
  return 'auth.err.unknown';
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Contrôle minimal avant envoi (le service reste juge de la validité et de la robustesse). */
export function checkCredentials(email: string, password: string): AuthMessageKey | null {
  if (!email.trim() || !password) return 'auth.err.required';
  if (!EMAIL_SHAPE.test(email.trim())) return 'auth.err.emailInvalid';
  return null;
}

/** V4.5 — adresse seule (mot de passe oublié). */
export function checkEmail(email: string): AuthMessageKey | null {
  if (!email.trim()) return 'auth.err.emailRequired';
  if (!EMAIL_SHAPE.test(email.trim())) return 'auth.err.emailInvalid';
  return null;
}

/**
 * V4.5 — nouveau mot de passe saisi deux fois. Seule la concordance est vérifiée ici : la longueur
 * et la robustesse restent décidées par le service (`weak_password`), comme à l'inscription.
 */
export function checkNewPassword(next: string, confirm: string): AuthMessageKey | null {
  if (!next || !confirm) return 'auth.err.passwordRequired';
  if (next !== confirm) return 'auth.err.passwordMismatch';
  return null;
}

/**
 * Paramètre ajouté à l'adresse de retour d'un lien de réinitialisation (V4.5). Il ne donne aucun
 * droit : il sert uniquement à choisir le message affiché quand le lien échoue (expiré, déjà
 * utilisé, ouvert dans un autre navigateur). L'écran « nouveau mot de passe » n'est ouvert que sur
 * l'événement `PASSWORD_RECOVERY` du SDK, après l'échange réussi du code PKCE.
 */
export const RECOVERY_FLOW_PARAM = 'nexora_flow';
export const RECOVERY_FLOW_VALUE = 'recovery';

/** Adresse de retour d'un lien de réinitialisation : l'application elle-même, marquée « recovery ». */
export function recoveryRedirect(location: Pick<Location, 'origin' | 'pathname'>): string {
  return `${location.origin}${location.pathname}?${RECOVERY_FLOW_PARAM}=${RECOVERY_FLOW_VALUE}`;
}

/**
 * V4.5 — demande de réinitialisation : un e-mail contenant un lien PKCE (le vérificateur reste dans
 * ce navigateur). Réponse volontairement identique, que l'adresse ait un compte ou non : aucune
 * énumération des comptes. `null` : demande acceptée (message neutre).
 *
 * Le service répond 200 pour une adresse inconnue (aucun envoi), mais `over_email_send_rate_limit`
 * (429) pour un compte EXISTANT redemandé avant l'intervalle minimal d'envoi (mesuré, GoTrue
 * v2.197.0, revue V4.5). Afficher ce refus révélerait l'existence du compte : il reçoit donc la même
 * réponse neutre (un e-mail vient en effet d'être envoyé à cette adresse, ou le quota d'envoi du
 * projet est atteint — l'utilisateur pourra redemander plus tard). La limite par adresse IP
 * (`over_request_rate_limit`), indépendante de l'existence du compte, reste affichée.
 */
export async function requestPasswordReset(auth: Pick<AuthPort, 'resetPasswordForEmail'>, email: string, redirectTo: string | undefined, timeoutMs: number = AUTH_TIMEOUT_MS): Promise<AuthMessageKey | null> {
  try {
    const { error } = await withTimeout(auth.resetPasswordForEmail(email.trim(), redirectTo ? { redirectTo } : {}), timeoutMs);
    if (!error) return null;
    if (isAuthApiError(error) && error.code === 'over_email_send_rate_limit') return null;
    return authMessageKey(error);
  } catch (e) {
    return authMessageKey(e);
  }
}

/**
 * V4.5 — vérification du mot de passe ACTUEL sans toucher à la session de l'application : une
 * connexion sur un client JETABLE (aucun stockage persistant), aussitôt révoquée. `invalid` : mot
 * de passe refusé ; `unavailable` : réseau, délai, limite de débit — rien n'est conclu.
 */
export type PasswordVerifier = (email: string, password: string) => Promise<'valid' | 'invalid' | { readonly error: AuthMessageKey }>;

/**
 * V4.5 — changement de mot de passe depuis la section « Compte » :
 *  1. mot de passe actuel vérifié (le service ne l'exige pas : `current_password` y est ignoré tant
 *     que l'option correspondante n'est pas activée — constaté sur GoTrue v2.197.0) ;
 *  2. `updateUser({ password })` sur la session de l'application (le service révoque alors les
 *     AUTRES sessions de l'utilisateur — constaté sur GoTrue v2.197.0) ;
 *  3. révocation explicite des autres sessions (`scope: 'others'`), pour ne pas dépendre de la
 *     version du service ; un échec ici ne remet pas en cause le changement (déjà fait).
 * `null` : mot de passe changé. Rien n'est conservé : les mots de passe ne quittent pas l'appel.
 */
export async function changePassword(
  deps: { auth: Pick<AuthPort, 'updateUser' | 'signOut'>; verifyPassword: PasswordVerifier; timeoutMs?: number },
  email: string,
  current: string,
  next: string,
): Promise<AuthMessageKey | null> {
  if (!current) return 'auth.err.passwordRequired';
  const verdict = await deps.verifyPassword(email, current).catch((e: unknown) => ({ error: authMessageKey(e) }));
  if (verdict === 'invalid') return 'auth.err.currentPassword';
  if (verdict !== 'valid') return verdict.error;
  return setNewPassword(deps, next);
}

/**
 * V4.5 — nouveau mot de passe sur la session courante (changement depuis « Compte », ou fin d'une
 * réinitialisation), puis révocation des autres sessions. `null` : mot de passe changé.
 */
export async function setNewPassword(deps: { auth: Pick<AuthPort, 'updateUser' | 'signOut'>; timeoutMs?: number }, next: string): Promise<AuthMessageKey | null> {
  const timeoutMs = deps.timeoutMs ?? AUTH_TIMEOUT_MS;
  try {
    const { error } = await withTimeout(deps.auth.updateUser({ password: next }), timeoutMs);
    if (error) return authMessageKey(error);
  } catch (e) {
    return authMessageKey(e);
  }
  await withTimeout(deps.auth.signOut({ scope: 'others' }), timeoutMs).catch(() => undefined);
  return null;
}

/**
 * Vérification de la session de `userId` auprès du service (V4.4, reconnexion, étapes 1-2) :
 *  - `valid` : `getUser` confirme le même utilisateur ;
 *  - `unavailable` : réseau, délai, 5xx — rien n'est conclu, rien n'est supprimé ;
 *  - `refused` : session refusée (expirée, révoquée…) → déconnexion locale (SIGNED_OUT, cache
 *    supprimé par la barrière), sauf si le SDK l'a déjà supprimée (`AuthSessionMissingError`) ;
 *    autre utilisateur dans le stockage partagé → `refused` sans déconnexion (l'autre onglet
 *    pilote la session).
 */
export async function verifySessionUser(auth: Pick<AuthPort, 'getUser' | 'signOut'>, userId: string, timeoutMs: number = AUTH_TIMEOUT_MS): Promise<'valid' | 'refused' | 'unavailable'> {
  let result: Awaited<ReturnType<AuthPort['getUser']>>;
  try {
    result = await withTimeout(auth.getUser(), timeoutMs);
  } catch {
    return 'unavailable';
  }
  const { data, error } = result;
  if (!error && data.user) return data.user.id === userId ? 'valid' : 'refused';
  if (error && isTransientAuthError(error)) return 'unavailable';
  if ((error as { name?: unknown } | null)?.name !== 'AuthSessionMissingError') await withTimeout(auth.signOut({ scope: 'local' }), timeoutMs).catch(() => undefined);
  return 'refused';
}
