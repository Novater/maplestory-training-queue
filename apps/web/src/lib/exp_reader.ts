// The EXP reader as the rest of the app uses it. Where the browser allows, the reading runs on a
// background thread (exp_read_worker.ts), so a slow read can never make the overlay stutter; the
// page only grabs the part of the frame to read and hands it over. Elsewhere (older browsers, or
// if the thread fails to start) it reads here, on the page, like before.

import type {RawRead} from '@tq/protocol';
import * as R from './exp_read';
import {findMinimap, type MapCut} from './map_find';
import type {PartyCut} from './party_find';

type Stats = {bright: number; hash: string};
type Extras = {
  share: Array<{digit: string; shape: string[]}>;
  wrong: Array<{digit: string; shape: string[]}>;
  digits: number;
};
export type ReaderRequest =
  | {t: 'init'; store: Record<string, string | null>}
  | {t: 'shared'; g: Record<string, string[][]>}
  | {t: 'learn'; lv: number}
  | {t: 'correct'; lv: number}
  | {t: 'teach'; id: number; lv: number}
  | {t: 'strip'; id: number}
  | {t: 'read'; id: number; bmp: ImageBitmap; hint: R.BarSpot | null}
  | {t: 'map'; id: number; bmp: ImageBitmap; hint: MapCut['at'] | null}
  | {t: 'party'; id: number; bmp: ImageBitmap; hint: PartyCut['at'] | null};
export type ReaderReply =
  | {t: 'ready'}
  | {t: 'store'; k: string; v: string}
  | ({t: 'state'} & Extras)
  | ({t: 'teach'; id: number; ok: boolean} & Extras)
  | {t: 'strip'; id: number; bmp: ImageBitmap | null}
  | {t: 'map'; id: number; cut: MapCut | null}
  | {t: 'party'; id: number; cut: PartyCut | null}
  | ({
      t: 'read';
      id: number;
      r: {read: RawRead; spot: R.BarSpot} | null;
      why: string;
      info: typeof R.lastInfo;
      stats: Stats;
    } & Extras);

export interface ReadResult {
  r: {read: RawRead; spot: R.BarSpot} | null;
  why: string;
  stats: Stats;
}

let worker: Worker | null = null;
let failed = false;
let sequence = 0;
const waiting = new Map<number, (m: ReaderReply) => void>();
/** Mirrors of the reader's state on the thread, for the parts of the app that ask synchronously. */
export const lastInfo: typeof R.lastInfo = {};
let digits = 0;
let lastFailure = '';
const toShare: Extras['share'] = [];
const toReport: Extras['wrong'] = [];

/** Whether reading happens on the background thread (for problem reports). */
export const onThread = () => !!worker;

function take(x: Extras) {
  toShare.push(...x.share);
  toReport.push(...x.wrong);
  digits = x.digits;
}

/** Start the background thread if this browser has what it needs; otherwise read on the page. */
function thread(): Worker | null {
  if (worker || failed) return worker;
  try {
    if (
      typeof OffscreenCanvas === 'undefined' ||
      typeof createImageBitmap === 'undefined' ||
      typeof Worker === 'undefined'
    )
      throw new Error('no OffscreenCanvas');
    const newWorker = new Worker(
      new URL('./exp_read_worker.ts', import.meta.url),
      {
        type: 'module',
      },
    );
    const store: Record<string, string | null> = {};
    for (const key of [R.LEARN_KEY, R.BAD_KEY])
      try {
        store[key] = localStorage.getItem(key);
      } catch {
        /* private mode */
      }
    newWorker.onmessage = (event: MessageEvent<ReaderReply>) => {
      const reply = event.data;
      if (reply.t === 'store') {
        try {
          localStorage.setItem(reply.k, reply.v);
        } catch {
          /* private mode */
        }
        return;
      }
      if (reply.t === 'state') {
        take(reply);
        return;
      }
      if ('id' in reply) {
        const f = waiting.get(reply.id);
        waiting.delete(reply.id);
        f?.(reply);
      }
    };
    // If the thread breaks, fall back to reading on the page from the next read on.
    newWorker.onerror = () => {
      failed = true;
      worker = null;
      for (const waiter of waiting.values())
        waiter({
          t: 'read',
          id: -1,
          r: null,
          why: 'reader thread stopped',
          info: {},
          stats: {bright: 0, hash: ''},
          share: [],
          wrong: [],
          digits,
        });
      waiting.clear();
    };
    newWorker.postMessage({t: 'init', store} satisfies ReaderRequest);
    worker = newWorker;
  } catch {
    failed = true;
  }
  return worker;
}

function askWorker(
  m: ReaderRequest,
  transfer: Transferable[] = [],
): Promise<ReaderReply> {
  return new Promise(resolve => {
    waiting.set((m as {id: number}).id, resolve);
    worker!.postMessage(m, transfer);
  });
}

let pageCanvas: HTMLCanvasElement | null = null;

/** Read rows y0..y0+h of the shared window (full width). */
export async function readFrame(
  video: HTMLVideoElement,
  y0: number,
  height: number,
  hint: R.BarSpot | null,
): Promise<ReadResult> {
  const width = video.videoWidth;
  const activeWorker = thread();
  if (activeWorker) {
    const bitmap = await createImageBitmap(video, 0, y0, width, height);
    const reply = await askWorker(
      {t: 'read', id: ++sequence, bmp: bitmap, hint},
      [bitmap],
    );
    if (reply.t === 'read' && reply.id !== -1) {
      take(reply);
      Object.assign(lastInfo, reply.info);
      lastFailure = reply.why;
      return {r: reply.r, why: reply.why, stats: reply.stats};
    }
    // The thread stopped mid-read: read this one here.
  }
  const canvas = (pageCanvas ??= document.createElement('canvas'));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) return {r: null, why: 'no canvas', stats: {bright: 0, hash: ''}};
  ctx.drawImage(video, 0, y0, width, height, 0, 0, width, height);
  const image = ctx.getImageData(0, 0, width, height);
  const r = R.readBar(image, hint);
  Object.assign(lastInfo, R.lastInfo);
  lastFailure = R.rejectReason;
  digits = R.levelDigitCount();
  take({share: R.takeGlyphsToShare(), wrong: R.takeWrongToReport(), digits});
  return {r, why: lastFailure, stats: R.frameStats(image.data, width * height)};
}

let mapPageCanvas: HTMLCanvasElement | null = null;
/**
 * The minimap's title cut out of the window (see map_find.ts), or null if it isn't showing. With
 * `hint` (where it was last time) only that corner of the window is grabbed, which is cheap enough
 * to do every second; `whole` looks at the whole window.
 */
export async function readMapCut(
  video: HTMLVideoElement,
  hint: MapCut['at'] | null,
  whole = !hint,
): Promise<MapCut | null> {
  const width = video.videoWidth,
    height = video.videoHeight;
  if (!width || !height) return null;
  // The corner around the WORLD button: the title bar runs left of it, the name panel below.
  let x = 0,
    y = 0,
    cropWidth = width,
    cropHeight = height;
  if (!whole && hint) {
    x = Math.max(0, Math.round(hint.x - hint.h * 40));
    y = Math.max(0, Math.round(hint.y - hint.h * 2));
    cropWidth = Math.min(width, Math.round(hint.x + hint.w + hint.h * 3)) - x;
    cropHeight = Math.min(height, Math.round(hint.y + hint.h * 12)) - y;
    if (cropWidth < 8 || cropHeight < 8) {
      x = 0;
      y = 0;
      cropWidth = width;
      cropHeight = height;
    }
  }
  const relative = (c: MapCut | null) =>
    c ? {...c, at: {...c.at, x: c.at.x + x, y: c.at.y + y}} : null;
  const local = hint ? {...hint, x: hint.x - x, y: hint.y - y} : null;
  const activeWorker = thread();
  if (activeWorker) {
    const bitmap = await createImageBitmap(video, x, y, cropWidth, cropHeight);
    const m = await askWorker(
      {t: 'map', id: ++sequence, bmp: bitmap, hint: local},
      [bitmap],
    );
    if (m.t === 'map' && m.id !== -1) return relative(m.cut);
  }
  const canvas = (mapPageCanvas ??= document.createElement('canvas'));
  if (canvas.width !== cropWidth || canvas.height !== cropHeight) {
    canvas.width = cropWidth;
    canvas.height = cropHeight;
  }
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) return null;
  ctx.drawImage(
    video,
    x,
    y,
    cropWidth,
    cropHeight,
    0,
    0,
    cropWidth,
    cropHeight,
  );
  return relative(
    findMinimap(ctx.getImageData(0, 0, cropWidth, cropHeight), local),
  );
}

/**
 * The party panel's names cut out of the whole window (see party_find.ts), or null if it isn't
 * showing. Only on the background thread: party logs are a nice extra, not worth slowing the page.
 */
export async function readPartyCut(
  video: HTMLVideoElement,
  hint: PartyCut['at'] | null,
): Promise<PartyCut | null> {
  if (!video.videoWidth || !video.videoHeight || !thread()) return null;
  const bitmap = await createImageBitmap(video);
  const m = await askWorker({t: 'party', id: ++sequence, bmp: bitmap, hint}, [
    bitmap,
  ]);
  return m.t === 'party' && m.id !== -1 ? m.cut : null;
}

let lumCanvas: HTMLCanvasElement | null = null;
/** How bright the whole window is, 0..255, from a tiny copy (to see the game fade to black between maps). */
export function frameBrightness(video: HTMLVideoElement): number | null {
  if (!video.videoWidth) return null;
  const canvas = (lumCanvas ??= document.createElement('canvas'));
  canvas.width = 32;
  canvas.height = 18;
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, 32, 18);
  const d = ctx.getImageData(0, 0, 32, 18).data;
  let s = 0;
  for (let i = 0; i < d.length; i += 4)
    s += d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  return s / (d.length / 4);
}

/** The exact pixels last read (for a problem report), or null. */
export async function lastStrip(): Promise<CanvasImageSource | null> {
  if (worker) {
    const m = await askWorker({t: 'strip', id: ++sequence});
    return m.t === 'strip' ? m.bmp : null;
  }
  return pageCanvas;
}

export const readerWhy = () => lastFailure;
/** How many level digits the last picture had (0 when the level boxes weren't found). */
export const levelDigitCount = () => digits;
export const takeGlyphsToShare = () => toShare.splice(0, 3);
export const takeWrongToReport = () => toReport.splice(0, 3);

export function addSharedGlyphs(g: Record<string, string[][]>) {
  if (thread()) worker!.postMessage({t: 'shared', g} satisfies ReaderRequest);
  else R.addSharedGlyphs(g);
}
/** The server confirmed this level for the last reading: learn digit shapes we didn't know. */
export function learnLevel(level: number) {
  if (worker)
    worker.postMessage({t: 'learn', lv: level} satisfies ReaderRequest);
  else {
    R.learnLevel(level);
    digits = R.levelDigitCount();
    toShare.push(...R.takeGlyphsToShare());
  }
}
/** The player says the level read is wrong: relearn the digits from their answer. */
export function correctLevel(level: number) {
  if (worker)
    worker.postMessage({t: 'correct', lv: level} satisfies ReaderRequest);
  else {
    R.correctLevel(level);
    toShare.push(...R.takeGlyphsToShare());
    toReport.push(...R.takeWrongToReport());
  }
}
/** The player typed their level: learn unknown digits if it agrees with the ones we can read. */
export async function teachLevel(level: number): Promise<boolean> {
  if (worker) {
    const m = await askWorker({t: 'teach', id: ++sequence, lv: level});
    if (m.t === 'teach') {
      take(m);
      return m.ok;
    }
    return false;
  }
  const ok = R.teachLevel(level);
  toShare.push(...R.takeGlyphsToShare());
  return ok;
}
