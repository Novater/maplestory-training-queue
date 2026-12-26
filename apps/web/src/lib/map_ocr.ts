// Reads the minimap's title (cut out by map_find.ts) with Tesseract, an open-source text reader that
// runs in the browser. It's a few MB, so it's only downloaded the first time a map is looked for,
// from our own site (/ocr/), and the browser keeps it after that. The picture never leaves this computer.

import type {MapCut} from './map_find';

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
    image: HTMLCanvasElement,
    options?: object,
    out?: object,
  ): Promise<{data: TData}>;
  terminate(): Promise<unknown>;
}
declare global {
  interface Window {
    Tesseract?: {
      createWorker(
        lang: string,
        engineMode: number,
        options: Record<string, unknown>,
      ): Promise<TWorker>;
    };
  }
}

let ready: Promise<TWorker | null> | null = null;

function loadScript(source: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = source;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`couldn't load ${source}`));
    document.head.appendChild(s);
  });
}

/** Start (once) and return the text reader, or null if it can't run here. */
function reader(): Promise<TWorker | null> {
  return (ready ??= (async () => {
    try {
      const base = `${location.origin}/ocr`; // full addresses: the library starts its thread from a blob
      if (!window.Tesseract) await loadScript(`${base}/tesseract.min.js`);
      const tesseract = window.Tesseract;
      if (!tesseract) return null;
      // 1 = the LSTM engine only (the smaller download).
      const worker = await tesseract.createWorker('eng', 1, {
        workerPath: `${base}/worker.min.js`,
        corePath: base,
        langPath: base,
        gzip: true,
        logger: () => undefined,
        errorHandler: () => undefined,
      });
      await worker.setParameters({
        tessedit_pageseg_mode: '6', // a block of text: one or two lines
        tessedit_char_whitelist:
          "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 :'<>-.,&",
      });
      return worker;
    } catch {
      ready = null; // try again next time (a network hiccup)
      return null;
    }
  })());
}

let canvas: HTMLCanvasElement | null = null;
/** The text on a cut-out, or null if the reader isn't available. */
export async function readCut(cut: MapCut): Promise<string | null> {
  const worker = await reader();
  if (!worker) return null;
  const workCanvas = (canvas ??= document.createElement('canvas'));
  workCanvas.width = cut.w;
  workCanvas.height = cut.h;
  const ctx = workCanvas.getContext('2d');
  if (!ctx) return null;
  const image = ctx.createImageData(cut.w, cut.h);
  for (let i = 0; i < cut.bin.length; i++) {
    const v = cut.bin[i];
    image.data[i * 4] = v;
    image.data[i * 4 + 1] = v;
    image.data[i * 4 + 2] = v;
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  try {
    const data = (
      await worker.recognize(workCanvas, {}, {text: true, blocks: true})
    ).data;
    if (!data.blocks) return data.text;
    // Rebuild the text line by line, recounting Roman numerals (see numeral()).
    return data.blocks
      .flatMap(b =>
        b.paragraphs.flatMap(p =>
          p.lines.map(l => l.words.map(x => numeral(x, cut)).join(' ')),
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
function numeral(word: TWord, cut: Pick<MapCut, 'bin' | 'w' | 'h'>): string {
  if (!/^[Iil1|]+$/.test(word.text)) return word.text;
  const {x0, y0, x1, y1} = word.bbox;
  const width = cut.w;
  // Columns with any ink inside the word's box, grouped into runs: one run per stroke.
  let strokes = 0,
    inStroke = false;
  for (let x = Math.max(0, x0); x <= Math.min(width - 1, x1); x++) {
    let hasInk = false;
    for (let y = Math.max(0, y0); y <= Math.min(cut.h - 1, y1) && !hasInk; y++)
      if (!cut.bin[y * width + x]) hasInk = true;
    if (hasInk && !inStroke) strokes++;
    inStroke = hasInk;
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
  const worker = await reader();
  if (!worker || !rows.length) return null;
  const workCanvas = document.createElement('canvas');
  workCanvas.width = Math.max(...rows.map(r => r.w));
  workCanvas.height = rows.reduce((s, r) => s + r.h, 0);
  const ctx = workCanvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, workCanvas.width, workCanvas.height);
  let y = 0;
  for (const row of rows) {
    const image = ctx.createImageData(row.w, row.h);
    for (let i = 0; i < row.bin.length; i++) {
      const v = row.bin[i];
      image.data[i * 4] = v;
      image.data[i * 4 + 1] = v;
      image.data[i * 4 + 2] = v;
      image.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(image, 0, y);
    y += row.h;
  }
  try {
    const lines = (await worker.recognize(workCanvas)).data.text
      .split('\n')
      .map(l => l.replace(/[^A-Za-z0-9]/g, ''))
      .filter(l => l.length >= 2);
    return lines.length === rows.length ? lines : null;
  } catch {
    return null;
  }
}
