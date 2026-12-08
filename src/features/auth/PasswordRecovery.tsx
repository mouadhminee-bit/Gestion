/**
 * Fin d'une réinitialisation de mot de passe (Plan directeur V1, V4.5) — mode Cloud.
 *
 * Parcours : « Mot de passe oublié » (écran de connexion) → e-mail → lien PKCE ouvert dans CE
 * navigateur → `CloudBoot` constate l'événement `PASSWORD_RECOVERY` du SDK (code échangé) → cet
 * écran, AVANT tout chargement des données : l'utilisateur choisit un nouveau mot de passe
 * (`updateUser`), les autres sessions sont révoquées, puis l'espace s'ouvre normalement.
 *
 *  - Réinitialisation en attente mémorisée pour l'onglet (`sessionStorage`, identifiant de
 *    l'utilisateur seulement : ni jeton, ni adresse) : une actualisation de la page ne la fait pas
 *    oublier. Effacée dès que le mot de passe est enregistré, ou à la fin de la session.
 *  - « Annuler » : déconnexion (session de réinitialisation supprimée puis révoquée).
 *  - Une seule requête à la fois, bornée ; mots de passe jamais conservés après l'appel.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { KeyRound, LogOut } from 'lucide-react';
import { Logo } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { checkNewPassword, setNewPassword, type AuthMessageKey, type AuthPort } from '@/data/cloud/auth';
import { t } from '@/i18n/core';

/** Clé de la réinitialisation en attente (onglet courant). */
export const RECOVERY_PENDING_KEY = 'nexora.recoveryPending';

function sessionStore(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** Utilisateur dont la réinitialisation attend un nouveau mot de passe dans cet onglet, ou `null`. */
export function readRecoveryPending(): string | null {
  try {
    return sessionStore()?.getItem(RECOVERY_PENDING_KEY) ?? null;
  } catch {
    return null;
  }
}

export function markRecoveryPending(userId: string): void {
  try {
    sessionStore()?.setItem(RECOVERY_PENDING_KEY, userId);
  } catch {
    // Stockage indisponible : l'écran reste affiché jusqu'à la prochaine actualisation seulement.
  }
}

export function clearRecoveryPending(): void {
  try {
    sessionStore()?.removeItem(RECOVERY_PENDING_KEY);
  } catch {
    // rien à effacer
  }
}

export function PasswordRecoveryScreen({
  auth,
  email,
  timeoutMs,
  onDone,
  onCancel,
}: {
  auth: Pick<AuthPort, 'updateUser' | 'signOut'>;
  email: string;
  timeoutMs?: number;
  /** Mot de passe enregistré (autres sessions révoquées). */
  onDone: () => void;
  /** Abandon : déconnexion. Clé du message d'erreur, ou `null` si elle a réussi. */
  onCancel: () => Promise<AuthMessageKey | null>;
}) {
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthMessageKey | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    const invalid = checkNewPassword(next, confirm);
    if (invalid) return setError(invalid);
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const err = await setNewPassword({ auth, timeoutMs }, next);
    inFlight.current = false;
    if (!mounted.current) return;
    setBusy(false);
    if (err) return setError(err);
    setNext('');
    setConfirm('');
    onDone();
  }

  async function cancel() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const err = await onCancel();
    inFlight.current = false;
    // En cas de succès, l'écran de connexion remplace celui-ci.
    if (err && mounted.current) {
      setBusy(false);
      setError(err);
    }
  }

  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-8 animate-fade-in">
          <Logo />
        </div>
        <form className="card space-y-4 p-6 animate-fade-up" onSubmit={submit} noValidate aria-busy={busy}>
          <div>
            <h1 className="display text-xl font-semibold">{t('auth.recovery.title')}</h1>
            <p className="mt-1 text-sm text-muted">{t('auth.recovery.text', { email })}</p>
          </div>
          <Field label={t('auth.password.new')} htmlFor="recovery-new">
            <Input id="recovery-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} disabled={busy} autoFocus />
          </Field>
          <Field label={t('auth.password.confirm')} htmlFor="recovery-confirm">
            <Input id="recovery-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} disabled={busy} invalid={error === 'auth.err.passwordMismatch'} />
          </Field>
          {error && (
            <p role="alert" className="text-sm text-negative">
              {t(error)}
            </p>
          )}
          <Button type="submit" variant="primary" className="w-full" loading={busy} icon={<KeyRound className="h-4 w-4" aria-hidden />}>
            {t('auth.recovery.submit')}
          </Button>
          <Button type="button" variant="ghost" className="w-full" disabled={busy} icon={<LogOut className="h-4 w-4" aria-hidden />} onClick={cancel}>
            {t('auth.recovery.cancel')}
          </Button>
        </form>
      </div>
    </div>
  );
}
