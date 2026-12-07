/**
 * V4.4 — espace hors ligne de démarrage : isolement (item 9) et lecture seule (items 7, 8).
 *
 * Isolement vérifié de deux façons complémentaires :
 *  - STRUCTURE : le graphe des imports (valeurs, hors `import type`) de `offlineWorkspace.ts`
 *    n'atteint ni `CloudRepository`, ni `HttpTransport`, ni `CloudStorage`, ni `CloudSync`, ni la
 *    source HTTP, ni le SDK Supabase ;
 *  - EXÉCUTION : l'espace lit le cache chargé par le cycle réel, sans aucun transport ni source
 *    (aucun appel possible), et refuse toute écriture sans toucher au cache.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { REPOSITORY_METHODS } from '../contracts';
import { createCloudDataPort } from './cloudLoadCycle';
import { MemoryTransport } from './MemoryTransport';
import { CloudOfflineError, READ_METHODS, openOfflineWorkspace } from './offlineWorkspace';
import { seed } from '@/test/cloudData';

const SRC = resolve('src');

/** Imports de VALEUR d'un module (les `import type` sont effacés à la compilation). */
function valueImports(file: string): string[] {
  const code = readFileSync(file, 'utf8');
  const out: string[] = [];
  const re = /^\s*(import|export)\s+(?!type\s)([^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;
  for (const m of code.matchAll(re)) {
    const clause = m[2] ?? '';
    // `import { type A, type B } from` : uniquement des types.
    const names = clause.match(/\{([^}]*)\}/)?.[1];
    if (names && names.split(',').every((n) => !n.trim() || n.trim().startsWith('type '))) continue;
    out.push(m[3]);
  }
  return out;
}

function resolveModule(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = join(SRC, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else return `npm:${spec}`;
  for (const ext of ['.ts', '.tsx', '/index.ts']) if (existsSync(base + ext)) return base + ext;
  return null;
}

function graph(entry: string): Set<string> {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    if (f.startsWith('npm:')) continue;
    for (const spec of valueImports(f)) {
      const r = resolveModule(f, spec);
      if (r) stack.push(r);
    }
  }
  return seen;
}

describe('V4.4 item 9 — isolement structurel de l’espace hors ligne', () => {
  const reached = [...graph(join(SRC, 'data/cloud/offlineWorkspace.ts'))].map((f) => (f.startsWith('npm:') ? f : f.slice(SRC.length + 1)));
  it.each(['data/cloud/CloudRepository.ts', 'data/cloud/HttpTransport.ts', 'data/cloud/HttpReadSource.ts', 'data/cloud/CloudStorage.ts', 'data/cloud/CloudSync.ts', 'data/cloud/cloudWorkspace.ts', 'npm:@supabase/supabase-js'])('n’atteint pas %s', (mod) => {
    expect(reached).not.toContain(mod);
  });
  it('le scanner voit bien les imports de valeur (contrôle du contrôle)', () => {
    expect(reached).toContain('data/cloud/CloudCacheDB.ts');
    expect(reached).toContain('data/cloud/CloudSnapshotReader.ts');
    const online = [...graph(join(SRC, 'data/cloud/cloudWorkspace.ts'))].map((f) => f.slice(SRC.length + 1));
    expect(online).toContain('data/cloud/CloudRepository.ts');
  });
});

describe('V4.4 items 7-8 — lecture seule, sans réseau', () => {
  async function opened() {
    const server = new MemoryTransport();
    const uid = randomUUID();
    await seed(server, uid);
    const factory = new IDBFactory();
    await createCloudDataPort({ source: server.readSource(uid), indexedDB: factory, IDBKeyRange }).load(uid, { isCurrent: () => true });
    return { server, uid, space: openOfflineWorkspace(uid, { indexedDB: factory, IDBKeyRange }) };
  }

  it('lectures : instantané, paramètres, usage d’une catégorie, export — depuis le cache', async () => {
    const { server, uid, space } = await opened();
    const snap = await space.reader.snapshot();
    expect(snap?.accounts.length).toBe(server.rows(uid, 'accounts').length);
    expect((await space.repo.snapshot())?.transactions.length).toBe(server.rows(uid, 'transactions').length);
    expect(await space.repo.getSettings()).toMatchObject({ userId: uid });
    expect(typeof (await space.repo.categoryUsage(snap!.categories[0].id))).toBe('number');
    expect((await space.repo.exportBackup()).data.transactions.length).toBe(server.rows(uid, 'transactions').length);
    space.close();
  });

  it('toute autre méthode du contrat → CloudOfflineError ; cache inchangé', async () => {
    const { space } = await opened();
    const before = JSON.stringify(await space.repo.exportBackup().then((b) => b.data));
    const writes = REPOSITORY_METHODS.filter((m) => !READ_METHODS.has(m));
    expect(writes.length).toBeGreaterThan(20);
    for (const m of writes) {
      await expect((space.repo as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>)[m]({}), m).rejects.toBeInstanceOf(CloudOfflineError);
    }
    expect(JSON.stringify(await space.repo.exportBackup().then((b) => b.data))).toBe(before);
    space.close();
  });

  it('aucune vue « versions de référence », aucun symbole exposé', async () => {
    const { space } = await opened();
    for (const s of Object.getOwnPropertySymbols(Object.getPrototypeOf(space.repo) ?? {})) expect((space.repo as unknown as Record<symbol, unknown>)[s]).toBeUndefined();
    expect((space.repo as unknown as Record<string, unknown>).userId).toBeUndefined();
    space.close();
  });
});
