/**
 * Détection de l'absence de réseau au démarrage (V4.4, démarrage hors ligne immédiat).
 *
 * Pourquoi : hors ligne avec un jeton d'accès expiré, `auth.initialize()` du SDK figé 2.119.0
 * réessaie le renouvellement pendant ~25 s (limite interne de 30 s). Pour ne pas attendre cette
 * fin, le démarrage doit savoir, de façon fiable et rapide, que le service est INJOIGNABLE.
 *
 * Règles (une absence de réseau n'est jamais supposée, seulement constatée) :
 *  - navigateur hors ligne (`navigator.onLine === false`) → injoignable, immédiatement ;
 *  - sinon, seulement si l'attente se prolonge (`delayMs`) et reste utile (`stillNeeded`) : une
 *    requête de joignabilité vers l'hôte du service, SANS en-tête ni jeton ni cookie
 *    (`no-cors`, `credentials: 'omit'`) : toute réponse, même une erreur HTTP → joignable ;
 *    échec réseau (`TypeError`) → injoignable ; délai dépassé → rien de conclu (on attend le SDK,
 *    comme avant).
 * Aucune authentification n'est simulée : cette requête ne touche ni à la session ni aux données.
 */

export type Reachability = 'reachable' | 'unreachable' | 'unknown';

/** Délai avant la requête de joignabilité : un démarrage en ligne normal se termine avant. */
export const NETWORK_PROBE_DELAY_MS = 1_500;
/** Délai maximal de la requête de joignabilité (au-delà : rien de conclu). */
export const NETWORK_PROBE_TIMEOUT_MS = 3_000;

/** Joignabilité de l'hôte du service d'authentification (aucune donnée ni identifiant envoyé). */
export async function probeReachability(serviceUrl: string, fetchImpl: typeof fetch = fetch, timeoutMs = NETWORK_PROBE_TIMEOUT_MS): Promise<Reachability> {
  let target: string;
  try {
    target = new URL('auth/v1/health', serviceUrl.endsWith('/') ? serviceUrl : `${serviceUrl}/`).href;
  } catch {
    return 'unknown';
  }
  const controller = typeof AbortController === 'undefined' ? null : new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Reachability>((resolve) => {
    timer = setTimeout(() => {
      controller?.abort();
      resolve('unknown');
    }, timeoutMs);
  });
  const request = Promise.resolve()
    .then(() => fetchImpl(target, { method: 'GET', mode: 'no-cors', credentials: 'omit', cache: 'no-store', signal: controller?.signal }))
    .then(
      (): Reachability => 'reachable',
      (e: unknown): Reachability => (e instanceof TypeError ? 'unreachable' : 'unknown'),
    );
  try {
    return await Promise.race([request, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export interface NetworkCheck {
  /**
   * `true` seulement si l'absence de réseau est CONSTATÉE. `stillNeeded` : appelée avant toute
   * requête ; `false` → aucune requête, réponse `false` (le démarrage a abouti entre-temps).
   */
  unavailable(stillNeeded?: () => boolean): Promise<boolean>;
}

export function createNetworkCheck(deps: {
  isOffline: () => boolean;
  probe?: () => Promise<Reachability>;
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}): NetworkCheck {
  const delayMs = deps.delayMs ?? NETWORK_PROBE_DELAY_MS;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  /** Dernier constat « injoignable » : réutilisé pendant `delayMs` (démarrage puis barrière). */
  let unreachableAt = -Infinity;
  /** Requête en cours partagée (démarrage et barrière de session la demandent ensemble). */
  let inFlight: Promise<Reachability> | null = null;
  const probeOnce = () => {
    if (!deps.probe) return Promise.resolve<Reachability>('unknown');
    if (!inFlight) {
      inFlight = deps
        .probe()
        .catch((): Reachability => 'unknown')
        .then((r) => {
          if (r === 'unreachable') unreachableAt = now();
          inFlight = null;
          return r;
        });
    }
    return inFlight;
  };
  return {
    async unavailable(stillNeeded = () => true) {
      if (deps.isOffline()) return true;
      if (!deps.probe) return false;
      if (now() - unreachableAt < delayMs) return stillNeeded();
      await sleep(delayMs);
      if (deps.isOffline()) return stillNeeded();
      if (!stillNeeded()) return false;
      return (await probeOnce()) === 'unreachable';
    },
  };
}
