/**
 * V4.4 — constat de l'absence de réseau au démarrage (démarrage hors ligne immédiat) : une absence
 * n'est jamais supposée ; la requête de joignabilité n'envoie ni en-tête, ni jeton, ni cookie.
 */
import { describe, expect, it } from 'vitest';
import { createNetworkCheck, probeReachability, type Reachability } from './networkCheck';

describe('V4.4 — requête de joignabilité', () => {
  it('toute réponse → joignable ; échec réseau → injoignable ; autre erreur ou délai → rien de conclu', async () => {
    const calls: [string, RequestInit][] = [];
    const ok = (async (url: string, init: RequestInit) => (calls.push([url, init]), new Response(null, { status: 401 }))) as unknown as typeof fetch;
    expect(await probeReachability('https://projet.supabase.co', ok)).toBe('reachable');
    expect(calls[0][0]).toBe('https://projet.supabase.co/auth/v1/health');
    expect(calls[0][1]).toMatchObject({ method: 'GET', mode: 'no-cors', credentials: 'omit', cache: 'no-store' });
    expect(calls[0][1].headers).toBeUndefined();
    expect(calls[0][1].body).toBeUndefined();
    const down = (async () => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch;
    expect(await probeReachability('https://projet.supabase.co/', down)).toBe('unreachable');
    const odd = (async () => Promise.reject(new Error('autre'))) as unknown as typeof fetch;
    expect(await probeReachability('https://projet.supabase.co', odd)).toBe('unknown');
    const hang = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    expect(await probeReachability('https://projet.supabase.co', hang, 20)).toBe('unknown');
    expect(await probeReachability('pas une adresse', ok)).toBe('unknown');
  });
});

describe('V4.4 — constat de l’absence de réseau', () => {
  const instant = async () => {};

  it('navigateur hors ligne → constat immédiat, sans requête', async () => {
    let probes = 0;
    const check = createNetworkCheck({ isOffline: () => true, probe: async () => (probes++, 'reachable'), sleep: instant });
    expect(await check.unavailable()).toBe(true);
    expect(probes).toBe(0);
  });

  it('navigateur en ligne : requête seulement après le délai et si encore utile ; seul « injoignable » vaut constat', async () => {
    let result: Reachability = 'unreachable';
    let probes = 0;
    let t = 0;
    const check = createNetworkCheck({ isOffline: () => false, probe: async () => (probes++, result), sleep: async (ms) => void (t += ms), now: () => t, delayMs: 1500 });
    expect(await check.unavailable(() => false)).toBe(false); // démarrage abouti entre-temps : aucune requête
    expect(probes).toBe(0);
    expect(await check.unavailable()).toBe(true);
    expect(probes).toBe(1);
    expect(await check.unavailable()).toBe(true); // constat récent réutilisé (barrière après le démarrage)
    expect(probes).toBe(1);
    t += 2000;
    result = 'reachable';
    expect(await check.unavailable()).toBe(false);
    result = 'unknown';
    expect(await check.unavailable()).toBe(false);
    expect(probes).toBe(3);
  });

  it('requêtes simultanées partagées ; sans requête possible → jamais de constat en ligne', async () => {
    let probes = 0;
    let release!: (r: Reachability) => void;
    const check = createNetworkCheck({ isOffline: () => false, probe: () => (probes++, new Promise<Reachability>((r) => (release = r))), sleep: instant });
    const a = check.unavailable();
    const b = check.unavailable();
    await new Promise((r) => setTimeout(r, 0));
    release('unreachable');
    expect(await Promise.all([a, b])).toEqual([true, true]);
    expect(probes).toBe(1);
    expect(await createNetworkCheck({ isOffline: () => false, sleep: instant }).unavailable()).toBe(false);
  });
});
