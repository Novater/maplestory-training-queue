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
let seq = 0;
const waiting = new Map<number, (m: ReaderReply) => void>();
/** Mirrors of the reader's state on the thread, for the parts of the app that ask synchronously. */
export const lastInfo: typeof R.lastInfo = {};
let digits = 0;
let why = '';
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
    const w = new Worker(new URL('./exp_read_worker.ts', import.meta.url), {
      type: 'module',
    });
    const store: Record<string, string | null> = {};
    for (const k of [R.LEARN_KEY, R.BAD_KEY])
      try {
        store[k] = localStorage.getItem(k);
      } catch {
        /* private mode */
      }
    w.onmessage = (e: MessageEvent<ReaderReply>) => {
      const m = e.data;
      if (m.t === 'store') {
        try {
          localStorage.setItem(m.k, m.v);
        } catch {
          /* private mode */
        }
        return;
      }
      if (m.t === 'state') {
        take(m);
        return;
      }
      if ('id' in m) {
        const f = waiting.get(m.id);
        waiting.delete(m.id);
        f?.(m);
      }
    };
    // If the thread breaks, fall back to reading on the page from the next read on.
    w.onerror = () => {
      failed = true;
      worker = null;
      for (const f of waiting.values())
        f({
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
    w.postMessage({t: 'init', store} satisfies ReaderRequest);
    worker = w;
  } catch {
    failed = true;
  }
  return worker;
}

function ask(
  m: ReaderRequest,
  transfer: Transferable[] = [],
): Promise<ReaderReply> {
  return new Promise(res => {
    waiting.set((m as {id: number}).id, res);
    worker!.postMessage(m, transfer);
  });
}

let pageCanvas: HTMLCanvasElement | null = null;

/** Read rows y0..y0+h of the shared window (full width). */
export async function readFrame(
  video: HTMLVideoElement,
  y0: number,
  h: number,
  hint: R.BarSpot | null,
): Promise<ReadResult> {
  const W = video.videoWidth;
  const w = thread();
  if (w) {
    const bmp = await createImageBitmap(video, 0, y0, W, h);
    const m = await ask({t: 'read', id: ++seq, bmp, hint}, [bmp]);
    if (m.t === 'read' && m.id !== -1) {
      take(m);
      Object.assign(lastInfo, m.info);
      why = m.why;
      return {r: m.r, why: m.why, stats: m.stats};
    }
    // The thread stopped mid-read: read this one here.
  }
  const c = (pageCanvas ??= document.createElement('canvas'));
  if (c.width !== W || c.height !== h) {
    c.width = W;
    c.height = h;
  }
  const ctx = c.getContext('2d', {willReadFrequently: true});
  if (!ctx) return {r: null, why: 'no canvas', stats: {bright: 0, hash: ''}};
  ctx.drawImage(video, 0, y0, W, h, 0, 0, W, h);
  const img = ctx.getImageData(0, 0, W, h);
  const r = R.readBar(img, hint);
  Object.assign(lastInfo, R.lastInfo);
  why = R.why;
  digits = R.levelDigitCount();
  take({share: R.takeGlyphsToShare(), wrong: R.takeWrongToReport(), digits});
  return {r, why, stats: R.frameStats(img.data, W * h)};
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
  const W = video.videoWidth,
    H = video.videoHeight;
  if (!W || !H) return null;
  // The corner around the WORLD button: the title bar runs left of it, the name panel below.
  let x = 0,
    y = 0,
    w = W,
    h = H;
  if (!whole && hint) {
    x = Math.max(0, Math.round(hint.x - hint.h * 40));
    y = Math.max(0, Math.round(hint.y - hint.h * 2));
    w = Math.min(W, Math.round(hint.x + hint.w + hint.h * 3)) - x;
    h = Math.min(H, Math.round(hint.y + hint.h * 12)) - y;
    if (w < 8 || h < 8) {
      x = 0;
      y = 0;
      w = W;
      h = H;
    }
  }
  const rel = (c: MapCut | null) =>
    c ? {...c, at: {...c.at, x: c.at.x + x, y: c.at.y + y}} : null;
  const local = hint ? {...hint, x: hint.x - x, y: hint.y - y} : null;
  const t = thread();
  if (t) {
    const bmp = await createImageBitmap(video, x, y, w, h);
    const m = await ask({t: 'map', id: ++seq, bmp, hint: local}, [bmp]);
    if (m.t === 'map' && m.id !== -1) return rel(m.cut);
  }
  const c = (mapPageCanvas ??= document.createElement('canvas'));
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  const ctx = c.getContext('2d', {willReadFrequently: true});
  if (!ctx) return null;
  ctx.drawImage(video, x, y, w, h, 0, 0, w, h);
  return rel(findMinimap(ctx.getImageData(0, 0, w, h), local));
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
  const bmp = await createImageBitmap(video);
  const m = await ask({t: 'party', id: ++seq, bmp, hint}, [bmp]);
  return m.t === 'party' && m.id !== -1 ? m.cut : null;
}

let lumCanvas: HTMLCanvasElement | null = null;
/** How bright the whole window is, 0..255, from a tiny copy (to see the game fade to black between maps). */
export function frameBrightness(video: HTMLVideoElement): number | null {
  if (!video.videoWidth) return null;
  const c = (lumCanvas ??= document.createElement('canvas'));
  c.width = 32;
  c.height = 18;
  const ctx = c.getContext('2d', {willReadFrequently: true});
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
    const m = await ask({t: 'strip', id: ++seq});
    return m.t === 'strip' ? m.bmp : null;
  }
  return pageCanvas;
}

export const readerWhy = () => why;
/** How many level digits the last picture had (0 when the level boxes weren't found). */
export const levelDigitCount = () => digits;
export const takeGlyphsToShare = () => toShare.splice(0, 3);
export const takeWrongToReport = () => toReport.splice(0, 3);

export function addSharedGlyphs(g: Record<string, string[][]>) {
  if (thread()) worker!.postMessage({t: 'shared', g} satisfies ReaderRequest);
  else R.addSharedGlyphs(g);
}
/** The server confirmed this level for the last reading: learn digit shapes we didn't know. */
export function learnLevel(lv: number) {
  if (worker) worker.postMessage({t: 'learn', lv} satisfies ReaderRequest);
  else {
    R.learnLevel(lv);
    digits = R.levelDigitCount();
    toShare.push(...R.takeGlyphsToShare());
  }
}
/** The player says the level read is wrong: relearn the digits from their answer. */
export function correctLevel(lv: number) {
  if (worker) worker.postMessage({t: 'correct', lv} satisfies ReaderRequest);
  else {
    R.correctLevel(lv);
    toShare.push(...R.takeGlyphsToShare());
    toReport.push(...R.takeWrongToReport());
  }
}
/** The player typed their level: learn unknown digits if it agrees with the ones we can read. */
export async function teachLevel(lv: number): Promise<boolean> {
  if (worker) {
    const m = await ask({t: 'teach', id: ++seq, lv});
    if (m.t === 'teach') {
      take(m);
      return m.ok;
    }
    return false;
  }
  const ok = R.teachLevel(lv);
  toShare.push(...R.takeGlyphsToShare());
  return ok;
}
