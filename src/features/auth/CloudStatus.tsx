/**
 * Indicateurs de l'état Cloud (Plan directeur V1, V4.4 — D4) :
 *  - `CloudStatusBar` : hors ligne (consultation seule), reconnexion en cours, service injoignable
 *    ou mise à jour échouée (« Réessayer ») ; démarrage hors ligne : « non vérifié depuis … » ;
 *  - `StorageNotice` : persistance du stockage refusée ou indisponible (décision A1-d) — le cache
 *    reste utilisable tant qu'il existe, mais sa conservation n'est pas garantie ;
 *  - `OfflineWriteNotifier` : une écriture refusée hors ligne que l'écran n'a pas traitée lui-même
 *    est signalée par le message dédié (jamais silencieuse).
 * Aucun module Cloud importé : erreurs reconnues par leur nom.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CloudOff, RefreshCw, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { useI18n } from '@/i18n/I18nProvider';
import { t } from '@/i18n/core';
import type { CloudConnectivity, ConnectivityPhase, ReconnectFailure } from '@/data/cloud/cloudWorkspace';
import { requestStoragePersistence, type StoragePersistence } from '@/data/cloud/storagePersistence';

type BarState =
  | { readonly kind: 'offlineUnverified'; readonly verifiedAt: number }
  | { readonly kind: 'phase'; readonly phase: ConnectivityPhase; readonly failure: ReconnectFailure | null };

function messageOf(state: BarState, lang: string): string | null {
  if (state.kind === 'offlineUnverified') {
    let date: string;
    try {
      date = new Date(state.verifiedAt).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' });
    } catch {
      date = new Date(state.verifiedAt).toISOString();
    }
    return t('cloud.status.offlineUnverified', { date });
  }
  if (state.phase === 'online') return null;
  if (state.phase === 'reconnecting') return t('cloud.status.reconnecting');
  if (state.failure === 'unavailable') return t('cloud.status.unavailable');
  if (state.failure === 'failed') return t('cloud.status.failed');
  return t('cloud.status.offline');
}

/** Bandeau d'état (rien en ligne). */
export function CloudStatusBar({ state, onRetry }: { state: BarState; onRetry?: () => void }) {
  const { lang } = useI18n();
  const message = messageOf(state, lang);
  if (!message) return null;
  const busy = state.kind === 'phase' && state.phase === 'reconnecting';
  return (
    <div role="status" data-cloud-status={state.kind === 'phase' ? state.phase : 'offline-unverified'} className="no-print sticky top-0 z-[25] flex flex-wrap items-center gap-2 border-b border-warning/30 bg-warning/10 px-4 py-2 text-sm backdrop-blur lg:ps-[264px]">
      <CloudOff className="h-4 w-4 shrink-0 text-warning" aria-hidden />
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry && !busy && (
        <Button variant="secondary" size="sm" icon={<RefreshCw className="h-4 w-4" aria-hidden />} onClick={onRetry}>
          {t('cloud.status.retry')}
        </Button>
      )}
    </div>
  );
}

/** Phase de connectivité d'un espace en ligne (V4.4), suivie en direct. */
export function ConnectivityBar({ connectivity }: { connectivity: CloudConnectivity }) {
  const phase = useSyncExternalStore(
    (cb) => connectivity.subscribe(cb),
    () => `${connectivity.phase}|${connectivity.lastFailure ?? ''}`,
  );
  const [p, f] = phase.split('|') as [ConnectivityPhase, string];
  return <CloudStatusBar state={{ kind: 'phase', phase: p, failure: (f || null) as ReconnectFailure | null }} onRetry={() => void connectivity.reconnect()} />;
}

/**
 * Persistance du stockage (A1-d) : demandée une fois par page, après le premier chargement complet
 * réussi (ou à l'ouverture hors ligne). Refusée ou indisponible → information, que l'utilisateur
 * peut masquer ; aucune autre conséquence.
 */
export function StorageNotice({ request = requestStoragePersistence }: { request?: () => Promise<StoragePersistence> }) {
  const [result, setResult] = useState<StoragePersistence | null>(null);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    let active = true;
    void request().then((r) => {
      if (active) setResult(r);
    });
    return () => {
      active = false;
    };
  }, [request]);
  if (dismissed || result === null || result === 'granted') return null;
  return (
    <div role="note" data-storage-persistence={result} className="no-print flex items-start gap-2 border-b border-line/10 bg-surface-2/80 px-4 py-2 text-xs text-muted lg:ps-[264px]">
      <span className="min-w-0 flex-1">{t('cloud.storage.notPersisted')}</span>
      <button type="button" aria-label={t('common.close')} className="shrink-0 hover:text-fg" onClick={() => setDismissed(true)}>
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}

/** Écriture refusée hors ligne et non traitée par l'écran : message dédié (V4.4). */
export function OfflineWriteNotifier() {
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onRejection = (e: PromiseRejectionEvent) => {
      const reason = e.reason as { name?: unknown } | null;
      if (reason?.name !== 'CloudOfflineError') return;
      e.preventDefault();
      toastRef.current.error(t('cloud.offline.write'));
    };
    window.addEventListener('unhandledrejection', onRejection);
    return () => window.removeEventListener('unhandledrejection', onRejection);
  }, []);
  return null;
}
