import preact from '@preact/preset-vite';
import {defineConfig, type Plugin} from 'vite';
import {resolve, dirname} from 'node:path';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';

const api = process.env.TQ_API ?? 'http://localhost:8787';
// Each build gets an id. It's baked into the app and written to /version.json, so a page or
// overlay left open can tell when a newer version has gone live (see src/lib/version.ts).
const build =
  process.env.WORKERS_CI_COMMIT_SHA?.slice(0, 12) ||
  new Date().toISOString().replace(/\D/g, '').slice(0, 14);
const versionFile: Plugin = {
  name: 'version-file',
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'version.json',
      source: JSON.stringify({v: build}),
    });
  },
};

// The map reader's text engine (Tesseract, Apache-2.0), served from our own site under /ocr/: its
// script, its thread, the engine itself (the browser picks the fastest one it can run) and the
// English data. Downloaded by an overlay only when it first looks for the map.
const req = createRequire(import.meta.url);
const tjs = dirname(req.resolve('tesseract.js/package.json'));
const core = dirname(
  createRequire(resolve(tjs, 'package.json')).resolve(
    'tesseract.js-core/package.json',
  ),
);
const eng = dirname(req.resolve('@tesseract.js-data/eng/package.json'));
const ocrFiles: Record<string, string> = {
  'tesseract.min.js': resolve(tjs, 'dist/tesseract.min.js'),
  'worker.min.js': resolve(tjs, 'dist/worker.min.js'),
  'eng.traineddata.gz': resolve(eng, '4.0.0_best_int/eng.traineddata.gz'),
  ...Object.fromEntries(
    [
      'tesseract-core-lstm.wasm.js',
      'tesseract-core-simd-lstm.wasm.js',
      'tesseract-core-relaxedsimd-lstm.wasm.js',
    ].map(f => [f, resolve(core, f)]),
  ),
};
const ocr: Plugin = {
  name: 'ocr-files',
  generateBundle() {
    for (const [f, src] of Object.entries(ocrFiles))
      this.emitFile({
        type: 'asset',
        fileName: `ocr/${f}`,
        source: readFileSync(src),
      });
  },
  configureServer(server) {
    server.middlewares.use((rq, rs, next) => {
      const f = rq.url?.startsWith('/ocr/')
        ? ocrFiles[rq.url.slice(5).split('?')[0]]
        : undefined;
      if (!f) return next();
      rs.setHeader(
        'content-type',
        f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream',
      );
      rs.end(readFileSync(f));
    });
  },
};

export default defineConfig({
  plugins: [preact(), versionFile, ocr],
  define: {__BUILD__: JSON.stringify(build)},
  css: {
    preprocessorOptions: {
      scss: {
        loadPaths: [resolve(__dirname, '../../node_modules')],
        quietDeps: true,
        silenceDeprecations: [
          'import',
          'global-builtin',
          'color-functions',
          'legacy-js-api',
        ],
      },
    },
  },
  build: {
    target: 'es2022',
    cssMinify: true,
    rollupOptions: {
      input: {
        web: resolve(__dirname, 'index.html'),
        overlay: resolve(__dirname, 'overlay.html'),
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': api,
      '/auth': api,
      '/ws': {target: api.replace('http', 'ws'), ws: true},
    },
  },
  test: {environment: 'happy-dom'},
});
