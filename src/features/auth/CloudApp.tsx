/**
 * Application en mode Cloud (`VITE_DATA_BACKEND=supabase`, V2.5) — chargée à la demande :
 * le mode local ne charge ni ce module ni le SDK Supabase.
 *
 *  - configuration Cloud absente ou invalide → écran bloquant (aucun repli silencieux) ;
 *  - session en cours de vérification → écran d'attente (borné) ;
 *  - aucune session → écrans de connexion / création de compte uniquement ;
 *  - session vérifiée → chargement initial des données Cloud dans le cache de l'utilisateur
 *    (V3.4-c) ; l'espace Cloud n'est accessible qu'une fois ce chargement réussi ; en cas
 *    d'échec : écran d'erreur (« Réessayer », « Se déconnecter », utilisable hors ligne) ;
 *  - chargement réussi → application NEXORA (V3.5) : `CloudRepository(uid, HttpTransport)`
 *    pour les écritures, lecteur du cache (données confirmées uniquement) pour l'affichage,
 *    synchronisation incrémentale du cache (V4.2) tant que l'espace est ouvert ;
 *    nouvel utilisateur → onboarding (`ensureUser` après le chargement).
 *
 * La base locale `nexora` n'est jamais ouverte.
 *
 * Hors ligne (V4.4, D4 ; décisions V4.0 A1, A1-b, A1-d, C0, R5) :
 *  - démarrage sans réseau, session et cache valides (`offlineAccess.ts`) → espace HORS LIGNE en
 *    consultation seule (`OfflineWorkspaceView`) : ni `CloudRepository`, ni `HttpTransport`, ni
 *    synchronisation ; bandeau « non vérifié depuis … » ; retour du réseau → vérification
 *    complète (`getUser`), chargement complet, puis espace en ligne et récupération incrémentale ;
 *  - perte du réseau pendant la session → l'espace en ligne passe en consultation seule
 *    (`cloudWorkspace.ts`, phase `offline`) ; retour → reconnexion dans l'ordre imposé ;
 *  - `HttpTransport` n'est créé qu'à l'ouverture d'un espace EN LIGNE (fabrique) ;
 *  - enregistrement d'accès hors ligne écrit après vérification ET chargement complet réussis,
 *    supprimé à la fin de session ;
 *  - persistance du stockage demandée après le premier chargement réussi (A1-d).
 *
 * Ordre de démarrage (Plan directeur V1, V3.2 ; V3.7) : `CloudBoot` attend la fin de
 * l'initialisation du SDK (`auth.initialize()`, qui échange le code PKCE du lien de confirmation),
 * nettoie l'adresse, et SEULEMENT ENSUITE monte le `HashRouter` (créé ici, pas dans `App`) puis la
 * barrière de session. Aucun routeur, aucune route avant la fin de l'échange.
 * Optimisation conditionnelle (V4.4, démarrage hors ligne immédiat) : adresse DÉJÀ PROPRE (aucun
 * paramètre que le nettoyage V3.7 retirerait, donc rien que le SDK puisse échanger et rien à
 * nettoyer), absence de réseau CONSTATÉE et session du SDK stockée → routeur et barrière montés
 * sans attendre l'initialisation, pour la seule décision d'accès hors ligne (consultation seule).
 * Le routeur ne voit donc jamais une adresse que V3.7 aurait modifiée.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { HashRouter } from 'react-router-dom';
import { AlertTriangle, LogOut, RefreshCw } from 'lucide-react';
import { Logo } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { getBackendSelection, type BackendSelection } from '@/data/backend';
import { OFFLINE_BOOT_TIMEOUT_MS, changePassword, verifySessionUser, withTimeout, type AuthMessageKey, type AuthPort, type PasswordVerifier } from '@/data/cloud/auth';
import { passwordVerifierFor } from '@/data/cloud/passwordCheck';
import { createCloudDataPort, type CloudDataPort } from '@/data/cloud/cloudLoadCycle';
import { createCloudWorkspacePort, type CloudConnectivity, type CloudWorkspace, type CloudWorkspacePort } from '@/data/cloud/cloudWorkspace';
import { HttpReadSource } from '@/data/cloud/HttpReadSource';
import { HttpTransport } from '@/data/cloud/HttpTransport';
import { createOfflineAccessPort, sdkStorageKey, type OfflineAccessPort } from '@/data/cloud/offlineAccess';
import { registerAppShellWorker } from '@/data/cloud/appShellWorker';
import { openOfflineWorkspace, type OfflineWorkspace } from '@/data/cloud/offlineWorkspace';
import { createNetworkCheck, probeReachability, type NetworkCheck } from '@/data/cloud/networkCheck';
import { ErrorBoundary, Workspace } from '@/app/Workspace';
import type { CloudAccount } from '@/app/AppContext';
import { clearUiStateOnSessionEnd } from '@/app/uiState';
import { getSupabaseClient } from '@/data/cloud/supabaseClient';
import { t } from '@/i18n/core';
import { AuthScreen } from './AuthScreen';
import { PasswordRecoveryScreen, clearRecoveryPending, markRecoveryPending, readRecoveryPending } from './PasswordRecovery';
import { authCallbackNotice, cleanAuthCallbackHref, readAuthCallback } from './authCallback';
import { useCloudData, type CloudLoadMessageKey } from './useCloudData';
import { useCloudSession, type CloudUser } from './useCloudSession';
import { CloudStatusBar, ConnectivityBar, OfflineWriteNotifier, StorageNotice } from './CloudStatus';

function Splash({ label }: { label: string }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3" aria-busy="true" aria-label={label}>
      <div className="animate-pulse">
        <Logo />
      </div>
      <p className="text-sm text-muted">{label}</p>
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-8 animate-fade-in">
          <Logo />
        </div>
        <div className="card space-y-4 p-6 animate-fade-up">{children}</div>
      </div>
    </div>
  );
}

function ConfigError() {
  return (
    <Centered>
      <h1 className="display flex items-center gap-2 text-xl font-semibold">
        <AlertTriangle className="h-5 w-5 text-negative" aria-hidden /> {t('auth.config.title')}
      </h1>
      <p className="text-sm text-muted">{t('auth.config.text')}</p>
    </Centered>
  );
}

function VerifyError({ message, onRetry }: { message: AuthMessageKey; onRetry: () => void }) {
  return (
    <Centered>
      <h1 className="display text-xl font-semibold">{t('auth.err.verifyFailed')}</h1>
      <p role="alert" className="text-sm text-negative">{t(message)}</p>
      <Button variant="primary" icon={<RefreshCw className="h-4 w-4" aria-hidden />} onClick={onRetry}>
        {t('auth.retry')}
      </Button>
    </Centered>
  );
}

/** Déconnexion depuis un écran : bouton occupé pendant l'appel, message si elle échoue. */
function useSignOutButton(onSignOut: () => Promise<AuthMessageKey | null>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthMessageKey | null>(null);
  async function signOut() {
    if (busy) return;
    setBusy(true);
    setError(null);
    const err = await onSignOut();
    // En cas de succès, l'écran de connexion remplace celui-ci.
    if (err) {
      setError(err);
      setBusy(false);
    }
  }
  return { busy, error, signOut };
}

/** Échec du chargement initial : aucun accès aux données ; nouvel essai ou déconnexion. */
function LoadError({ message, onRetry, onSignOut }: { message: CloudLoadMessageKey; onRetry: () => void; onSignOut: () => Promise<AuthMessageKey | null> }) {
  const { busy, error, signOut } = useSignOutButton(onSignOut);
  return (
    <Centered>
      <h1 className="display flex items-center gap-2 text-xl font-semibold">
        <AlertTriangle className="h-5 w-5 text-negative" aria-hidden /> {t('cloud.loadError.title')}
      </h1>
      <p role="alert" className="text-sm text-negative">
        {t(message)}
      </p>
      {error && (
        <p role="alert" className="text-sm text-negative">
          {t(error)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" icon={<RefreshCw className="h-4 w-4" aria-hidden />} onClick={onRetry}>
          {t('auth.retry')}
        </Button>
        <Button variant="secondary" loading={busy} icon={<LogOut className="h-4 w-4" aria-hidden />} onClick={signOut}>
          {t('auth.logout')}
        </Button>
      </div>
    </Centered>
  );
}

/** Session Cloud prête : utilisateur vérifié et déconnexion. */
export interface CloudSessionView {
  readonly user: CloudUser;
  readonly signOut: () => Promise<AuthMessageKey | null>;
  /** V4.5 : déconnexion de toutes les sessions de l'utilisateur (cet appareil compris). */
  readonly signOutEverywhere?: () => Promise<AuthMessageKey | null>;
  /** V4.5 : changement de mot de passe (mot de passe actuel vérifié) ; absent sans vérificateur. */
  readonly changePassword?: (current: string, next: string) => Promise<AuthMessageKey | null>;
  /** V4.4 : espace ouvert au retour du réseau après un démarrage hors ligne (récupération immédiate). */
  readonly afterOffline?: boolean;
}

/** Session hors ligne (V4.4) : utilisateur non vérifié, date de la dernière vérification. */
export interface CloudOfflineSessionView {
  readonly user: CloudUser;
  readonly verifiedAt: number;
  readonly signOut: () => Promise<AuthMessageKey | null>;
  readonly retry: () => void;
}

/**
 * Application NEXORA de la session (V3.5) : espace de données ouvert pour `user.id` (dépôt
 * d'écriture + lecteur d'affichage), fermé au démontage (fin de session, changement de compte).
 * Créé dans un effet : en mode strict, chaque montage reçoit son propre espace.
 */
/** V4.5 : espace hors de la phase `online` (V4.4) → gestion du compte indisponible. */
function useWorkspaceOffline(connectivity: CloudConnectivity | null | undefined): boolean {
  const subscribe = useCallback((cb: () => void) => (connectivity ? connectivity.subscribe(cb) : () => undefined), [connectivity]);
  return useSyncExternalStore(subscribe, () => (connectivity ? connectivity.phase !== 'online' : false));
}

export function CloudWorkspaceView({ port, user, signOut, signOutEverywhere, changePassword: change, afterOffline }: CloudSessionView & { port: CloudWorkspacePort }) {
  const [space, setSpace] = useState<CloudWorkspace | null>(null);
  const pullNow = useRef(afterOffline === true);
  useEffect(() => {
    const opened = port.open(user.id, pullNow.current ? { pullNow: true } : undefined);
    pullNow.current = false;
    setSpace(opened);
    return () => {
      setSpace(null);
      opened.close();
    };
  }, [port, user.id]);
  const offline = useWorkspaceOffline(space?.connectivity);
  const account = useMemo<CloudAccount>(() => ({ email: user.email, signOut, signOutEverywhere, changePassword: change, offline }), [user.email, signOut, signOutEverywhere, change, offline]);
  if (!space || space.userId !== user.id) return <Splash label={t('cloud.loading')} />;
  return (
    // Erreur dans l'espace : écran d'erreur propre à cette session (réinitialisé à sa fin).
    <ErrorBoundary>
      {space.connectivity && <ConnectivityBar connectivity={space.connectivity} />}
      <StorageNotice />
      <OfflineWriteNotifier />
      <Workspace repo={space.repo} reader={space.reader} cloud={account} />
    </ErrorBoundary>
  );
}

/**
 * Espace HORS LIGNE de démarrage (V4.4) : consultation du cache seulement (`openOfflineWorkspace`
 * — aucun `CloudRepository`, aucun `HttpTransport`, aucune requête). Bandeau « non vérifié depuis »
 * avec « Réessayer » (vérification complète).
 */
export function OfflineWorkspaceView({ user, verifiedAt, signOut, retry, open = openOfflineWorkspace }: CloudOfflineSessionView & { open?: (userId: string) => OfflineWorkspace }) {
  const [space, setSpace] = useState<OfflineWorkspace | null>(null);
  useEffect(() => {
    const opened = open(user.id);
    setSpace(opened);
    return () => {
      setSpace(null);
      opened.close();
    };
  }, [open, user.id]);
  // V4.5 : hors ligne, la gestion du compte (mot de passe, autres appareils) est indisponible.
  const account = useMemo<CloudAccount>(() => ({ email: user.email, signOut, offline: true }), [user.email, signOut]);
  if (!space || space.userId !== user.id) return <Splash label={t('cloud.loading')} />;
  return (
    <ErrorBoundary>
      <CloudStatusBar state={{ kind: 'offlineUnverified', verifiedAt }} onRetry={retry} />
      <StorageNotice />
      <OfflineWriteNotifier />
      <Workspace repo={space.repo} reader={space.reader} cloud={account} />
    </ErrorBoundary>
  );
}

const CHECKING = { status: 'checking' } as const;

/** V4.5 : confirmation affichée une fois, à l'ouverture de l'espace après une réinitialisation. */
function RecoveryDoneNotice({ onShown }: { onShown: () => void }) {
  const toast = useToast();
  useEffect(() => {
    toast.success(t('auth.recovery.done'));
    onShown();
    // Une seule fois par réinitialisation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

/**
 * Barrière d'authentification et de chargement : seul un état `signedIn` vérifié, dont le
 * chargement initial a RÉUSSI pour ce même utilisateur, donne accès à l'espace Cloud.
 */
export function CloudGate({
  auth,
  cloud,
  workspace,
  timeoutMs,
  notice,
  offline,
  offlineWorkspace,
  network,
  recoveryUserId,
  verifyPassword,
}: {
  auth: AuthPort;
  cloud: CloudDataPort;
  workspace: (session: CloudSessionView) => ReactNode;
  timeoutMs?: number;
  notice?: AuthMessageKey;
  /** V4.4 : accès hors ligne (absent : comportement antérieur, aucun mode hors ligne). */
  offline?: OfflineAccessPort;
  /** V4.4 : rendu de l'espace hors ligne (défaut : `OfflineWorkspaceView`). */
  offlineWorkspace?: (session: CloudOfflineSessionView) => ReactNode;
  /** V4.4 : constat de l'absence de réseau (démarrage hors ligne immédiat). */
  network?: NetworkCheck;
  /** V4.5 : lien de réinitialisation échangé dans ce navigateur pour cet utilisateur (`CloudBoot`). */
  recoveryUserId?: string;
  /** V4.5 : vérification du mot de passe actuel (section « Compte ») ; absente → pas de changement. */
  verifyPassword?: PasswordVerifier;
}) {
  const { state, retry, signOut, signOutEverywhere } = useCloudSession(auth, timeoutMs, offline, network);
  // V4.5 : réinitialisation en attente (cet onglet) — aucun chargement de données avant le nouveau
  // mot de passe. Mémorisée pour résister à une actualisation ; oubliée à la fin de la session.
  const [recoveryFor, setRecoveryFor] = useState<string | null>(() => {
    if (recoveryUserId) markRecoveryPending(recoveryUserId);
    return recoveryUserId ?? readRecoveryPending();
  });
  const [recoveryDone, setRecoveryDone] = useState(false);
  // Utilisateur de la session (vérifiée, ou hors ligne après une actualisation sans réseau).
  const sessionUid = state.status === 'signedIn' || state.status === 'offline' ? state.user.id : null;
  useEffect(() => {
    if (state.status === 'signedOut' || (sessionUid && recoveryFor && recoveryFor !== sessionUid)) {
      clearRecoveryPending();
      setRecoveryFor(null);
    }
  }, [state.status, sessionUid, recoveryFor]);
  const recoveryPending = sessionUid !== null && recoveryFor === sessionUid;
  const finishRecovery = useCallback(() => {
    clearRecoveryPending();
    setRecoveryFor(null);
    setRecoveryDone(true);
  }, []);
  const changeMyPassword = useMemo(
    () => (verifyPassword && state.status === 'signedIn' ? ((email: string) => (current: string, next: string) => changePassword({ auth, verifyPassword, timeoutMs }, email, current, next))(state.user.email) : undefined),
    [verifyPassword, auth, timeoutMs, state],
  );
  // V4.4 : fin de session → enregistrement d'accès hors ligne supprimé (aucun accès hors ligne sans nouvelle vérification).
  useEffect(() => {
    if (state.status === 'signedOut') offline?.clear();
  }, [state.status, offline]);
  // Session revenue en ligne après un démarrage hors ligne : récupération incrémentale immédiate.
  const wasOffline = useRef(false);
  useEffect(() => {
    if (state.status === 'offline') wasOffline.current = true;
    else if (state.status === 'signedOut') wasOffline.current = false;
  }, [state.status]);
  // Message du retour de lien (CloudBoot) : affiché jusqu'à la première connexion seulement.
  const [linkNotice, setLinkNotice] = useState(notice);
  useEffect(() => {
    if (state.status === 'signedIn') setLinkNotice(undefined);
  }, [state.status]);
  const onLoaded = useCallback((uid: string) => offline?.recordVerification(uid), [offline]);
  const data = useCloudData(recoveryPending ? CHECKING : state, cloud, auth, timeoutMs, onLoaded);
  // Fin de session ou changement de compte : états d'interface mémorisés effacés (identifiants,
  // filtres, mois), pour qu'aucun ne passe d'un utilisateur à l'autre.
  const uid = state.status === 'signedIn' ? state.user.id : null;
  const lastUid = useRef<string | null>(null);
  useEffect(() => {
    if (state.status === 'signedOut' || (uid && lastUid.current && lastUid.current !== uid)) clearUiStateOnSessionEnd();
    if (uid) lastUid.current = uid;
    else if (state.status === 'signedOut') lastUid.current = null;
  }, [state.status, uid]);
  switch (state.status) {
    case 'checking':
      return <Splash label={t('auth.checking')} />;
    case 'error':
      return <VerifyError message={state.message} onRetry={retry} />;
    case 'signedOut':
      return <AuthScreen auth={auth} notice={state.notice ?? linkNotice} timeoutMs={timeoutMs} />;
    case 'offline': {
      // V4.5 : réinitialisation en attente → aucun espace (même hors ligne) avant le nouveau mot de passe.
      if (recoveryPending) return <PasswordRecoveryScreen auth={auth} email={state.user.email} timeoutMs={timeoutMs} onDone={finishRecovery} onCancel={signOut} />;
      const session: CloudOfflineSessionView = { user: state.user, verifiedAt: state.verifiedAt, signOut, retry };
      return <Fragment key={`offline-${state.user.id}`}>{offlineWorkspace ? offlineWorkspace(session) : <OfflineWorkspaceView {...session} />}</Fragment>;
    }
    case 'signedIn': {
      if (recoveryPending) return <PasswordRecoveryScreen auth={auth} email={state.user.email} timeoutMs={timeoutMs} onDone={finishRecovery} onCancel={signOut} />;
      const d = data.state;
      // Clé = utilisateur : un changement de compte démonte entièrement l'espace précédent.
      if (d.status === 'ready' && d.userId === state.user.id)
        return (
          <Fragment key={state.user.id}>
            {recoveryDone && <RecoveryDoneNotice onShown={() => setRecoveryDone(false)} />}
            {workspace({ user: state.user, signOut, signOutEverywhere, changePassword: changeMyPassword, afterOffline: wasOffline.current })}
          </Fragment>
        );
      if (d.status === 'error' && d.userId === state.user.id) return <LoadError message={d.message} onRetry={data.retry} onSignOut={signOut} />;
      return <Splash label={t('cloud.loading')} />;
    }
  }
}

/** Délai d'attente du démarrage navigateur hors ligne : au-delà des ~30 s de nouvelles tentatives du SDK. */
export { OFFLINE_BOOT_TIMEOUT_MS };
const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/**
 * Adresse que le démarrage V3.7 laisserait intacte : aucun retour de lien et nettoyage sans effet.
 * Couvre aussi ce que le SDK lit dans le FRAGMENT (`#code=…`, `#access_token=…`) : tout fragment
 * qui n'est pas une route du `HashRouter` est retiré par le nettoyage, donc refusé ici.
 */
export function isPristineHref(href: string): boolean {
  return readAuthCallback(href).kind === 'none' && cleanAuthCallbackHref(href) === href;
}

type BootState = { readonly status: 'pending' } | { readonly status: 'ready'; readonly notice?: AuthMessageKey; readonly recoveryUserId?: string } | { readonly status: 'error' };

/** Attente d'une tâche : laisse passer la notification différée du SDK (`setTimeout(0)` en fin d'initialisation). */
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Démarrage hors ligne immédiat (V4.4) : `true` si la barrière peut être montée AVANT la fin de
 * l'initialisation du SDK. `stillNeeded` : faux dès que l'initialisation a abouti.
 */
export type OfflineStart = (stillNeeded: () => boolean) => Promise<boolean>;

/**
 * Démarrage du mode Cloud : rien n'est rendu d'autre qu'un écran d'attente tant que le SDK n'a pas
 * terminé son initialisation (échange du code PKCE compris). L'adresse est lue AVANT, nettoyée
 * APRÈS ; `children` (routeur et barrière) n'est rendu qu'ensuite. Délai dépassé → écran d'erreur
 * sans routeur, nouvel essai possible (même initialisation, jamais relancée en double par le SDK) ;
 * si cette initialisation finit plus tard, le démarrage se poursuit de lui-même (V4.4).
 * Navigateur hors ligne (V4.4) : le SDK réessaie le renouvellement d'un jeton expiré jusqu'à ~30 s
 * (limite interne de la version figée 2.119.0) ; l'écran d'attente est alors conservé jusqu'à
 * `offlineTimeoutMs` au lieu d'afficher « le service ne répond pas », qui serait trompeur.
 * Démarrage hors ligne immédiat (`offlineStart`, V4.4) : seulement si l'adresse est déjà propre
 * (`isPristineHref` : aucun retour de lien, aucun fragment hors route — ni `code`, ni jeton, ni
 * erreur, même dans le fragment, que le SDK y lirait) ; si `offlineStart` constate l'absence de réseau avant la
 * fin de l'initialisation, `children` est rendu tout de suite (sans message) ; la fin de cette même
 * initialisation ne remonte rien (même arbre), son délai n'affiche plus d'erreur.
 */
export function CloudBoot({
  auth,
  timeoutMs,
  offlineTimeoutMs = OFFLINE_BOOT_TIMEOUT_MS,
  isOffline = browserOffline,
  offlineStart,
  children,
}: {
  auth: AuthPort;
  timeoutMs?: number;
  offlineTimeoutMs?: number;
  isOffline?: () => boolean;
  offlineStart?: OfflineStart;
  /** `recoveryUserId` (V4.5) : lien de réinitialisation échangé dans ce navigateur pour cet utilisateur. */
  children: (notice?: AuthMessageKey, recoveryUserId?: string) => ReactNode;
}) {
  const [boot, setBoot] = useState<BootState>({ status: 'pending' });
  const [attempt, setAttempt] = useState(0);
  const callback = useRef(typeof window === 'undefined' ? null : readAuthCallback(window.location.href));
  useEffect(() => {
    let active = true;
    let settled = false;
    let early = false;
    setBoot({ status: 'pending' });
    // V4.5 : retour d'un lien de RÉINITIALISATION (code + marqueur `nexora_flow=recovery` de
    // l'adresse de retour demandée). Le SDK confirme par `PASSWORD_RECOVERY` (vérificateur PKCE
    // marqué « recovery » à la demande, dans CE navigateur), pendant l'échange puis de nouveau juste
    // après l'initialisation. Les DEUX sont exigés : le marqueur seul n'ouvre rien, et sans marqueur
    // aucun abonnement n'est pris pendant l'initialisation (ordre V3.7 inchangé pour les autres liens).
    let recoveryUserId: string | undefined;
    const watch =
      callback.current?.kind === 'code' && callback.current.recovery === true && typeof auth.onAuthStateChange === 'function'
        ? auth.onAuthStateChange((event, session) => {
            if (event === 'PASSWORD_RECOVERY' && session?.user?.id) recoveryUserId = session.user.id;
          })
        : null;
    const unwatch = () => watch?.data.subscription.unsubscribe();
    const init = auth.initialize();
    const ready = async ({ error }: { error: unknown }) => {
      if (!active) return;
      settled = true;
      if (watch) {
        await nextTask();
        unwatch();
        if (!active) return;
      }
      const href = window.location.href;
      const codeStillInUrl = new URL(href).searchParams.has('code');
      const clean = cleanAuthCallbackHref(href);
      if (clean !== href) window.history.replaceState(window.history.state, '', clean);
      const recovered = !error && !codeStillInUrl ? recoveryUserId : undefined;
      setBoot({ status: 'ready', notice: callback.current ? authCallbackNotice(callback.current, error, codeStillInUrl) : undefined, ...(recovered ? { recoveryUserId: recovered } : {}) });
    };
    withTimeout(init, isOffline() ? offlineTimeoutMs : timeoutMs)
      .then(ready)
      .catch(() => {
        if (!active) return;
        if (!early) setBoot({ status: 'error' });
        // V4.4 : la MÊME initialisation peut finir après le délai (hors ligne, jeton d'accès expiré :
        // le SDK réessaie le renouvellement jusqu'à ~30 s). Sa fin poursuit alors le démarrage,
        // toujours APRÈS l'initialisation (ordre V3.7 inchangé), sans attendre un clic.
        init.then(ready, () => {});
      });
    // V4.4 : démarrage hors ligne immédiat — jamais avec un retour de lien (ordre V3.7 intact).
    if (offlineStart && callback.current?.kind === 'none' && isPristineHref(window.location.href)) {
      offlineStart(() => active && !settled).then(
        (down) => {
          if (!down || !active || settled || !isPristineHref(window.location.href)) return;
          early = true;
          setBoot({ status: 'ready' });
        },
        () => undefined,
      );
    }
    return () => {
      active = false;
      unwatch();
    };
  }, [auth, timeoutMs, offlineTimeoutMs, isOffline, offlineStart, attempt]);
  if (boot.status === 'pending') return <Splash label={t('auth.checking')} />;
  if (boot.status === 'error') return <VerifyError message="auth.err.timeout" onRetry={() => setAttempt((n) => n + 1)} />;
  return <>{children(boot.notice, boot.recoveryUserId)}</>;
}

let reported = false;

/**
 * Port d'accès hors ligne du client de l'application (V4.4, A1-b) : stockage du navigateur, clé
 * de session calculée pour la version figée du SDK ET vérifiée sur le client lui-même. Toute
 * divergence (version, option de stockage) → aucun mode hors ligne.
 */
export function offlinePortFor(client: { auth: unknown }, url: string): OfflineAccessPort | undefined {
  try {
    const key = sdkStorageKey(url);
    if ((client.auth as { storageKey?: unknown }).storageKey !== key) return undefined;
    if (typeof localStorage === 'undefined' || typeof indexedDB === 'undefined') return undefined;
    return createOfflineAccessPort({ storage: localStorage, sdkStorageKey: key });
  } catch {
    return undefined;
  }
}

/**
 * Point d'entrée du mode Cloud : `auth` et `cloud` sont injectables pour les tests. Sans
 * configuration Cloud valide (ni port injecté), écran bloquant : jamais d'accès sans chargement.
 */
export default function CloudApp({
  selection = getBackendSelection(),
  auth,
  cloud,
  workspace,
  offline: offlinePort,
  offlineWorkspace,
  network: networkPort,
  verifyPassword: verifyPasswordPort,
}: {
  selection?: BackendSelection;
  auth?: AuthPort;
  cloud?: CloudDataPort;
  workspace?: CloudWorkspacePort;
  /** V4.4 (tests) : accès hors ligne injecté. */
  offline?: OfflineAccessPort;
  /** V4.4 (tests) : ouverture de l'espace hors ligne injectée. */
  offlineWorkspace?: (userId: string) => OfflineWorkspace;
  /** V4.4 (tests) : constat de l'absence de réseau injecté. */
  network?: NetworkCheck;
  /** V4.5 (tests) : vérification du mot de passe actuel injectée. */
  verifyPassword?: PasswordVerifier;
}) {
  useEffect(() => {
    // V4.4 (décision A) : coquille hors ligne, build de production Cloud uniquement.
    void registerAppShellWorker(typeof navigator === 'undefined' ? undefined : navigator, import.meta.env.PROD);
  }, []);
  useEffect(() => {
    if (reported || !selection.notices.length) return;
    reported = true;
    for (const n of selection.notices) console.warn(`[NEXORA] ${n}`);
  }, [selection]);
  const ports = useMemo<{ auth: AuthPort; cloud: CloudDataPort; workspace: CloudWorkspacePort; offline?: OfflineAccessPort; network?: NetworkCheck; verifyPassword?: PasswordVerifier } | null>(() => {
    let client: ReturnType<typeof getSupabaseClient> | null = null;
    if (selection.requested === 'supabase' && selection.supabase.status === 'ok') {
      try {
        client = getSupabaseClient(selection);
      } catch {
        client = null;
      }
    }
    const authPort = auth ?? client?.auth ?? null;
    const source = client ? new HttpReadSource(client) : null;
    const cloudPort = cloud ?? (source ? createCloudDataPort({ source }) : null);
    // V4.4 : accès hors ligne, seulement si la clé de session du SDK est celle attendue pour la
    // version figée (A1-b) ; sinon aucun mode hors ligne (refus par défaut).
    const offline = offlinePort ?? (client && selection.supabase.status === 'ok' ? offlinePortFor(client, selection.supabase.config.url) : undefined);
    // Écritures : `HttpTransport` sur le client de l'application (session de l'utilisateur), créé à
    // l'ouverture d'un espace EN LIGNE seulement (V4.4) ; synchronisation incrémentale (V4.2) :
    // `pull_changes` par la même source de lecture ; reconnexion (V4.4) : `getUser`, puis
    // chargement complet par le même cycle qu'au démarrage.
    const workspacePort =
      workspace ??
      (client && source && authPort && cloudPort
        ? createCloudWorkspacePort({
            transport: () => new HttpTransport(client),
            source,
            reconnect: {
              verifySession: (uid) => verifySessionUser(authPort, uid),
              load: (uid, ctx) => cloudPort.load(uid, ctx),
              onVerified: (uid) => offline?.recordVerification(uid),
            },
          })
        : null);
    // V4.4 : démarrage hors ligne immédiat, seulement avec un accès hors ligne possible : absence
    // de réseau constatée par le navigateur, ou par une requête de joignabilité vers le service.
    const network =
      networkPort ??
      (offline && selection.supabase.status === 'ok'
        ? createNetworkCheck({ isOffline: browserOffline, probe: ((url) => () => probeReachability(url))(selection.supabase.config.url) })
        : undefined);
    // V4.5 : mot de passe actuel vérifié sur un client JETABLE (même projet, clé publique), jamais
    // sur la session de l'application.
    const verifyPassword = verifyPasswordPort ?? (client && selection.supabase.status === 'ok' ? passwordVerifierFor(selection.supabase.config.url, selection.supabase.config.anonKey) : undefined);
    return authPort && cloudPort && workspacePort ? { auth: authPort, cloud: cloudPort, workspace: workspacePort, offline, network, verifyPassword } : null;
  }, [auth, cloud, workspace, selection, offlinePort, networkPort, verifyPasswordPort]);
  // Démarrage hors ligne immédiat (V4.4) : session du SDK stockée ET absence de réseau constatée.
  const offlineStart = useMemo<OfflineStart | undefined>(() => {
    const o = ports?.offline;
    const n = ports?.network;
    return o && n ? (stillNeeded) => (o.sdkSessionPresent() ? n.unavailable(stillNeeded) : Promise.resolve(false)) : undefined;
  }, [ports]);
  if (!ports) return <ConfigError />;
  const port = ports.workspace;
  return (
    <CloudBoot auth={ports.auth} offlineStart={offlineStart}>
      {(notice, recoveryUserId) => (
        <HashRouter>
          <CloudGate
            auth={ports.auth}
            cloud={ports.cloud}
            notice={notice}
            recoveryUserId={recoveryUserId}
            verifyPassword={ports.verifyPassword}
            offline={ports.offline}
            network={ports.network}
            workspace={(session) => <CloudWorkspaceView port={port} {...session} />}
            offlineWorkspace={offlineWorkspace ? (session) => <OfflineWorkspaceView {...session} open={offlineWorkspace} /> : undefined}
          />
        </HashRouter>
      )}
    </CloudBoot>
  );
}
