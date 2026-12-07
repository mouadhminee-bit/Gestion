/**
 * Coquille de l'application hors ligne (V4.4, décision V4.0 A : démarrage hors ligne en lecture
 * seule). Sans elle, un vrai navigateur sans réseau ne peut pas charger l'application elle-même :
 * le contrôle d'accès hors ligne (`offlineAccess.ts`) ne serait jamais atteint.
 *
 * Périmètre strict :
 *  - **builds Cloud uniquement** : le script n'est produit que si `VITE_DATA_BACKEND=supabase`
 *    (greffon de `vite.config.ts`) et il n'est enregistré que par `CloudApp`, jamais chargé en mode
 *    local ; la production Netlify (mode local, plan directeur § 9) n'est pas concernée ;
 *  - **fichiers statiques de la même origine seulement** (coquille et fichiers versionnés du
 *    build) : aucune requête vers l'API Supabase n'est interceptée ni mise en cache ; aucune donnée
 *    d'utilisateur dans ce cache (les données restent dans `nexora-cache-<uid>`, IndexedDB) ;
 *  - navigation : **réseau d'abord**, coquille en cache seulement si le réseau échoue (une version
 *    en ligne est toujours servie fraîche) ; fichiers du build : cache d'abord (noms versionnés) ;
 *  - cycle de vie standard : une nouvelle version s'active quand plus aucun onglet n'utilise
 *    l'ancienne (aucun `skipWaiting`), puis supprime les anciens caches de coquille.
 */

/** Préfixe des caches de coquille (aucun autre cache n'est touché). */
export const APP_SHELL_CACHE_PREFIX = 'nexora-shell-';

/** Nom du script, à la racine du site (portée : tout le site). */
export const APP_SHELL_WORKER_FILE = 'sw.js';

/**
 * Source du script du service worker, autonome (aucune dépendance) : `files` = chemins absolus
 * des fichiers à conserver (coquille `/index.html` comprise), `version` = empreinte du build.
 */
export function appShellWorkerSource({ version, files }: { version: string; files: readonly string[] }): string {
  const list = [...new Set(files)].sort();
  if (!list.includes('/index.html')) throw new Error('coquille absente de la liste (/index.html)');
  if (!/^[0-9a-f]{8,64}$/.test(version)) throw new Error('version de build invalide');
  return `'use strict';
// NEXORA — coquille hors ligne (V4.4). Généré au build ; ne pas modifier.
const CACHE = ${JSON.stringify(APP_SHELL_CACHE_PREFIX + version)};
const PREFIX = ${JSON.stringify(APP_SHELL_CACHE_PREFIX)};
const FILES = ${JSON.stringify(list)};
const KNOWN = new Set(FILES);
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)))),
  );
});
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.open(CACHE).then((cache) => cache.match('/index.html')).then((r) => r || Response.error())),
    );
    return;
  }
  if (!KNOWN.has(url.pathname)) return;
  event.respondWith(caches.open(CACHE).then((cache) => cache.match(url.pathname)).then((r) => r || fetch(request)));
});
`;
}

/** Environnement d'enregistrement (injectable pour les tests). */
export interface AppShellWorkerHost {
  readonly serviceWorker?: { register(url: string, options?: { scope?: string }): Promise<unknown> };
}

/**
 * Enregistre la coquille hors ligne : seulement dans un build de production (`enabled`), si le
 * navigateur le permet. Un échec n'a aucune autre conséquence que l'absence de démarrage hors
 * ligne à froid (jamais bloquant, jamais affiché).
 */
export async function registerAppShellWorker(host: AppShellWorkerHost | undefined, enabled: boolean): Promise<'registered' | 'disabled' | 'unsupported' | 'failed'> {
  if (!enabled) return 'disabled';
  if (!host?.serviceWorker) return 'unsupported';
  try {
    await host.serviceWorker.register(`/${APP_SHELL_WORKER_FILE}`, { scope: '/' });
    return 'registered';
  } catch {
    return 'failed';
  }
}
