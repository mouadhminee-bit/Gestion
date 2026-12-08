// @vitest-environment jsdom
/**
 * V4.5 — gestion du compte dans l'interface (React, jsdom) :
 *  - « Mot de passe oublié » (écran de connexion) ;
 *  - retour d'un lien de réinitialisation (`CloudBoot`) : événement `PASSWORD_RECOVERY` capté AVANT le
 *    montage du routeur, seulement pour un lien marqué « recovery » ;
 *  - écran « nouveau mot de passe » : AUCUN chargement de données avant l'enregistrement ;
 *  - section « Compte » des réglages : changement de mot de passe, déconnexion de tous les appareils,
 *    état hors ligne ;
 *  - P56 de bout en bout (vrai SDK, serveur simulé) : session révoquée → écriture refusée sans envoi,
 *    retour à la connexion, cache supprimé.
 *
 * Doubles du SDK pour l'interface ; vrai SDK (supabase-js / auth-js 2.119.0) pour P56. Comptes et
 * mots de passe fictifs ; aucune requête réelle.
 */
import { randomUUID } from 'node:crypto';
import { IDBKeyRange } from 'fake-indexeddb';
import { act, createElement as h, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthApiError, AuthRetryableFetchError, type AuthChangeEvent, type Session } from '@supabase/supabase-js';
import type { AuthPort } from '@/data/cloud/auth';
import type { CloudDataPort, CloudLoadOutcome } from '@/data/cloud/cloudLoadCycle';
import { ToastProvider } from '@/components/ui/Toast';
import { ConfirmProvider } from '@/components/ui/Dialog';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { I18nProvider } from '@/i18n/I18nProvider';
import type { CloudAccount } from '@/app/AppContext';
import { CloudAccountCard } from '@/pages/Settings';
import { selectBackend } from '@/data/backend';
import { verifySessionUser } from '@/data/cloud/auth';
import { cloudCacheName } from '@/data/cloud/CloudCacheDB';
import { createCloudWorkspacePort, type CloudWorkspace, type CloudWorkspacePort } from '@/data/cloud/cloudWorkspace';
import { HttpReadSource } from '@/data/cloud/HttpReadSource';
import { HttpTransport } from '@/data/cloud/HttpTransport';
import { generateDemoData } from '@/data/demo';
import fr from '@/i18n/locales/fr';
import { simBrowser, type SimBrowser } from '@/test/cloudBrowser';
import { seed, TODAY } from '@/test/cloudData';
import { stubWorkspace } from '@/test/cloudWorkspaceStub';
import CloudApp, { CloudBoot, CloudGate } from './CloudApp';
import { authCallbackNotice, cleanAuthCallbackHref, readAuthCallback } from './authCallback';
import { RECOVERY_PENDING_KEY } from './PasswordRecovery';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as never;
window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never;
Element.prototype.scrollIntoView ??= () => {};
window.scrollTo = (() => {}) as never;

vi.setConfig({ testTimeout: 30_000 });

const EMAIL = 'compte-test@exemple.invalid';
const session = (id = 'u-1', email = EMAIL): Session =>
  ({ access_token: 'jeton-fictif', refresh_token: 'jeton-fictif', expires_in: 3600, token_type: 'bearer', user: { id, email, aud: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '' } }) as unknown as Session;

type Listener = (event: AuthChangeEvent, s: Session | null) => void;

/** Double du SDK (événements et réponses contrôlés), comportements d'auth-js 2.119 reproduits. */
function fakeAuth(o: {
  stored?: Session | null;
  reset?: () => Promise<{ data: unknown; error: unknown }>;
  update?: (password: string) => Promise<{ data: unknown; error: unknown }>;
  signOut?: (scope: string) => Promise<{ error: unknown }>;
  /** Émis aux abonnés PENDANT `initialize` (échange du code), comme le SDK. */
  duringInit?: { event: AuthChangeEvent; session: Session };
} = {}) {
  const listeners = new Set<Listener>();
  let current: Session | null = o.stored ?? null;
  const calls = { subscribe: 0, reset: [] as unknown[][], update: [] as unknown[], signOut: [] as string[], getUser: 0 };
  const emit = (e: AuthChangeEvent, s: Session | null) => [...listeners].forEach((l) => l(e, s));
  const port = {
    async initialize() {
      if (o.duringInit) {
        // SDK réel : code échangé, session enregistrée, événement émis, code retiré de l'adresse.
        current = o.duringInit.session;
        emit(o.duringInit.event, current);
        const url = new URL(window.location.href);
        url.searchParams.delete('code');
        window.history.replaceState(null, '', url.toString());
      }
      return { error: null };
    },
    onAuthStateChange(cb: Listener) {
      calls.subscribe++;
      listeners.add(cb);
      queueMicrotask(() => listeners.has(cb) && cb('INITIAL_SESSION', current));
      return { data: { subscription: { id: String(calls.subscribe), callback: cb, unsubscribe: () => listeners.delete(cb) } } };
    },
    async getUser() {
      calls.getUser++;
      return current ? { data: { user: current.user }, error: null } : { data: { user: null }, error: new AuthApiError('missing', 400, 'session_not_found') };
    },
    async signInWithPassword() {
      return { data: { user: null, session: null }, error: new AuthApiError('Invalid login credentials', 400, 'invalid_credentials') };
    },
    async signUp() {
      return { data: { user: null, session: null }, error: null };
    },
    async resetPasswordForEmail(...args: unknown[]) {
      calls.reset.push(args);
      return o.reset ? o.reset() : { data: {}, error: null };
    },
    async updateUser(attrs: { password: string }) {
      calls.update.push(attrs);
      const r = o.update ? await o.update(attrs.password) : { data: { user: current?.user }, error: null };
      if (!r.error && current) emit('USER_UPDATED', current);
      return r;
    },
    async signOut(args: { scope?: string } = {}) {
      const scope = args.scope ?? 'global';
      calls.signOut.push(scope);
      if (o.signOut) {
        const r = await o.signOut(scope);
        if (r.error) return r;
      }
      if (scope !== 'others') {
        current = null;
        emit('SIGNED_OUT', null);
      }
      return { error: null };
    },
  };
  const loads: string[] = [];
  const deleted: string[] = [];
  const loaded = { status: 'loaded', summary: { userId: '', rowCounts: {}, versionCount: 0, deletedCount: 0 }, purge: { supported: true, deleted: 0, pending: 0 } } as unknown as CloudLoadOutcome;
  const cloud: CloudDataPort = { load: async (uid) => (loads.push(uid), loaded), deleteCache: async (uid) => (deleted.push(uid), 'deleted') };
  return { port: port as unknown as AuthPort, cloud, calls, emit, loads, deleted, listeners };
}

let root: Root | null = null;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  host.remove();
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

async function render(node: ReactNode) {
  root = createRoot(host);
  await act(async () => root!.render(h(ToastProvider, null, h(ConfirmProvider, null, node))));
  await flush();
}

async function flush(ms = 0) {
  for (let i = 0; i < 4; i++) await act(async () => new Promise((r) => setTimeout(r, ms)));
}

const text = () => document.body.textContent ?? '';
const $ = <T extends Element>(sel: string) => document.body.querySelector<T>(sel);
const buttonByText = (label: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === label || b.textContent?.includes(label)) ?? null;

async function type(el: HTMLInputElement | null, value: string) {
  expect(el).toBeTruthy();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, value);
    el!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function click(el: Element | null) {
  expect(el).toBeTruthy();
  await act(async () => (el as HTMLElement).click());
  await flush();
}

async function submit(form: HTMLFormElement | null) {
  expect(form).toBeTruthy();
  await act(async () => {
    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await flush();
}

describe('V4.5 — mot de passe oublié (écran de connexion)', () => {
  it('lien « Mot de passe oublié ? » → formulaire d’adresse seule (aucun champ mot de passe)', async () => {
    const f = fakeAuth();
    await render(h(CloudGate, { auth: f.port, cloud: f.cloud, workspace: stubWorkspace }));
    await click(buttonByText(fr['auth.forgot.link']));
    expect(text()).toContain(fr['auth.forgot.title']);
    expect(text()).toContain(fr['auth.forgot.text']);
    expect($('#auth-password')).toBeNull();
    expect(buttonByText(fr['auth.forgot.submit'])).toBeTruthy();
    await click(buttonByText(fr['auth.toLogin']));
    expect($('#auth-password')).toBeTruthy();
  });

  it('adresse vide ou invalide → message, aucune requête', async () => {
    const f = fakeAuth();
    await render(h(CloudGate, { auth: f.port, cloud: f.cloud, workspace: stubWorkspace }));
    await click(buttonByText(fr['auth.forgot.link']));
    await submit($('form'));
    expect(text()).toContain(fr['auth.err.emailRequired']);
    await type($('#auth-email'), 'pas-une-adresse');
    await submit($('form'));
    expect(text()).toContain(fr['auth.err.emailInvalid']);
    expect(f.calls.reset).toEqual([]);
  });

  it('demande envoyée : adresse de retour = application marquée « recovery » ; message identique, compte connu ou non ; retour à la connexion', async () => {
    const f = fakeAuth();
    await render(h(CloudGate, { auth: f.port, cloud: f.cloud, workspace: stubWorkspace }));
    await click(buttonByText(fr['auth.forgot.link']));
    await type($('#auth-email'), ` ${EMAIL} `);
    await submit($('form'));
    expect(f.calls.reset).toEqual([[EMAIL, { redirectTo: `${window.location.origin}${window.location.pathname}?nexora_flow=recovery` }]]);
    expect(text()).toContain(fr['auth.forgot.sent'].replace('{email}', EMAIL));
    expect($('#auth-password')).toBeTruthy(); // revenu au formulaire de connexion
    expect(text()).not.toContain(EMAIL + ' n’existe');
  });

  it('revue V4.5 : limite d’envoi PAR COMPTE (429 `over_email_send_rate_limit`) → même message neutre qu’une demande acceptée (aucune énumération)', async () => {
    const f = fakeAuth({ reset: async () => ({ data: null, error: new AuthApiError('rate', 429, 'over_email_send_rate_limit') }) });
    await render(h(CloudGate, { auth: f.port, cloud: f.cloud, workspace: stubWorkspace }));
    await click(buttonByText(fr['auth.forgot.link']));
    await type($('#auth-email'), EMAIL);
    await submit($('form'));
    expect(text()).toContain(fr['auth.forgot.sent'].replace('{email}', EMAIL));
    expect(text()).not.toContain(fr['auth.err.rateLimit']);
  });

  it('limite par adresse IP ou réseau → message d’erreur, jamais de confirmation', async () => {
    for (const [error, key] of [
      [new AuthApiError('rate', 429, 'over_request_rate_limit'), 'auth.err.rateLimit'],
      [new AuthRetryableFetchError('Failed to fetch', 0), 'auth.err.network'],
    ] as const) {
      const f = fakeAuth({ reset: async () => ({ data: null, error }) });
      await render(h(CloudGate, { auth: f.port, cloud: f.cloud, workspace: stubWorkspace }));
      await click(buttonByText(fr['auth.forgot.link']));
      await type($('#auth-email'), EMAIL);
      await submit($('form'));
      expect(text()).toContain(fr[key]);
      expect(text()).not.toContain(fr['auth.forgot.sent'].split('{email}')[0]);
      await act(async () => root!.unmount());
      root = null;
    }
  });
});

describe('V4.5 — retour d’un lien de réinitialisation', () => {
  it('lecture de l’adresse : code + marqueur → « recovery » ; marqueur retiré avec le code', () => {
    expect(readAuthCallback('https://a.invalid/?code=abc&nexora_flow=recovery')).toEqual({ kind: 'code', recovery: true });
    expect(readAuthCallback('https://a.invalid/?code=abc')).toEqual({ kind: 'code' });
    expect(readAuthCallback('https://a.invalid/?nexora_flow=recovery&error=access_denied&error_code=otp_expired')).toEqual({ kind: 'error', recovery: true });
    expect(cleanAuthCallbackHref('https://a.invalid/?nexora_flow=recovery&code=abc#/')).toBe('https://a.invalid/#/');
  });

  it('messages : lien expiré / déjà utilisé → « lien de réinitialisation invalide » ; autre navigateur → message dédié', () => {
    expect(authCallbackNotice({ kind: 'error', recovery: true }, null, false)).toBe('auth.recovery.linkInvalid');
    expect(authCallbackNotice({ kind: 'code', recovery: true }, new Error('invalid flow state'), false)).toBe('auth.recovery.linkInvalid');
    expect(authCallbackNotice({ kind: 'code', recovery: true }, null, true)).toBe('auth.recovery.otherBrowser');
    expect(authCallbackNotice({ kind: 'code' }, null, true)).toBe('auth.link.noSession');
    expect(authCallbackNotice({ kind: 'error' }, null, false)).toBe('auth.link.invalid');
  });

  async function boot(url: string, duringInit?: { event: AuthChangeEvent; session: Session }) {
    window.history.replaceState(null, '', url);
    const f = fakeAuth({ duringInit });
    const seen: { notice?: string; recoveryUserId?: string }[] = [];
    await render(h(CloudBoot, { auth: f.port, children: (notice?: string, recoveryUserId?: string) => (seen.push({ notice, recoveryUserId }), h('p', null, 'monté')) }));
    await flush();
    return { f, seen };
  }

  it('lien marqué + `PASSWORD_RECOVERY` pendant l’échange → utilisateur transmis ; écoute retirée ensuite ; adresse nettoyée', async () => {
    const { f, seen } = await boot('/?code=code-fictif&nexora_flow=recovery', { event: 'PASSWORD_RECOVERY', session: session('u-7') });
    expect(seen.at(-1)).toEqual({ notice: undefined, recoveryUserId: 'u-7' });
    expect(f.calls.subscribe).toBe(1);
    expect(f.listeners.size).toBe(0);
    expect(window.location.search).toBe('');
  });

  it('lien NON marqué : aucun abonnement pendant l’initialisation (ordre V3.7), aucun écran de réinitialisation', async () => {
    const { f, seen } = await boot('/?code=code-fictif', { event: 'PASSWORD_RECOVERY', session: session('u-7') });
    expect(f.calls.subscribe).toBe(0);
    expect(seen.at(-1)?.recoveryUserId).toBeUndefined();
  });

  it('lien marqué mais connexion ordinaire (`SIGNED_IN`) : le marqueur seul n’ouvre rien', async () => {
    const { seen } = await boot('/?code=code-fictif&nexora_flow=recovery', { event: 'SIGNED_IN', session: session('u-7') });
    expect(seen.at(-1)?.recoveryUserId).toBeUndefined();
  });
});

describe('V4.5 — écran « nouveau mot de passe » (session de réinitialisation)', () => {
  it('aucun chargement des données ni espace avant l’enregistrement ; concordance exigée ; puis autres sessions révoquées, espace ouvert, message', async () => {
    const f = fakeAuth({ stored: session('u-1') });
    await render(h(CloudGate, { auth: f.port, cloud: f.cloud, workspace: stubWorkspace, recoveryUserId: 'u-1' }));
    expect(text()).toContain(fr['auth.recovery.title']);
    expect(text()).toContain(fr['auth.recovery.text'].replace('{email}', EMAIL));
    expect(text()).not.toContain(fr['cloud.title']);
    expect(f.loads).toEqual([]);
    expect(sessionStorage.getItem(RECOVERY_PENDING_KEY)).toBe('u-1');
    await type($('#recovery-new'), 'nouveau-secret');
    await type($('#recovery-confirm'), 'autre-secret');
    await submit($('form'));
    expect(text()).toContain(fr['auth.err.passwordMismatch']);
    expect(f.calls.update).toEqual([]);
    await type($('#recovery-confirm'), 'nouveau-secret');
    await submit($('form'));
    expect(f.calls.update).toEqual([{ password: 'nouveau-secret' }]);
    expect(f.calls.signOut).toEqual(['others']);
    expect(text()).toContain(fr['cloud.title']);
    expect(f.loads).toEqual(['u-1']);
    expect(text()).toContain(fr['auth.recovery.done']);
    expect(sessionStorage.getItem(RECOVERY_PENDING_KEY)).toBeNull();
  });

  it('refus du service (trop faible) → message, écran conservé, aucune donnée chargée', async () => {
    const f = fakeAuth({ stored: session('u-1'), update: async () => ({ data: { user: null }, error: new AuthApiError('weak', 422, 'weak_password') }) });
    await render(h(CloudGate, { auth: f.port, cloud: f.cloud, workspace: stubWorkspace, recoveryUserId: 'u-1' }));
    await type($('#recovery-new'), 'abc');
    await type($('#recovery-confirm'), 'abc');
    await submit($('form'));
    expect(text()).toContain(fr['auth.err.weakPassword']);
    expect(text()).toContain(fr['auth.recovery.title']);
    expect(f.loads).toEqual([]);
  });

  it('actualisation de la page : réinitialisation toujours en attente (onglet) → même écran, aucune donnée', async () => {
    sessionStorage.setItem(RECOVERY_PENDING_KEY, 'u-1');
    const f = fakeAuth({ stored: session('u-1') });
    await render(h(CloudGate, { auth: f.port, cloud: f.cloud, workspace: stubWorkspace }));
    expect(text()).toContain(fr['auth.recovery.title']);
    expect(f.loads).toEqual([]);
  });

  it('« Annuler » → déconnexion (session de réinitialisation supprimée), marqueur effacé, cache de l’utilisateur supprimé', async () => {
    const f = fakeAuth({ stored: session('u-1') });
    await render(h(CloudGate, { auth: f.port, cloud: f.cloud, workspace: stubWorkspace, recoveryUserId: 'u-1' }));
    await click(buttonByText(fr['auth.recovery.cancel']));
    expect(f.calls.signOut).toEqual(['local']);
    expect($('#auth-email')).toBeTruthy();
    expect(sessionStorage.getItem(RECOVERY_PENDING_KEY)).toBeNull();
    expect(new Set(f.deleted)).toEqual(new Set(['u-1'])); // suppression idempotente (D6)
  });

  it('marqueur d’un AUTRE utilisateur (stockage partagé de l’onglet) → ignoré et effacé ; espace normal', async () => {
    sessionStorage.setItem(RECOVERY_PENDING_KEY, 'u-autre');
    const f = fakeAuth({ stored: session('u-1') });
    await render(h(CloudGate, { auth: f.port, cloud: f.cloud, workspace: stubWorkspace }));
    expect(text()).toContain(fr['cloud.title']);
    expect(sessionStorage.getItem(RECOVERY_PENDING_KEY)).toBeNull();
  });
});

describe('V4.5 — section « Compte » des réglages', () => {
  function account(over: Partial<CloudAccount> = {}) {
    const calls = { signOut: 0, everywhere: 0, change: [] as [string, string][] };
    const a: CloudAccount = {
      email: EMAIL,
      signOut: async () => (calls.signOut++, null),
      signOutEverywhere: async () => (calls.everywhere++, null),
      changePassword: async (c, n) => (calls.change.push([c, n]), null),
      ...over,
    };
    return { a, calls };
  }
  const card = (a: CloudAccount) => h(I18nProvider, null, h(TooltipProvider, null, h(CloudAccountCard, { account: a })));

  it('adresse, déconnexion, changement de mot de passe et « tous les appareils » présents', async () => {
    const { a } = account();
    await render(card(a));
    expect(text()).toContain(fr['cloud.signedInAs'].replace('{email}', EMAIL));
    expect(buttonByText(fr['auth.logout'])).toBeTruthy();
    expect(text()).toContain(fr['cloud.account.password']);
    expect($('#account-current')).toBeTruthy();
    expect(buttonByText(fr['cloud.account.signOutAll'])).toBeTruthy();
  });

  it('contrôles avant envoi : actuel requis, concordance, nouveau différent de l’actuel — aucune requête', async () => {
    const { a, calls } = account();
    await render(card(a));
    const form = $<HTMLFormElement>('form[aria-label]');
    await submit(form);
    expect(text()).toContain(fr['auth.err.passwordRequired']);
    await type($('#account-current'), 'actuel');
    await type($('#account-new'), 'nouveau-secret');
    await type($('#account-confirm'), 'different');
    await submit(form);
    expect(text()).toContain(fr['auth.err.passwordMismatch']);
    await type($('#account-new'), 'actuel');
    await type($('#account-confirm'), 'actuel');
    await submit(form);
    expect(text()).toContain(fr['auth.err.samePassword']);
    expect(calls.change).toEqual([]);
  });

  it('succès → appel unique, champs vidés, message ; mot de passe actuel refusé → message, champs conservés', async () => {
    const { a, calls } = account();
    await render(card(a));
    await type($('#account-current'), 'actuel');
    await type($('#account-new'), 'nouveau-secret');
    await type($('#account-confirm'), 'nouveau-secret');
    await submit($('form[aria-label]'));
    expect(calls.change).toEqual([['actuel', 'nouveau-secret']]);
    expect(text()).toContain(fr['cloud.account.passwordChanged']);
    expect($<HTMLInputElement>('#account-current')!.value).toBe('');
    await act(async () => root!.unmount());
    root = null;
    const refused = account({ changePassword: async () => 'auth.err.currentPassword' });
    await render(card(refused.a));
    await type($('#account-current'), 'faux');
    await type($('#account-new'), 'nouveau-secret');
    await type($('#account-confirm'), 'nouveau-secret');
    await submit($('form[aria-label]'));
    expect(text()).toContain(fr['auth.err.currentPassword']);
    expect($<HTMLInputElement>('#account-new')!.value).toBe('nouveau-secret');
  });

  it('« Se déconnecter de tous les appareils » : confirmation exigée ; annulée → rien ; confirmée → appel', async () => {
    const { a, calls } = account();
    await render(card(a));
    await click(buttonByText(fr['cloud.account.signOutAll']));
    expect(text()).toContain(fr['cloud.account.signOutAllConfirm']);
    await click(buttonByText(fr['common.cancel']));
    expect(calls.everywhere).toBe(0);
    await click(buttonByText(fr['cloud.account.signOutAll']));
    await click(buttonByText(fr['cloud.account.signOutAllAction']));
    expect(calls.everywhere).toBe(1);
  });

  it('échec de « tous les appareils » (réseau) → message, aucune déconnexion apparente', async () => {
    const { a } = account({ signOutEverywhere: async () => 'auth.err.network' });
    await render(card(a));
    await click(buttonByText(fr['cloud.account.signOutAll']));
    await click(buttonByText(fr['cloud.account.signOutAllAction']));
    expect(text()).toContain(fr['auth.err.network']);
  });

  it('hors ligne → gestion du compte désactivée, avec explication ; déconnexion de l’appareil toujours possible', async () => {
    const { a, calls } = account({ offline: true });
    await render(card(a));
    expect(text()).toContain(fr['cloud.account.offline']);
    expect($<HTMLInputElement>('#account-current')!.disabled).toBe(true);
    expect(buttonByText(fr['cloud.account.signOutAll'])!.disabled).toBe(true);
    expect(buttonByText(fr['cloud.account.passwordSubmit'])!.disabled).toBe(true);
    await submit($('form[aria-label]'));
    expect(calls.change).toEqual([]);
    expect(buttonByText(fr['auth.logout'])!.disabled).toBe(false);
  });

  it('fonctions absentes (pas de vérificateur) → sections masquées, déconnexion seule', async () => {
    await render(card({ email: EMAIL, signOut: async () => null }));
    expect($('#account-current')).toBeNull();
    expect(buttonByText(fr['cloud.account.signOutAll'])).toBeNull();
    expect(buttonByText(fr['auth.logout'])).toBeTruthy();
  });
});

describe('V4.5 — « tous les appareils » et changement de mot de passe dans la barrière (double du SDK)', () => {
  function workspaceProbe() {
    const seen: Parameters<typeof stubWorkspace>[0][] = [];
    return { seen, workspace: (s: Parameters<typeof stubWorkspace>[0]) => (seen.push(s), stubWorkspace(s)) };
  }

  it('`signOut({ scope: "global" })` → écran de connexion « déconnecté de tous les appareils », cache supprimé', async () => {
    const f = fakeAuth({ stored: session('u-1') });
    const p = workspaceProbe();
    await render(h(CloudGate, { auth: f.port, cloud: f.cloud, workspace: p.workspace }));
    expect(await act(async () => p.seen.at(-1)!.signOutEverywhere!())).toBeNull();
    await flush();
    expect(f.calls.signOut).toEqual(['global']);
    expect(text()).toContain(fr['auth.signedOutEverywhere']);
    expect(f.deleted).toEqual(['u-1']);
  });

  it('sans réseau : révocation impossible → erreur, session conservée (jamais de succès apparent)', async () => {
    const f = fakeAuth({ stored: session('u-1'), signOut: async (scope) => (scope === 'global' ? { error: new AuthRetryableFetchError('Failed to fetch', 0) } : { error: null }) });
    const p = workspaceProbe();
    await render(h(CloudGate, { auth: f.port, cloud: f.cloud, workspace: p.workspace }));
    expect(await act(async () => p.seen.at(-1)!.signOutEverywhere!())).toBe('auth.err.network');
    await flush();
    expect(text()).toContain(fr['cloud.title']);
    expect(f.deleted).toEqual([]);
  });

  it('changement de mot de passe : absent sans vérificateur ; avec : actuel vérifié pour l’adresse de la session', async () => {
    const f = fakeAuth({ stored: session('u-1') });
    const p = workspaceProbe();
    await render(h(CloudGate, { auth: f.port, cloud: f.cloud, workspace: p.workspace }));
    expect(p.seen.at(-1)!.changePassword).toBeUndefined();
    await act(async () => root!.unmount());
    root = null;
    const verified: string[] = [];
    const g = fakeAuth({ stored: session('u-1') });
    const q = workspaceProbe();
    await render(h(CloudGate, { auth: g.port, cloud: g.cloud, workspace: q.workspace, verifyPassword: async (email: string, pw: string) => (verified.push(`${email}|${pw}`), pw === 'actuel' ? 'valid' : 'invalid') }));
    expect(await act(async () => q.seen.at(-1)!.changePassword!('faux', 'nouveau-secret'))).toBe('auth.err.currentPassword');
    expect(await act(async () => q.seen.at(-1)!.changePassword!('actuel', 'nouveau-secret'))).toBeNull();
    expect(verified).toEqual([`${EMAIL}|faux`, `${EMAIL}|actuel`]);
    expect(g.calls.update).toEqual([{ password: 'nouveau-secret' }]);
    expect(g.calls.signOut).toEqual(['others']);
    await flush();
    expect(text()).toContain(fr['cloud.title']); // session courante conservée, espace inchangé
    expect(g.loads).toEqual(['u-1']); // aucun rechargement complet provoqué par USER_UPDATED
  });
});

// ——— P56 de bout en bout : application réelle, vrai SDK, serveur simulé ———

const browsers: SimBrowser[] = [];
afterEach(async () => {
  for (const b of browsers.splice(0)) await b.close();
});

async function until(cond: () => boolean | Promise<boolean>, what: string, ms = 8000) {
  const start = Date.now();
  while (!(await cond())) {
    if (Date.now() - start > ms) throw new Error(`délai dépassé : ${what}`);
    await act(async () => new Promise((r) => setTimeout(r, 5)));
  }
}

describe('V4.5 — P56 dans l’application réelle (vrai SDK)', () => {
  it('session révoquée sur le serveur pendant l’utilisation → écriture refusée sans envoi, écran de connexion « session expirée », cache supprimé', async () => {
    const b = simBrowser();
    browsers.push(b);
    const uid = randomUUID();
    const demo = generateDemoData(uid, TODAY);
    await seed(b.sim.server, uid, { settings: [{ ...demo.settings, onboarded: true, displayName: 'Nadia' }], accounts: demo.accounts } as never);
    b.seedSession(uid);
    const { client, cloud } = b.tab();
    const spaces: CloudWorkspace[] = [];
    const port = createCloudWorkspacePort({
      transport: () => new HttpTransport(client),
      source: new HttpReadSource(client),
      indexedDB: b.factory,
      IDBKeyRange,
      reconnect: { verifySession: (u) => verifySessionUser(client.auth, u), load: (u, ctx) => cloud.load(u, ctx), environment: null, sessionFreshMs: 0 },
    });
    const workspace: CloudWorkspacePort = { open: (u, o) => (spaces.push(port.open(u, o)), spaces.at(-1)!) };
    root = createRoot(host);
    await act(async () =>
      root!.render(h(I18nProvider, null, h(TooltipProvider, null, h(ToastProvider, null, h(ConfirmProvider, null, h(CloudApp, { selection: selectBackend({}), auth: client.auth, cloud, workspace })))))),
    );
    await until(() => text().includes(fr['nav.settings']), 'application ouverte');
    expect(await b.databases()).toContain(cloudCacheName(uid));
    b.sim.revokedSessions.add(uid);
    const from = b.sim.requests.length;
    let err: unknown = null;
    await act(async () => {
      err = await spaces[0].repo.createAccount({ ...demo.accounts[0], name: 'Après révocation' } as never).catch((e: unknown) => e);
    });
    expect((err as Error).name).toBe('CloudSessionEndedError');
    await until(() => $('#auth-email') !== null, 'écran de connexion');
    expect(text()).toContain(fr['auth.err.sessionExpired']);
    expect(b.sim.requests.slice(from).filter((r) => r.path === '/rest/v1/rpc/apply_changeset')).toEqual([]);
    await until(async () => !(await b.databases()).includes(cloudCacheName(uid)), 'cache supprimé (D6)');
    expect(b.storedUserId()).toBeNull();
  });
});
