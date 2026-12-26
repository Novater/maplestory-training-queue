/// <reference lib="webworker" />
// The EXP reader on its own background thread: the page hands it a picture of part of the game
// window, and it does the pixel copying and reading, so the overlay never stutters while it works.
// It also keeps the learned digit shapes (the page saves them, since this thread has no storage).

import * as R from './exp_read';
import {findMinimap} from './map_find';
import {findParty} from './party_find';
import type {ReaderReply, ReaderRequest} from './exp_reader';

declare const self: DedicatedWorkerGlobalScope;

let memory: Record<string, string | null> = {};
R.useStore({
  get: k => memory[k] ?? null,
  set: (k, v) => {
    memory[k] = v;
    post({t: 'store', k, v});
  },
});

let canvas: OffscreenCanvas | null = null;
let mapCanvas: OffscreenCanvas | null = null;
const post = (m: ReaderReply, transfer: Transferable[] = []) =>
  self.postMessage(m, transfer);
/** Shapes to send to the server, and the reader's state after each step. */
const extras = () => ({
  share: R.takeGlyphsToShare(),
  wrong: R.takeWrongToReport(),
  digits: R.levelDigitCount(),
});

self.onmessage = async (event: MessageEvent<ReaderRequest>) => {
  const request = event.data;
  switch (request.t) {
    case 'init':
      memory = request.store;
      R.useStore({
        get: k => memory[k] ?? null,
        set: (k, v) => {
          memory[k] = v;
          post({t: 'store', k, v});
        },
      });
      post({t: 'ready'});
      break;
    case 'shared':
      R.addSharedGlyphs(request.g);
      break;
    case 'learn':
      R.learnLevel(request.lv);
      post({t: 'state', ...extras()});
      break;
    case 'correct':
      R.correctLevel(request.lv);
      post({t: 'state', ...extras()});
      break;
    case 'teach':
      post({
        t: 'teach',
        id: request.id,
        ok: R.teachLevel(request.lv),
        ...extras(),
      });
      break;
    case 'strip': {
      // The exact pixels last read, for a problem report.
      const bitmap = canvas ? await createImageBitmap(canvas) : null;
      post({t: 'strip', id: request.id, bmp: bitmap}, bitmap ? [bitmap] : []);
      break;
    }
    case 'map': {
      // The whole window, to find the minimap's title (every few seconds).
      const {bmp, hint, id} = request;
      if (
        !mapCanvas ||
        mapCanvas.width !== bmp.width ||
        mapCanvas.height !== bmp.height
      )
        mapCanvas = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = mapCanvas.getContext('2d', {willReadFrequently: true});
      if (!ctx) {
        bmp.close();
        post({t: 'map', id, cut: null});
        break;
      }
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      const cut = findMinimap(
        ctx.getImageData(0, 0, mapCanvas.width, mapCanvas.height),
        hint,
      );
      post({t: 'map', id, cut}, cut ? [cut.bin.buffer] : []);
      break;
    }
    case 'party': {
      // The whole window, to find the party's HP bars (every few seconds).
      const {bmp, hint, id} = request;
      if (
        !mapCanvas ||
        mapCanvas.width !== bmp.width ||
        mapCanvas.height !== bmp.height
      )
        mapCanvas = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = mapCanvas.getContext('2d', {willReadFrequently: true});
      if (!ctx) {
        bmp.close();
        post({t: 'party', id, cut: null});
        break;
      }
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      const cut = findParty(
        ctx.getImageData(0, 0, mapCanvas.width, mapCanvas.height),
        hint,
      );
      post({t: 'party', id, cut}, cut ? cut.rows.map(r => r.bin.buffer) : []);
      break;
    }
    case 'read': {
      const {bmp, hint, id} = request;
      const width = bmp.width;
      const height = bmp.height;
      if (!canvas || canvas.width !== width || canvas.height !== height)
        canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d', {willReadFrequently: true});
      if (!ctx) {
        bmp.close();
        post({
          t: 'read',
          id,
          r: null,
          why: 'no canvas',
          info: {},
          stats: {bright: 0, hash: ''},
          ...extras(),
        });
        break;
      }
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      const image = ctx.getImageData(0, 0, width, height);
      const result = R.readBar(image, hint);
      post({
        t: 'read',
        id,
        r: result,
        why: R.rejectReason,
        info: {...R.lastInfo},
        stats: R.frameStats(image.data, width * height),
        ...extras(),
      });
      break;
    }
  }
};
