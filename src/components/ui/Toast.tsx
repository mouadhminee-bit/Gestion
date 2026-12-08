import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { cn } from '@/lib/cn';
import { t as tr, type MessageKey } from '@/i18n/core';

type ToastKind = 'success' | 'error' | 'info' | 'warning';
interface ToastItem {
  id: number;
  kind: ToastKind;
  message: ReactNode;
  action?: { label: string; onClick: () => void };
}

interface ToastApi {
  success: (m: ReactNode, action?: ToastItem['action']) => void;
  error: (m: ReactNode) => void;
  info: (m: ReactNode) => void;
  warning: (m: ReactNode) => void;
}

const ToastCtx = createContext<ToastApi | null>(null);
let counter = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const dismiss = useCallback((id: number) => setItems((l) => l.filter((t) => t.id !== id)), []);
  const push = useCallback(
    (kind: ToastKind, message: ReactNode, action?: ToastItem['action']) => {
      const id = ++counter;
      setItems((l) => [...l.slice(-3), { id, kind, message, action }]);
      window.setTimeout(() => dismiss(id), kind === 'error' ? 6500 : 4000);
    },
    [dismiss],
  );
  const api: ToastApi = {
    success: (m, a) => push('success', m, a),
    error: (m) => push('error', m),
    info: (m) => push('info', m),
    warning: (m) => push('warning', m),
  };
  const icons = { success: CheckCircle2, error: XCircle, info: Info, warning: AlertTriangle };
  const tones = { success: 'text-positive', error: 'text-negative', info: 'text-cyan', warning: 'text-warning' };
  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-24 z-[90] flex flex-col items-center gap-2 px-4 lg:bottom-6 lg:items-end lg:pe-6">
        {items.map((t) => {
          const Icon = icons[t.kind];
          return (
            <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'} className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl border border-line/15 bg-surface-3/95 px-4 py-3 text-sm shadow-2xl backdrop-blur animate-fade-up">
              <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', tones[t.kind])} aria-hidden />
              <div className="min-w-0 flex-1">{t.message}</div>
              {t.action && (
                <button className="shrink-0 text-xs font-semibold text-cyan hover:underline" onClick={() => { t.action!.onClick(); dismiss(t.id); }}>
                  {t.action.label}
                </button>
              )}
              <button aria-label={tr('common.close')} className="shrink-0 text-muted hover:text-fg" onClick={() => dismiss(t.id)}>
                <X className="h-4 w-4" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast(): ToastApi {
  const v = useContext(ToastCtx);
  if (!v) throw new Error('useToast hors ToastProvider');
  return v;
}

type ErrorLike = { name?: unknown; code?: unknown; cause?: unknown; definitive?: unknown; reloaded?: unknown };

/**
 * Écriture Cloud refusée ou non confirmée (V3.5) : message traduit, sans détail technique
 * (ni table, ni code serveur). Reconnu par le nom de l'erreur : aucun module Cloud importé.
 */
function cloudErrorKey(e: unknown): MessageKey | null {
  if (typeof e !== 'object' || e === null) return null;
  const err = e as ErrorLike;
  const definitive = (x: ErrorLike): MessageKey => (x.name === 'CloudTransientRejectionError' ? 'cloud.write.unavailable' : x.name === 'CloudProtocolError' && x.code === 'unauthorized' ? 'cloud.write.denied' : 'cloud.write.rejected');
  switch (err.name) {
    case 'CloudConflictError':
      // V4.3 (R3) : lignes en conflit rechargées → message « données rechargées » ; sinon, rechargement de la page.
      return err.reloaded === true ? 'cloud.write.conflictReloaded' : 'cloud.write.conflict';
    case 'CloudCacheWriteError':
      return 'cloud.write.cacheStale';
    case 'CloudFeatureUnavailableError':
      return 'cloud.feature.unavailable';
    case 'CloudOfflineError':
      // V4.4 : hors ligne, consultation seule — rien n'est enregistré ni mis en file.
      return 'cloud.offline.write';
    case 'CloudSessionEndedError':
      // P56 (V4.5) : session terminée sur le serveur — rien n'a été envoyé ; reconnexion nécessaire.
      return 'cloud.session.ended';
    case 'CloudWriteDisabledError':
      return 'cloud.write.rejected';
    case 'CloudProtocolError':
    case 'CloudTransientRejectionError':
      return definitive(err);
    case 'CloudTransportError': {
      // Refus définitif transmis par le transport (rien d'appliqué) ; sinon issue inconnue.
      const cause = (typeof err.cause === 'object' && err.cause !== null ? err.cause : {}) as ErrorLike;
      return cause.definitive === true ? definitive(cause) : 'cloud.write.unconfirmed';
    }
    default:
      return null;
  }
}

/**
 * Conflit de version Cloud (V4.3, R3) : les données ont changé ailleurs et viennent d'être
 * rechargées. Un formulaire qui ÉDITE un élément existant à partir d'une copie complète doit alors
 * être fermé : le recommencer tel quel réécrirait les autres champs avec leurs anciennes valeurs,
 * par-dessus les changements faits ailleurs. Reconnu par le nom de l'erreur (aucun module Cloud
 * importé).
 */
export function isCloudConflict(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as ErrorLike).name === 'CloudConflictError';
}

/** Message d'erreur lisible pour l'utilisateur, sans détails techniques sensibles. */
export function errorMessage(e: unknown): string {
  const cloud = cloudErrorKey(e);
  if (cloud) return tr(cloud);
  if (e instanceof Error && e.name === 'ValidationError') return e.message;
  if (e instanceof Error && /QuotaExceeded/i.test(e.name + e.message)) return tr('common.storageFull');
  if (e instanceof Error && e.message && e.message.length < 160) return e.message;
  return tr('common.unexpectedError');
}
