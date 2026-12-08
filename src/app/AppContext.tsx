/**
 * État applicatif partagé.
 *
 * La source de vérité est IndexedDB : `useLiveQuery` fournit un instantané en
 * lecture seule, recalculé automatiquement après chaque écriture du repository.
 * Les composants ne modifient jamais cet instantané directement.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { createRepository } from '@/data/backend';
import type { NexoraRepository } from '@/data/contracts';
import { normalizeSettings } from '@/domain/settings';
import type { DataSnapshot, UserSettings } from '@/domain/types';
import type { LedgerContext } from '@/domain/calc/ledger';
import { buildContext } from '@/domain/calc/ledger';
import type { ISODate, MonthKey } from '@/domain/dates';
import { formatDate, formatMonth, monthKey, todayISO } from '@/domain/dates';
import type { CurrencyCode } from '@/domain/money';
import { formatMoney, formatPercent } from '@/domain/money';
import { displayCategoryName } from '@/domain/categories.seed';
import { getLang, type MessageKey } from '@/i18n/core';

export interface Formatters {
  money: (minor: number, currency?: CurrencyCode, opts?: { sign?: boolean; compact?: boolean; force?: boolean }) => string;
  /** fixed : nombre de décimales constant (ex. 75,9 % / 100,0 %). */
  percent: (ratio: number | null, digits?: number, fixed?: boolean) => string;
  date: (d: ISODate | undefined | null) => string;
  month: (m: MonthKey) => string;
  /** Masque un montant quand le mode confidentialité est actif. */
  hidden: boolean;
}

interface AppState {
  repo: NexoraRepository;
  data: DataSnapshot;
  settings: UserSettings;
  ctx: LedgerContext;
  today: ISODate;
  month: MonthKey;
  setMonth: (m: MonthKey) => void;
  fmt: Formatters;
  /** Locale de l'interface (noms des mois et des jours), distincte des formats numériques. */
  uiLocale: string;
  /**
   * Compte Cloud de la session (V3.5) ; `null` en mode local. En mode Cloud, la démo, les
   * pièces jointes et la restauration sont désactivées jusqu'à V5.
   */
  cloud: CloudAccount | null;
}

/** Compte Cloud de la session affiché dans l'application (aucun code Cloud importé ici). */
export interface CloudAccount {
  readonly email: string;
  /** Déconnexion : clé du message d'erreur, ou `null` si elle a réussi. */
  signOut(): Promise<MessageKey | null>;
  /** V4.5 : déconnexion de tous les appareils (celui-ci compris) ; absente si indisponible. */
  signOutEverywhere?(): Promise<MessageKey | null>;
  /** V4.5 : changement de mot de passe (mot de passe actuel vérifié) ; absent si indisponible. */
  changePassword?(current: string, next: string): Promise<MessageKey | null>;
  /** V4.5 : espace hors ligne de démarrage — gestion du compte indisponible. */
  readonly offline?: boolean;
}

/** Source de l'instantané affiché : le dépôt (mode local) ou un lecteur du cache (mode Cloud). */
export type SnapshotSource = Pick<NexoraRepository, 'snapshot'>;

const AppCtx = createContext<AppState | null>(null);

export const MASK = '••••••';

export function uiLocaleFor(settings: Pick<UserSettings, 'locale'>): string {
  const region = settings.locale.split('-')[1];
  const lang = getLang();
  return region ? `${lang}-${region}` : lang;
}

export function makeFormatters(settings: UserSettings): Formatters {
  const hidden = settings.privacyMode;
  return {
    hidden,
    money: (minor, currency = settings.baseCurrency, opts = {}) => {
      if (hidden && !opts.force) return `${MASK} ${currency === 'MAD' && settings.currencyDisplay === 'symbol' ? 'DH' : currency}`;
      return formatMoney(minor, currency, {
        locale: settings.locale,
        display: settings.currencyDisplay,
        signDisplay: opts.sign ? 'exceptZero' : 'auto',
        compact: opts.compact,
      });
    },
    percent: (ratio, digits = 1, fixed = false) => formatPercent(ratio, settings.locale, digits, fixed ? digits : 0),
    date: (d) => formatDate(d, settings.dateFormat),
    month: (m) => formatMonth(m, uiLocaleFor(settings)),
  };
}

/** Repository selon `VITE_DATA_BACKEND` (`data/backend.ts`) : mode local par défaut. */
export function useRepository(): NexoraRepository {
  return useMemo(() => createRepository(), []);
}

/** Recalcule « aujourd'hui » chaque minute (changement de jour à minuit). */
function useToday(timeZone: string): ISODate {
  const [today, setToday] = useState(() => todayISO(timeZone));
  useEffect(() => {
    setToday(todayISO(timeZone));
    const id = window.setInterval(() => setToday(todayISO(timeZone)), 60_000);
    return () => window.clearInterval(id);
  }, [timeZone]);
  return today;
}

export function AppProvider({ repo, data: rawData, cloud = null, children }: { repo: NexoraRepository; data: DataSnapshot; cloud?: CloudAccount | null; children: ReactNode }) {
  // Catégories initiales affichées dans la langue active (sauf si renommées).
  // Paramètres normalisés en mémoire : un champ absent ou invalide ne peut pas bloquer l'affichage.
  const data = useMemo(() => ({ ...rawData, settings: normalizeSettings(rawData.settings), categories: rawData.categories.map((c) => ({ ...c, name: displayCategoryName(c) })) }), [rawData]);
  const settings = data.settings;
  const today = useToday(settings.timeZone);
  const [month, setMonthState] = useState<MonthKey>(() => {
    try {
      return sessionStorage.getItem('nexora.month') || monthKey(today);
    } catch {
      return monthKey(today);
    }
  });
  const setMonth = useCallback((m: MonthKey) => {
    setMonthState(m);
    try {
      sessionStorage.setItem('nexora.month', m);
    } catch {
      /* stockage indisponible : préférence non mémorisée */
    }
  }, []);
  const ctx = useMemo(() => buildContext(data), [data]);
  const fmt = useMemo(() => makeFormatters(settings), [settings]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', settings.theme === 'dark');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', settings.theme === 'dark' ? '#080D1A' : '#F3F6FC');
    try {
      localStorage.setItem('nexora.theme', settings.theme);
    } catch {
      /* ignore */
    }
  }, [settings.theme]);

  const uiLocale = uiLocaleFor(settings);
  const value = useMemo<AppState>(() => ({ repo, data, settings, ctx, today, month, setMonth, fmt, uiLocale, cloud }), [repo, data, settings, ctx, today, month, setMonth, fmt, uiLocale, cloud]);
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}

/** État de l'application s'il est disponible (null hors AppProvider, ex. accueil avant configuration). */
export function useOptionalApp(): AppState | null {
  return useContext(AppCtx);
}

export function useApp(): AppState {
  const v = useContext(AppCtx);
  if (!v) throw new Error('useApp hors AppProvider');
  return v;
}

/**
 * Charge l'instantané en direct ; `null` = aucun profil (onboarding), `undefined` = chargement.
 * `source` : le dépôt (mode local) ou le lecteur du cache Cloud (V3.5, option O1).
 */
export function useSnapshot(source: SnapshotSource) {
  return useLiveQuery(() => source.snapshot(), [source]);
}
