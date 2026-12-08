/**
 * Barrière d'authentification Cloud (V2.5) : état de session dérivé des événements du SDK.
 *
 *  - `checking` : vérification en cours (aucun accès) — bornée par un délai ;
 *  - `signedOut` : aucun accès hors des écrans d'authentification ;
 *  - `signedIn` : session VÉRIFIÉE par le serveur (`getUser`) ;
 *  - `error` : vérification impossible (réseau, délai) — aucun accès, nouvel essai possible.
 *
 * Une session restaurée (après actualisation) n'est jamais acceptée sur la seule foi du
 * stockage local : elle est vérifiée auprès du service ; refusée → déconnexion locale et
 * retour à l'écran de connexion. Une connexion faite ici (`SIGNED_IN` hors vérification)
 * provient d'une réponse du serveur et vaut vérification.
 *
 * Un seul abonnement `onAuthStateChange`, désabonné au démontage (et à chaque nouvel essai).
 * Aucun appel au SDK dans le rappel (le SDK l'exécute sous son verrou) : la vérification est
 * différée. Aucun jeton n'est lu ni conservé par NEXORA.
 *
 * Hors ligne (V4.4, décisions V4.0 A1, A1-b, C0) — uniquement avec un port `offline` :
 *  - `offline` : la session n'a PAS pu être vérifiée (réseau, délai) mais l'accès hors ligne a été
 *    accordé (`offlineAccess.ts` : session du SDK présente, même utilisateur, dernière vérification
 *    complète de moins de 7 jours, horloge cohérente, cache complet) → consultation seule.
 *    Refusé → `error` (aucun accès), avec un message dédié si le refus mérite d'être expliqué ;
 *  - une session REFUSÉE par le service n'ouvre jamais l'accès hors ligne (seule une panne
 *    réseau y mène) ;
 *  - retour du réseau (`online`), renouvellement du jeton ou nouvel essai → vérification
 *    complète (`checking` → `getUser`), avant toute autre chose ;
 *  - démarrage hors ligne IMMÉDIAT (avec un port `network`) : si l'absence de réseau est constatée
 *    (`networkCheck.ts`) et qu'une session du SDK est stockée, la décision d'accès hors ligne est
 *    prise sans attendre la fin de l'initialisation du SDK (qui réessaie le renouvellement d'un
 *    jeton expiré pendant ~25 s). Même décision (`offline.evaluate`), mêmes règles, consultation
 *    seule ; une vérification aboutie (`getUser`) l'emporte toujours ; la session initiale du même
 *    utilisateur, lue dans le stockage, n'est pas une preuve de retour du réseau (ignorée) ;
 *  - déconnexion hors ligne (C0) : la session locale est supprimée par le SDK AVANT la tentative
 *    de révocation ; si la révocation échoue faute de réseau et que plus aucune session n'est
 *    présente, la déconnexion RÉUSSIT avec le message `auth.signedOutOffline`. Aucun jeton n'est
 *    conservé, aucune nouvelle tentative différée.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { AUTH_TIMEOUT_MS, OFFLINE_BOOT_TIMEOUT_MS, authMessageKey, isTransientAuthError, withTimeout, type AuthMessageKey, type AuthPort } from '@/data/cloud/auth';
import type { NetworkCheck } from '@/data/cloud/networkCheck';
import { isOfflineRefusalWorthReporting, type OfflineAccessPort } from '@/data/cloud/offlineAccess';

export interface CloudUser {
  readonly id: string;
  readonly email: string;
}

export type CloudSessionState =
  | { readonly status: 'checking' }
  /** `endedUserId` : utilisateur dont la session vient de prendre fin (son cache est à supprimer, D6). */
  | { readonly status: 'signedOut'; readonly notice?: AuthMessageKey; readonly endedUserId?: string }
  | { readonly status: 'signedIn'; readonly user: CloudUser }
  /** V4.4 : session non vérifiée (réseau indisponible), accès hors ligne accordé — consultation seule. */
  | { readonly status: 'offline'; readonly user: CloudUser; readonly verifiedAt: number }
  | { readonly status: 'error'; readonly message: AuthMessageKey };

const toUser = (u: { id: string; email?: string | null }): CloudUser => ({ id: u.id, email: u.email ?? '' });

export function useCloudSession(auth: AuthPort, timeoutMs: number = AUTH_TIMEOUT_MS, offline?: OfflineAccessPort, network?: NetworkCheck) {
  const [state, setStateRaw] = useState<CloudSessionState>({ status: 'checking' });
  const stateRef = useRef(state);
  /**
   * Utilisateur de l'espace hors ligne, conservé pendant la vérification qui suit (retour du réseau,
   * « Réessayer ») : si la session prend fin à ce moment (SIGNED_OUT du SDK, session révoquée), son
   * cache est supprimé comme à toute fin de session (D-3). Oublié dès qu'une session est ouverte ou
   * terminée.
   */
  const offlineUser = useRef<string | null>(null);
  const setState = useCallback((s: CloudSessionState) => {
    stateRef.current = s;
    if (s.status === 'offline') offlineUser.current = s.user.id;
    else if (s.status === 'signedIn' || s.status === 'signedOut') offlineUser.current = null;
    setStateRaw(s);
  }, []);
  const [attempt, setAttempt] = useState(0);
  /** Déconnexion demandée par l'utilisateur (pas de message « session expirée »). */
  const userSignOut = useRef(false);
  /** Nouvel essai (référence stable, utilisable depuis l'abonnement). */
  const retryRef = useRef(() => setAttempt((n) => n + 1));

  useEffect(() => {
    let active = true;
    let verifying: string | null = null;
    if (stateRef.current.status !== 'checking') setState({ status: 'checking' });
    const guard = setTimeout(() => {
      if (active && stateRef.current.status === 'checking') setState({ status: 'error', message: 'auth.err.timeout' });
    }, timeoutMs);

    /**
     * Vérification impossible (réseau, délai) : accès hors ligne si accordé (V4.4), sinon erreur.
     * Appliqué seulement si aucune autre issue n'est intervenue entre-temps.
     */
    async function unverified(userId: string | undefined, message: AuthMessageKey, early = false): Promise<void> {
      if (!offline) {
        if (active) setState({ status: 'error', message });
        return;
      }
      let decision;
      try {
        decision = await offline.evaluate(userId);
      } catch {
        decision = null;
      }
      const now = stateRef.current.status;
      if (!active || (now !== 'checking' && now !== 'error')) return;
      // Démarrage hors ligne immédiat : une vérification commencée entre-temps (session initiale
      // reçue) décide seule ; la décision anticipée ne la devance jamais (session refusée → jamais
      // d'accès hors ligne, même transitoire).
      if (early && verifying !== null) return;
      clearTimeout(guard);
      if (decision?.status === 'granted') return setState({ status: 'offline', user: { id: decision.userId, email: decision.email }, verifiedAt: decision.verifiedAt });
      setState({ status: 'error', message: decision && isOfflineRefusalWorthReporting(decision.reason) ? 'auth.err.offlineRefused' : message });
    }

    async function verify(session: Session) {
      try {
        const { data, error } = await withTimeout(auth.getUser(), timeoutMs);
        if (!active || verifying !== session.user.id) return;
        if (!error && data.user && data.user.id === session.user.id) return setState({ status: 'signedIn', user: toUser(data.user) });
        if (error && isTransientAuthError(error)) return await unverified(session.user.id, authMessageKey(error));
        // Session refusée par le service (expirée, révoquée, compte supprimé…).
        userSignOut.current = true;
        await withTimeout(auth.signOut({ scope: 'local' }), timeoutMs).catch(() => undefined);
        if (active) setState({ status: 'signedOut', notice: 'auth.err.sessionExpired', endedUserId: session.user.id });
      } catch (e) {
        if (active) await unverified(session.user.id, authMessageKey(e));
      } finally {
        clearTimeout(guard);
        if (verifying === session.user.id) verifying = null;
      }
    }

    function scheduleVerify(session: Session) {
      if (verifying === session.user.id) return;
      verifying = session.user.id;
      setTimeout(() => void verify(session), 0);
    }

    const { data } = auth.onAuthStateChange((event, session) => {
      if (!active) return;
      const checking = stateRef.current.status === 'checking';
      switch (event) {
        case 'INITIAL_SESSION':
        case 'SIGNED_IN':
          if (!session) {
            if (checking && !verifying) {
              // V4.4 : session conservée par le SDK mais non restaurée (jeton expiré, réseau
              // indisponible) → décision d'accès hors ligne ; aucune session → connexion.
              if (offline && event === 'INITIAL_SESSION' && offline.sdkSessionPresent()) {
                setTimeout(() => void unverified(undefined, 'auth.err.network'), 0);
                return;
              }
              clearTimeout(guard);
              setState({ status: 'signedOut' });
            }
            return;
          }
          if (checking) return scheduleVerify(session);
          if (stateRef.current.status === 'offline') {
            // Démarrage hors ligne immédiat : la session initiale du MÊME utilisateur vient du
            // stockage, pas du service (aucune preuve de retour du réseau). Autre utilisateur →
            // nouvelle vérification complète.
            if (event === 'INITIAL_SESSION' && session.user.id === stateRef.current.user.id) return;
            return retryRef.current(); // nouvelle vérification complète
          }
          if (event === 'SIGNED_IN') setState({ status: 'signedIn', user: toUser(session.user) });
          return;
        case 'SIGNED_OUT': {
          clearTimeout(guard);
          // Le SDK supprime lui-même une session refusée par le serveur (403 session_not_found
          // pendant `getUser`) et émet SIGNED_OUT AVANT de rendre la main : pendant une
          // vérification, c'est une session expirée, pas une déconnexion demandée.
          const duringVerification = verifying !== null;
          // Utilisateur dont la session prend fin : connecté, en cours de vérification, ou dont
          // l'espace hors ligne vient d'être quitté pour une nouvelle vérification (V4.4).
          const current = stateRef.current;
          const afterOffline = offlineUser.current;
          const endedUserId = current.status === 'signedIn' || current.status === 'offline' ? current.user.id : (verifying ?? afterOffline ?? undefined);
          verifying = null;
          const expected = userSignOut.current;
          userSignOut.current = false;
          const expired = !expected && (current.status === 'signedIn' || current.status === 'offline' || duringVerification || afterOffline !== null);
          setState(expired ? { status: 'signedOut', notice: 'auth.err.sessionExpired', endedUserId } : { status: 'signedOut', endedUserId });
          return;
        }
        case 'TOKEN_REFRESHED':
        case 'USER_UPDATED':
          if (session && stateRef.current.status === 'offline') return retryRef.current(); // le service répond de nouveau
          if (session && stateRef.current.status === 'signedIn') setState({ status: 'signedIn', user: toUser(session.user) });
          return;
        default:
          return;
      }
    });

    // V4.4 : démarrage hors ligne immédiat. Absence de réseau CONSTATÉE + session du SDK stockée →
    // décision d'accès hors ligne sans attendre l'initialisation du SDK. Ignoré dès qu'une autre
    // issue est intervenue (session initiale reçue, vérification en cours, état décidé).
    if (offline && network && offline.sdkSessionPresent()) {
      const waiting = () => active && stateRef.current.status === 'checking' && verifying === null;
      network.unavailable(waiting).then(
        (down) => {
          if (down && waiting()) void unverified(undefined, 'auth.err.network', true);
        },
        () => undefined,
      );
    }

    return () => {
      active = false;
      clearTimeout(guard);
      data.subscription.unsubscribe();
    };
  }, [auth, attempt, timeoutMs, setState, offline, network]);

  // Hors ligne : retour du réseau → nouvelle vérification complète (V4.4).
  const isOffline = state.status === 'offline';
  useEffect(() => {
    if (!isOffline || typeof window === 'undefined') return undefined;
    const onOnline = () => retryRef.current();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [isOffline]);

  /** Nouvel essai après une erreur de vérification (ou depuis le mode hors ligne). */
  const retry = useCallback(() => retryRef.current(), []);

  /**
   * Déconnexion (`scope: 'local'`) : le SDK supprime d'abord la session de cet appareil (événement
   * SIGNED_OUT → écran de connexion), puis la révoque auprès du service. Une erreur n'est
   * renvoyée que si la session n'a pas pu être supprimée.
   */
  const signOut = useCallback(async (): Promise<AuthMessageKey | null> => {
    userSignOut.current = true;
    const before = stateRef.current;
    const endedUserId = before.status === 'signedIn' || before.status === 'offline' ? before.user.id : before.status === 'signedOut' ? before.endedUserId : undefined;
    /**
     * C0 : révocation impossible faute de réseau, mais session de CET appareil supprimée par le SDK
     * (vérifié dans son stockage) → déconnexion locale réussie, avec le message dédié. Aucune
     * nouvelle tentative de révocation n'est programmée, aucun jeton n'est conservé.
     */
    const signedOutLocally = (e: unknown) => {
      if (!offline || !isTransientAuthError(e) || offline.sdkSessionPresent()) return false;
      offline.clear();
      userSignOut.current = false;
      setState({ status: 'signedOut', endedUserId, notice: 'auth.signedOutOffline' });
      return true;
    };
    // Hors ligne, le SDK n'exécute la déconnexion qu'après son initialisation (jusqu'à ~30 s de
    // nouvelles tentatives après un démarrage hors ligne immédiat) : attente bornée plus longue.
    const signOutTimeout = before.status === 'offline' ? Math.max(timeoutMs, OFFLINE_BOOT_TIMEOUT_MS) : timeoutMs;
    try {
      const { error } = await withTimeout(auth.signOut({ scope: 'local' }), signOutTimeout);
      if (error) {
        if (signedOutLocally(error)) return null;
        userSignOut.current = false;
        return authMessageKey(error);
      }
      offline?.clear();
      setState({ status: 'signedOut', endedUserId });
      return null;
    } catch (e) {
      if (signedOutLocally(e)) return null;
      userSignOut.current = false;
      return authMessageKey(e);
    }
  }, [auth, timeoutMs, setState, offline]);

  /**
   * V4.5 — déconnexion de TOUTES les sessions de l'utilisateur (`scope: 'global'`, tous appareils,
   * celui-ci compris). Le SDK révoque d'abord sur le serveur, puis seulement supprime la session de
   * cet appareil : sans réseau, rien n'est supprimé ni révoqué et une erreur est rendue (jamais de
   * succès apparent). Les autres appareils perdent l'accès à leur prochaine vérification (P56).
   */
  const signOutEverywhere = useCallback(async (): Promise<AuthMessageKey | null> => {
    userSignOut.current = true;
    const before = stateRef.current;
    const endedUserId = before.status === 'signedIn' || before.status === 'offline' ? before.user.id : undefined;
    try {
      const { error } = await withTimeout(auth.signOut({ scope: 'global' }), timeoutMs);
      if (error) {
        userSignOut.current = false;
        return authMessageKey(error);
      }
      offline?.clear();
      setState({ status: 'signedOut', endedUserId, notice: 'auth.signedOutEverywhere' });
      return null;
    } catch (e) {
      userSignOut.current = false;
      return authMessageKey(e);
    }
  }, [auth, timeoutMs, setState, offline]);

  return { state, retry, signOut, signOutEverywhere };
}
