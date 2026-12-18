import preact from '@preact/preset-vite';
import { defineConfig } from 'vite';
import { resolve } from 'node:path';

const api = process.env.TQ_API ?? 'http://localhost:8787';

export default defineConfig({
  plugins: [preact()],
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
