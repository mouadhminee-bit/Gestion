/**
 * V4.5 — gestion du compte, couche données : mot de passe oublié, changement de mot de passe
 * (mot de passe actuel vérifié sur un client JETABLE), fin de réinitialisation, messages d'erreur.
 *
 * Doubles du SDK pour les cas d'erreur ; vrai SDK (supabase-js / auth-js 2.119.0) sur le serveur
 * Auth simulé pour les requêtes réellement émises. Comptes et mots de passe fictifs.
 */
import { randomUUID } from 'node:crypto';
import { AuthApiError, AuthRetryableFetchError, createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { SIM_ANON_KEY, SIM_URL, postgrestSimulator, simClient } from '@/test/postgrestSimulator';
import { MemoryTransport } from './MemoryTransport';
import {
  authMessageKey,
  changePassword,
  checkEmail,
  checkNewPassword,
  recoveryRedirect,
  requestPasswordReset,
  setNewPassword,
  type AuthPort,
  type PasswordVerifier,
} from './auth';
import { PASSWORD_CHECK_STORAGE_KEY, createPasswordVerifier, passwordVerifierFor } from './passwordCheck';

const EMAIL = 'compte-test@exemple.invalid';
const never = () => new Promise<never>(() => undefined);

describe('V4.5 — contrôles de saisie', () => {
  it('adresse : vide → « saisissez votre adresse » ; mal formée → « invalide » ; valide → null', () => {
    expect(checkEmail('')).toBe('auth.err.emailRequired');
    expect(checkEmail('   ')).toBe('auth.err.emailRequired');
    expect(checkEmail('pas-une-adresse')).toBe('auth.err.emailInvalid');
    expect(checkEmail(` ${EMAIL} `)).toBeNull();
  });

  it('nouveau mot de passe : les deux champs requis, concordance exigée ; la robustesse reste jugée par le service', () => {
    expect(checkNewPassword('', '')).toBe('auth.err.passwordRequired');
    expect(checkNewPassword('abcdef', '')).toBe('auth.err.passwordRequired');
    expect(checkNewPassword('abcdef', 'abcdeg')).toBe('auth.err.passwordMismatch');
    expect(checkNewPassword('a', 'a')).toBeNull(); // trop court : refus du service (weak_password)
  });

  it('adresse de retour : l’application elle-même, marquée « recovery », sans fragment ni autre paramètre', () => {
    expect(recoveryRedirect({ origin: 'https://app.exemple.invalid', pathname: '/' })).toBe('https://app.exemple.invalid/?nexora_flow=recovery');
    expect(recoveryRedirect({ origin: 'http://127.0.0.1:4173', pathname: '/sous/dossier/' })).toBe('http://127.0.0.1:4173/sous/dossier/?nexora_flow=recovery');
  });

  it('codes d’erreur V4.5 traduits, jamais le texte brut du serveur', () => {
    expect(authMessageKey(new AuthApiError('New password should be different from the old password.', 422, 'same_password'))).toBe('auth.err.samePassword');
    expect(authMessageKey(new AuthApiError('Password should be at least 6 characters.', 422, 'weak_password'))).toBe('auth.err.weakPassword');
    expect(authMessageKey(new AuthApiError('reauth', 400, 'reauthentication_needed'))).toBe('auth.err.reauthNeeded');
    expect(authMessageKey(new AuthApiError('gone', 403, 'session_not_found'))).toBe('auth.err.sessionExpired');
    expect(authMessageKey(new AuthApiError('Invalid Refresh Token', 400, 'refresh_token_not_found'))).toBe('auth.err.sessionExpired');
    expect(authMessageKey(new AuthApiError('Too many emails', 429, 'over_email_send_rate_limit'))).toBe('auth.err.rateLimit');
  });
});

describe('V4.5 — demande de réinitialisation', () => {
  const port = (impl: AuthPort['resetPasswordForEmail']) => ({ resetPasswordForEmail: vi.fn(impl) });

  it('acceptée → null ; adresse nettoyée ; adresse de retour transmise', async () => {
    const auth = port(async () => ({ data: {}, error: null }));
    expect(await requestPasswordReset(auth, ` ${EMAIL} `, 'https://app.exemple.invalid/?nexora_flow=recovery')).toBeNull();
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith(EMAIL, { redirectTo: 'https://app.exemple.invalid/?nexora_flow=recovery' });
  });

  it('limite d’envoi PAR COMPTE (429 `over_email_send_rate_limit`) → réponse neutre : elle trahirait l’existence du compte (revue V4.5)', async () => {
    expect(await requestPasswordReset(port(async () => ({ data: null, error: new AuthApiError('rate', 429, 'over_email_send_rate_limit') })), EMAIL, undefined)).toBeNull();
  });

  it('limite par adresse IP, réseau, délai → message dédié (jamais de succès apparent)', async () => {
    expect(await requestPasswordReset(port(async () => ({ data: null, error: new AuthApiError('rate', 429, 'over_request_rate_limit') })), EMAIL, undefined)).toBe('auth.err.rateLimit');
    expect(await requestPasswordReset(port(async () => ({ data: null, error: new AuthRetryableFetchError('Failed to fetch', 0) })), EMAIL, undefined)).toBe('auth.err.network');
    expect(await requestPasswordReset(port(never), EMAIL, undefined, 20)).toBe('auth.err.timeout');
  });

  it('vrai SDK : `POST /auth/v1/recover` avec PKCE (défi envoyé, vérificateur conservé localement) ; réponse identique pour une adresse inconnue', async () => {
    const sim = postgrestSimulator(new MemoryTransport());
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    const client = createClient(SIM_URL, SIM_ANON_KEY, { auth: { storage, storageKey: 'sb-test-recover', persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, flowType: 'pkce' }, global: { fetch: sim.fetch } });
    const redirect = 'https://app.exemple.invalid/?nexora_flow=recovery';
    expect(await requestPasswordReset(client.auth, EMAIL, redirect)).toBeNull();
    expect(await requestPasswordReset(client.auth, 'inconnu@exemple.invalid', redirect)).toBeNull();
    const recover = sim.requests.filter((r) => r.path === '/auth/v1/recover');
    expect(recover).toHaveLength(2);
    expect(new URLSearchParams(recover[0].query).get('redirect_to')).toBe(redirect);
    expect(recover[0].body).toMatchObject({ email: EMAIL, code_challenge_method: 's256', code_challenge: expect.any(String) });
    // Vérificateur PKCE marqué « recovery » (auth-js 2.119 : clé héritée = flux le plus récent ;
    // adresse de retour sans `sb_flow_id`, option expérimentale inactive), conservé dans CE navigateur.
    const stored = JSON.parse(store.get('sb-test-recover-code-verifier')!) as string;
    expect(stored).toMatch(/^[^/]+\/recovery$/);
    expect(new URLSearchParams(recover[0].query).get('redirect_to')).not.toContain('sb_flow_id');
    expect(JSON.stringify(recover)).not.toContain(stored.split('/')[0]); // vérificateur jamais envoyé
    expect(sim.recoveries.map((r) => r.email)).toEqual([EMAIL, 'inconnu@exemple.invalid']);
  });

  it('vrai SDK, revue V4.5 : deux demandes rapprochées — compte existant (429 du service) et adresse inconnue (200) → même réponse neutre', async () => {
    const sim = postgrestSimulator(new MemoryTransport());
    sim.passwords.set(EMAIL, { uid: '00000000-0000-4000-8000-0000000000e1', password: 'mot-de-passe' });
    sim.recoverMinIntervalMs = 60_000;
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    const statuses: number[] = [];
    const fetchSpy: typeof fetch = async (input, init) => {
      const r = await sim.fetch(input, init);
      if (String(input instanceof Request ? input.url : input).includes('/auth/v1/recover')) statuses.push(r.status);
      return r;
    };
    const client = createClient(SIM_URL, SIM_ANON_KEY, { auth: { storage, storageKey: 'sb-test-recover-enum', persistSession: true, autoRefreshToken: false, detectSessionInUrl: false, flowType: 'pkce' }, global: { fetch: fetchSpy } });
    const outcomes = [];
    for (const address of [EMAIL, EMAIL, 'inconnu@exemple.invalid', 'inconnu@exemple.invalid']) outcomes.push(await requestPasswordReset(client.auth, address, undefined));
    expect(outcomes).toEqual([null, null, null, null]);
    // Le service a bien refusé la seconde demande du compte existant (comportement reproduit).
    expect(statuses).toEqual([200, 429, 200, 200]);
  });
});

describe('V4.5 — nouveau mot de passe (réinitialisation ou changement)', () => {
  const auth = (update: () => Promise<{ data: unknown; error: unknown }>, signOut: () => Promise<{ error: unknown }> = async () => ({ error: null })) => ({
    updateUser: vi.fn(update),
    signOut: vi.fn(signOut),
  });

  it('succès → `updateUser({ password })`, PUIS révocation des autres sessions (`others`) ; null', async () => {
    const a = auth(async () => ({ data: { user: {} }, error: null }));
    expect(await setNewPassword({ auth: a as never }, 'nouveau-secret')).toBeNull();
    expect(a.updateUser).toHaveBeenCalledWith({ password: 'nouveau-secret' });
    expect(a.signOut).toHaveBeenCalledWith({ scope: 'others' });
    expect(a.updateUser.mock.invocationCallOrder[0]).toBeLessThan(a.signOut.mock.invocationCallOrder[0]);
  });

  it('refus du service (identique, trop faible, session révoquée) → message, aucune révocation tentée', async () => {
    for (const [error, key] of [
      [new AuthApiError('same', 422, 'same_password'), 'auth.err.samePassword'],
      [new AuthApiError('weak', 422, 'weak_password'), 'auth.err.weakPassword'],
      [new AuthApiError('gone', 403, 'session_not_found'), 'auth.err.sessionExpired'],
    ] as const) {
      const a = auth(async () => ({ data: { user: null }, error }));
      expect(await setNewPassword({ auth: a as never }, 'x')).toBe(key);
      expect(a.signOut).not.toHaveBeenCalled();
    }
  });

  it('réseau ou délai → message ; échec de la révocation des autres sessions : le changement reste acquis', async () => {
    expect(await setNewPassword({ auth: auth(async () => ({ data: { user: null }, error: new AuthRetryableFetchError('Failed to fetch', 0) })) as never }, 'x')).toBe('auth.err.network');
    expect(await setNewPassword({ auth: auth(never) as never, timeoutMs: 20 }, 'x')).toBe('auth.err.timeout');
    const a = auth(async () => ({ data: { user: {} }, error: null }), async () => ({ error: new AuthRetryableFetchError('Failed to fetch', 0) }));
    expect(await setNewPassword({ auth: a as never }, 'x')).toBeNull();
  });

  it('changement depuis « Compte » : mot de passe actuel vérifié AVANT tout changement', async () => {
    const ok = auth(async () => ({ data: { user: {} }, error: null }));
    const seen: string[] = [];
    const verify: PasswordVerifier = async (email, password) => (seen.push(`${email}|${password}`), password === 'actuel' ? 'valid' : 'invalid');
    expect(await changePassword({ auth: ok as never, verifyPassword: verify }, EMAIL, '', 'nouveau')).toBe('auth.err.passwordRequired');
    expect(await changePassword({ auth: ok as never, verifyPassword: verify }, EMAIL, 'faux', 'nouveau')).toBe('auth.err.currentPassword');
    expect(ok.updateUser).not.toHaveBeenCalled();
    expect(await changePassword({ auth: ok as never, verifyPassword: verify }, EMAIL, 'actuel', 'nouveau')).toBeNull();
    expect(ok.updateUser).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([`${EMAIL}|faux`, `${EMAIL}|actuel`]);
  });

  it('vérification impossible (réseau, limite) ou en exception → rien n’est changé, message', async () => {
    const a = auth(async () => ({ data: { user: {} }, error: null }));
    expect(await changePassword({ auth: a as never, verifyPassword: async () => ({ error: 'auth.err.rateLimit' }) }, EMAIL, 'actuel', 'n')).toBe('auth.err.rateLimit');
    expect(await changePassword({ auth: a as never, verifyPassword: async () => Promise.reject(new AuthRetryableFetchError('Failed to fetch', 0)) }, EMAIL, 'actuel', 'n')).toBe('auth.err.network');
    expect(a.updateUser).not.toHaveBeenCalled();
  });
});

describe('V4.5 — vérificateur du mot de passe actuel (client jetable)', () => {
  it('identifiants acceptés → `valid`, session de vérification aussitôt révoquée (`local`) ; refusés → `invalid` ; autre erreur → message', async () => {
    const calls: string[] = [];
    const make = (r: () => Promise<{ data: unknown; error: unknown }>) => () => ({
      signInWithPassword: async () => (calls.push('signIn'), r()),
      signOut: async (o?: { scope?: string }) => (calls.push(`signOut:${o?.scope}`), { error: null }),
    });
    expect(await createPasswordVerifier(make(async () => ({ data: { session: {} }, error: null })) as never)(EMAIL, 'x')).toBe('valid');
    expect(calls).toEqual(['signIn', 'signOut:local']);
    calls.length = 0;
    expect(await createPasswordVerifier(make(async () => ({ data: {}, error: new AuthApiError('Invalid login credentials', 400, 'invalid_credentials') })) as never)(EMAIL, 'x')).toBe('invalid');
    expect(calls).toEqual(['signIn']);
    expect(await createPasswordVerifier(make(async () => ({ data: {}, error: new AuthApiError('rate', 429, 'over_request_rate_limit') })) as never)(EMAIL, 'x')).toEqual({ error: 'auth.err.rateLimit' });
    expect(await createPasswordVerifier(make(async () => ({ data: {}, error: new AuthRetryableFetchError('Failed to fetch', 0) })) as never)(EMAIL, 'x')).toEqual({ error: 'auth.err.network' });
    expect(await createPasswordVerifier(make(never) as never, 20)(EMAIL, 'x')).toEqual({ error: 'auth.err.timeout' });
  });

  it('client jetable : stockage en mémoire, clé distincte, ni persistance, ni renouvellement, ni lecture de l’adresse ; un client par vérification', async () => {
    const created: unknown[][] = [];
    const fake = ((...args: unknown[]) => {
      created.push(args);
      return { auth: { signInWithPassword: async () => ({ data: {}, error: new AuthApiError('Invalid login credentials', 400, 'invalid_credentials') }), signOut: async () => ({ error: null }) } };
    }) as unknown as typeof createClient;
    const verify = passwordVerifierFor(SIM_URL, SIM_ANON_KEY, fake);
    await verify(EMAIL, 'a');
    await verify(EMAIL, 'b');
    expect(created).toHaveLength(2);
    const [url, key, options] = created[0] as [string, string, { auth: Record<string, unknown> }];
    expect([url, key]).toEqual([SIM_URL, SIM_ANON_KEY]);
    expect(options.auth).toMatchObject({ persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: PASSWORD_CHECK_STORAGE_KEY });
    expect(options.auth.storage).not.toBe(globalThis.localStorage);
    expect((created[1] as [string, string, { auth: { storage: unknown } }])[2].auth.storage).not.toBe(options.auth.storage);
  });

  it('vrai SDK : la session de l’APPLICATION n’est ni lue ni modifiée ; la session de vérification est révoquée seule (`scope=local`)', async () => {
    const sim = postgrestSimulator(new MemoryTransport());
    const uid = randomUUID();
    sim.passwords.set(EMAIL, { uid, password: 'mot-de-passe-actuel' });
    const app = simClient(sim.fetch, { uid });
    const before = JSON.stringify((await app.auth.getSession()).data.session);
    const verify = passwordVerifierFor(SIM_URL, SIM_ANON_KEY, ((u: string, k: string, o: object) => createClient(u, k, { ...o, global: { fetch: sim.fetch } })) as never);
    expect(await verify(EMAIL, 'mauvais')).toBe('invalid');
    expect(await verify(EMAIL, 'mot-de-passe-actuel')).toBe('valid');
    expect(JSON.stringify((await app.auth.getSession()).data.session)).toBe(before);
    const logouts = sim.requests.filter((r) => r.path === '/auth/v1/logout');
    expect(logouts).toHaveLength(1);
    expect(new URLSearchParams(logouts[0].query).get('scope')).toBe('local');
    expect(sim.revokedSessions.has(uid)).toBe(false);
    // Le mot de passe n'apparaît que dans les deux demandes de connexion.
    expect(sim.requests.filter((r) => JSON.stringify(r.body ?? '').includes('mot-de-passe-actuel')).map((r) => r.path)).toEqual(['/auth/v1/token']);
  });

  it('vrai SDK, de bout en bout : changement (vérifié, `PUT /user`, `logout?scope=others`) ; ancien mot de passe refusé, nouveau accepté', async () => {
    const sim = postgrestSimulator(new MemoryTransport());
    const uid = randomUUID();
    sim.passwords.set(EMAIL, { uid, password: 'ancien-secret' });
    const app = simClient(sim.fetch, { uid });
    const verifyPassword = passwordVerifierFor(SIM_URL, SIM_ANON_KEY, ((u: string, k: string, o: object) => createClient(u, k, { ...o, global: { fetch: sim.fetch } })) as never);
    expect(await changePassword({ auth: app.auth, verifyPassword }, EMAIL, 'ancien-secret', 'ancien-secret')).toBe('auth.err.samePassword');
    expect(await changePassword({ auth: app.auth, verifyPassword }, EMAIL, 'ancien-secret', 'court')).toBe('auth.err.weakPassword');
    expect(await changePassword({ auth: app.auth, verifyPassword }, EMAIL, 'ancien-secret', 'nouveau-secret')).toBeNull();
    expect(sim.passwordUpdates).toEqual([uid]);
    const scopes = sim.requests.filter((r) => r.path === '/auth/v1/logout').map((r) => new URLSearchParams(r.query).get('scope'));
    expect(scopes.at(-1)).toBe('others');
    expect(await verifyPassword(EMAIL, 'ancien-secret')).toBe('invalid');
    expect(await verifyPassword(EMAIL, 'nouveau-secret')).toBe('valid');
    // Session de l'application conservée (même utilisateur).
    expect((await app.auth.getSession()).data.session?.user.id).toBe(uid);
  });
});
