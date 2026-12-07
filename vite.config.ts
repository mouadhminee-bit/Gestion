import { defineConfig, type Plugin } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { APP_SHELL_WORKER_FILE, appShellWorkerSource } from './src/data/cloud/appShellWorker';

/**
 * V4.4 (décision V4.0 A) : coquille hors ligne, produite pour les builds CLOUD uniquement
 * (`VITE_DATA_BACKEND=supabase`). Le build local (production Netlify) n'en contient aucune.
 */
function appShellWorker(enabled: boolean): Plugin {
  let publicDir = '';
  return {
    name: 'nexora-app-shell-worker',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      publicDir = config.publicDir;
    },
    generateBundle(_options, bundle) {
      if (!enabled) return;
      const built = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const extra = publicDir && existsSync(publicDir) ? readdirSync(publicDir).filter((f) => statSync(join(publicDir, f)).isFile()) : [];
      const files = [...new Set([...built, ...extra])].filter((f) => f !== APP_SHELL_WORKER_FILE).sort();
      const hash = createHash('sha256');
      for (const f of files) {
        hash.update(f);
        const item = bundle[f];
        if (item) hash.update(item.type === 'asset' ? item.source : item.code);
      }
      this.emitFile({ type: 'asset', fileName: APP_SHELL_WORKER_FILE, source: appShellWorkerSource({ version: hash.digest('hex').slice(0, 16), files: files.map((f) => `/${f}`) }) });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), appShellWorker(loadEnv(mode, process.cwd(), 'VITE_').VITE_DATA_BACKEND === 'supabase')],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          charts: ['recharts'],
          data: ['dexie', 'dexie-react-hooks'],
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    setupFiles: ['./src/test/setup.ts'],
  },
}));
