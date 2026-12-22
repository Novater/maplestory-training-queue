import preact from '@preact/preset-vite';
import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'node:path';

const api = process.env.TQ_API ?? 'http://localhost:8787';
// Each build gets an id. It's baked into the app and written to /version.json, so a page or
// overlay left open can tell when a newer version has gone live (see src/lib/version.ts).
const build = process.env.WORKERS_CI_COMMIT_SHA?.slice(0, 12) || new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const versionFile: Plugin = {
  name: 'version-file',
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ v: build }) }); },
};

export default defineConfig({
  plugins: [preact(), versionFile],
  define: { __BUILD__: JSON.stringify(build) },
  css: {
    preprocessorOptions: {
      scss: { loadPaths: [resolve(__dirname, '../../node_modules')], quietDeps: true, silenceDeprecations: ['import', 'global-builtin', 'color-functions', 'legacy-js-api'] },
    },
  },
  build: {
    target: 'es2022',
    cssMinify: true,
    rollupOptions: {
      input: { web: resolve(__dirname, 'index.html'), overlay: resolve(__dirname, 'overlay.html') },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': api,
      '/auth': api,
      '/ws': { target: api.replace('http', 'ws'), ws: true },
    },
  },
  test: { environment: 'happy-dom' },
});
