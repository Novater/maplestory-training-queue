// Reads the minimap's title (cut out by mapFind.ts) with Tesseract, an open-source text reader that
// runs in the browser. It's a few MB, so it's only downloaded the first time a map is looked for,
// from our own site (/ocr/), and the browser keeps it after that. The picture never leaves this computer.

import type {MapCut} from './mapFind';

interface TBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
interface TWord {
  text: string;
  bbox: TBox;
}
interface TData {
  text: string;
  blocks: Array<{paragraphs: Array<{lines: Array<{words: TWord[]}>}>}> | null;
}
interface TWorker {
  setParameters(p: Record<string, string>): Promise<unknown>;
  recognize(
    img: HTMLCanvasElement,
    opts?: object,
    out?: object,
  ): Promise<{data: TData}>;
  terminate(): Promise<unknown>;
}
declare global {
  interface Window {
    Tesseract?: {
      createWorker(
        lang: string,
        oem: number,
        opts: Record<string, unknown>,
      ): Promise<TWorker>;
    };
  }
}

let ready: Promise<TWorker | null> | null = null;

function loadScript(src: string): Promise<void> {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => res();
    s.onerror = () => rej(new Error(`couldn't load ${src}`));
    document.head.appendChild(s);
  });
}

/** Start (once) and return the text reader, or null if it can't run here. */
function reader(): Promise<TWorker | null> {
  return (ready ??= (async () => {
    try {
      const base = `${location.origin}/ocr`; // full addresses: the library starts its thread from a blob
      if (!window.Tesseract) await loadScript(`${base}/tesseract.min.js`);
      const T = window.Tesseract;
      if (!T) return null;
      // 1 = the LSTM engine only (the smaller download).
      const w = await T.createWorker('eng', 1, {
        workerPath: `${base}/worker.min.js`,
        corePath: base,
        langPath: base,
        gzip: true,
        logger: () => undefined,
        errorHandler: () => undefined,
      });
      await w.setParameters({
        tessedit_pageseg_mode: '6', // a block of text: one or two lines
        tessedit_char_whitelist:
          "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 :'<>-.,&",
      });
      return w;
    } catch {
      ready = null; // try again next time (a network hiccup)
      return null;
    }
  })());
}

let canvas: HTMLCanvasElement | null = null;
/** The text on a cut-out, or null if the reader isn't available. */
export async function readCut(c: MapCut): Promise<string | null> {
  const w = await reader();
  if (!w) return null;
  const cv = (canvas ??= document.createElement('canvas'));
  cv.width = c.w;
  cv.height = c.h;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(c.w, c.h);
  for (let i = 0; i < c.bin.length; i++) {
    const v = c.bin[i];
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  try {
    const d = (await w.recognize(cv, {}, {text: true, blocks: true})).data;
    if (!d.blocks) return d.text;
    // Rebuild the text line by line, recounting Roman numerals (see numeral()).
    return d.blocks
      .flatMap(b =>
        b.paragraphs.flatMap(p =>
          p.lines.map(l => l.words.map(x => numeral(x, c)).join(' ')),
        ),
      )
      .join('\n');
  } catch {
    return null;
  }
}

/**
 * Map names end in I, II, III…, and that's where the reader slips ("III" read as "lI"), which
 * would be the wrong map. A word made only of strokes like I, l, 1 or | is read again by counting
 * the separate upright strokes in the picture itself.
 */
export function numeral(
  word: TWord,
  c: Pick<MapCut, 'bin' | 'w' | 'h'>,
): string {
  if (!/^[Iil1|]+$/.test(word.text)) return word.text;
  const {x0, y0, x1, y1} = word.bbox;
  const W = c.w;
  // Columns with any ink inside the word's box, grouped into runs: one run per stroke.
  let strokes = 0,
    inStroke = false;
  for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) {
    let ink = false;
    for (let y = Math.max(0, y0); y <= Math.min(c.h - 1, y1) && !ink; y++)
      if (!c.bin[y * W + x]) ink = true;
    if (ink && !inStroke) strokes++;
    inStroke = ink;
  }
  return strokes >= 1 && strokes <= 4 ? 'I'.repeat(strokes) : word.text;
}

/**
 * The names on the party panel's rows, read in one go (the rows stacked into one picture, a line
 * each). Null if the reader isn't available or the lines didn't come out one per row.
 */
export async function readNames(
  rows: Array<Pick<MapCut, 'bin' | 'w' | 'h'>>,
): Promise<string[] | null> {
  const w = await reader();
  if (!w || !rows.length) return null;
  const cv = document.createElement('canvas');
  cv.width = Math.max(...rows.map(r => r.w));
  cv.height = rows.reduce((s, r) => s + r.h, 0);
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, cv.width, cv.height);
  let y = 0;
  for (const r of rows) {
    const img = ctx.createImageData(r.w, r.h);
    for (let i = 0; i < r.bin.length; i++) {
      const v = r.bin[i];
      img.data[i * 4] = v;
      img.data[i * 4 + 1] = v;
      img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, y);
    y += r.h;
  }
  try {
    const lines = (await w.recognize(cv)).data.text
      .split('\n')
      .map(l => l.replace(/[^A-Za-z0-9]/g, ''))
      .filter(l => l.length >= 2);
    return lines.length === rows.length ? lines : null;
  } catch {
    return null;
  }
}
