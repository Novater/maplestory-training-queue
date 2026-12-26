// Reads LV and EXP off a picture of the game's status bar. Runs on the player's computer,
// a few milliseconds every couple of seconds. It only turns pixels into text; every check
// on that text happens on the server.
//
// How: the status bar's brackets are a distinctive green and the level boxes orange. The
// bracket height gives the scale (7 px at the game's normal size), so whatever the window
// size, the text is resampled to the game's own pixel grid and each character is compared
// pixel by pixel with the game's font.

import type {RawRead} from '@tq/protocol';
import {LEVEL_GLYPHS, TEXT_GLYPHS} from './expGlyphs';

export interface Img {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}
/** Where the bar was found last time, so the next read only looks there. */
export interface BarSpot {
  y0: number;
  y1: number;
  x0: number;
  x1: number;
}

/**
 * Where learned shapes are kept. The browser's storage by default; the background reader thread
 * (which has no such storage) swaps in its own and passes changes back to the page.
 */
export interface KV {
  get(k: string): string | null;
  set(k: string, v: string): void;
}
let kv: KV = {
  get: k => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* private mode */
    }
  },
};
export function useStore(s: KV) {
  kv = s;
  learned = null;
}

const NATIVE = 7; // bracket and digit height at the game's normal size

const lum = (d: Img['data'], i: number) =>
  (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10;
const isGreen = (d: Img['data'], i: number) =>
  d[i + 1] > 120 && d[i + 1] > d[i] + 15 && d[i + 1] > d[i + 2] + 35;
const isOrange = (d: Img['data'], i: number) =>
  d[i] > 185 &&
  d[i + 1] > 60 &&
  d[i + 1] < 185 &&
  d[i + 2] < 100 &&
  d[i] > d[i + 1] + 50;

interface Stem {
  x: number;
  top: number;
  bot: number;
}

/** Vertical green runs: the stems of the [ ] brackets. */
function stems(
  img: Img,
  yFrom: number,
  yTo: number,
  xFrom = 0,
  xTo = img.width,
): Stem[] {
  const {width: W, data: d} = img;
  const out: Stem[] = [];
  for (let x = xFrom; x < xTo; x++) {
    let run = 0;
    for (let y = yFrom; y <= yTo; y++) {
      const g = y < yTo && isGreen(d, (y * W + x) * 4);
      if (g) run++;
      else {
        if (run >= 5 && run <= 60) out.push(halfMax(img, x, y - run, y - 1));
        run = 0;
      }
    }
  }
  return out;
}

/** A blurred stem looks taller than it is: keep the rows at least half as green as its greenest. */
function halfMax(img: Img, x: number, top: number, bot: number): Stem {
  const {width: W, data: d} = img;
  const gr = (y: number) => {
    const i = (y * W + x) * 4;
    return d[i + 1] - (d[i] + d[i + 2]) / 2;
  };
  let peak = 0;
  for (let y = top; y <= bot; y++) peak = Math.max(peak, gr(y));
  let t = top,
    b = bot;
  while (t < b && gr(t) < peak / 2) t++;
  while (b > t && gr(b) < peak / 2) b--;
  return {x, top: t, bot: b};
}

/** The row of brackets with the most stems (HP [ ], MP [ ], EXP [ ]), one stem per bracket. */
function bracketRows(all: Stem[]): Stem[][] {
  // Side-by-side green columns: one bracket stem if thin, a filled gauge (not a bracket) if wide.
  const sorted = [...all].sort((a, b) => a.x - b.x || a.top - b.top);
  const blobs: Stem[][] = [];
  for (const st of sorted) {
    const b = blobs.find(
      g => st.x - g[g.length - 1].x === 1 && Math.abs(g[0].top - st.top) <= 3,
    );
    if (b) b.push(st);
    else blobs.push([st]);
  }
  const thin: Stem[] = [];
  for (const b of blobs) {
    const tallest = b.reduce(
      (m, x) => (x.bot - x.top > m.bot - m.top ? x : m),
      b[0],
    );
    const scale = (tallest.bot - tallest.top + 1) / NATIVE;
    if (b.length <= Math.ceil(scale * 1.6) + 1) thin.push(tallest);
  }
  const rows: Stem[][] = [];
  for (const a of thin) {
    const same = thin
      .filter(b => Math.abs(b.top - a.top) <= 2 && Math.abs(b.bot - a.bot) <= 2)
      .sort((p, q) => p.x - q.x);
    if (
      same.length >= 2 &&
      !rows.some(r => r[0] === same[0] && r.length === same.length)
    )
      rows.push(same);
  }
  // The bar's row has a handful of brackets (HP, MP, EXP: 6); green chat text, foliage and the
  // like make rows of their own. Plausible rows only, the most bar-like first: brackets that
  // come in pairs, all the same size, spread across the bar (HP to EXP is ~40 bracket heights);
  // then nearest the bottom of the game. Position alone isn't enough: the chat box and the bar's
  // own decorations can sit lower than the brackets.
  const score = (r: Stem[]) => {
    const h = r.map(x => x.bot - x.top);
    let sc = 0;
    if (r.length % 2) sc += 2;
    if (
      Math.max(...h) - Math.min(...h) > 1 ||
      Math.max(...r.map(x => x.top)) - Math.min(...r.map(x => x.top)) > 1
    )
      sc += 1;
    if (r[r.length - 1].x - r[0].x >= (h[0] + 1) * 25) sc -= 2;
    if (r.length >= 4 && r.length <= 6) sc -= 1;
    return sc;
  };
  return rows
    .filter(
      r =>
        r.length <= 12 &&
        r[r.length - 1].x - r[0].x >= (r[0].bot - r[0].top) * 3,
    )
    .sort((p, q) => score(p) - score(q) || q[0].bot - p[0].bot)
    .slice(0, 10);
}

/**
 * The area from (x0, y0) on the game's own pixel grid: how strongly each native pixel is lit,
 * 0..1 (1 = the text colour). Averaging over each native pixel copes with stretched, blurry windows.
 */
export function toNative(
  img: Img,
  x0: number,
  y0: number,
  cols: number,
  rows: number,
  s: number,
  skip: (d: Img['data'], i: number) => boolean = isGreen,
): Float32Array {
  const {width: W, height: H, data: d} = img;
  const out = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      let n = 0;
      for (let a = 0; a < 3; a++)
        for (let b = 0; b < 3; b++) {
          const x = Math.floor(x0 + (c + (b + 0.5) / 3) * s);
          const y = Math.floor(y0 + (r + (a + 0.5) / 3) * s);
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const i = (y * W + x) * 4;
          n++;
          if (!skip(d, i)) sum += Math.min(d[i], d[i + 1], d[i + 2]); // white: bright in all three colours (gauges and brackets aren't)
        }
      out[r * cols + c] = n ? sum / n : 0;
    }
  // Background → 0, text → 1, from this strip's own darkest and brightest.
  const sorted = Array.from(out).sort((p, q) => p - q);
  const bg = sorted[Math.floor(sorted.length * 0.3)];
  const fg = Math.max(sorted[sorted.length - 1], bg + 60);
  for (let i = 0; i < out.length; i++)
    out[i] = Math.min(1, Math.max(0, (out[i] - bg) / (fg - bg)));
  return out;
}

type Glyph = number[][]; // rows × cols, 0..1
/** Split a native-grid strip into characters at blank columns. */
export function glyphs(
  bits: Float32Array,
  cols: number,
  rows: number,
): Array<{x0: number; x1: number; g: Glyph}> {
  const lit = (c: number) => {
    for (let r = 0; r < rows; r++) if (bits[r * cols + c] > 0.45) return true;
    return false;
  };
  const out: Array<{x0: number; x1: number; g: Glyph}> = [];
  let c = 0;
  while (c < cols) {
    if (!lit(c)) {
      c++;
      continue;
    }
    const a = c;
    while (c < cols && lit(c)) c++;
    const g: Glyph = [];
    for (let r = 0; r < rows; r++) {
      const line: number[] = [];
      for (let k = a; k < c; k++) line.push(bits[r * cols + k]);
      g.push(line);
    }
    out.push({x0: a, x1: c - 1, g});
  }
  return out;
}
const asText = (g: Glyph) =>
  g.map(l => l.map(v => (v > 0.5 ? '#' : '.')).join(''));

interface Guess {
  ch: string;
  d: number;
  /** The font entry it matched: "5", "5~1" (built-in), "5~s0" (shared), "5~l…" (taught here). */ key?: string;
}
/** Compare one character with the font, best first. Distance = differing pixels. */
/** A template as 0..1 values; softened like a stretched window blurs the game's pixels. */
const softCache = new Map<string[], number[][]>();
function tmpl(t: string[]): number[][] {
  if (!blurry) return t.map(l => [...l].map(ch => (ch === '#' ? 1 : 0)));
  let v = softCache.get(t);
  if (v) return v;
  const at = (r: number, c: number) => (t[r]?.[c] === '#' ? 1 : 0);
  v = t.map((l, r) =>
    [...l].map((_, c) =>
      Math.min(
        1,
        at(r, c) +
          0.2 * (at(r - 1, c) + at(r + 1, c) + at(r, c - 1) + at(r, c + 1)),
      ),
    ),
  );
  softCache.set(t, v);
  return v;
}
/** Set while reading a stretched (not whole-number scaled) window. */
export let blurry = false;
export const setBlurry = (b: boolean) => {
  blurry = b;
};

export function match(g: Glyph, font: Record<string, string[]>): Guess[] {
  const w = g[0]?.length ?? 0;
  const res: Guess[] = [];
  for (const [ch, t0] of Object.entries(font)) {
    const t = tmpl(t0);
    const tw = t[0].length;
    let best = Infinity;
    // Allow a one-pixel shift either way, and widths that differ by one.
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        let diff = Math.abs(tw - w) * (blurry ? 1 : 2);
        const W2 = Math.max(w, tw + Math.max(0, dx));
        for (let r = 0; r < Math.max(g.length, t.length); r++)
          for (let c = 0; c < W2; c++) {
            const a = g[r]?.[c] ?? 0;
            const b = t[r - dy]?.[c - dx] ?? 0;
            diff += Math.abs(a - b);
          }
        best = Math.min(best, diff);
      }
    res.push({ch: ch.split('~')[0], d: best, key: ch});
  }
  // Keep each character's best variant only.
  const seen = new Set<string>();
  // On a tie, a shape the player taught (a correction) wins over a shared or built-in one.
  const mine = (g: Guess) => (g.key?.includes('~l') ? 0 : 1);
  return res
    .sort((a, b) => a.d - b.d || mine(a) - mine(b))
    .filter(g => (seen.has(g.ch) ? false : (seen.add(g.ch), true)));
}

/**
 * In a stretched, blurry window two characters can touch. Split a too-wide blob into the
 * sequence of font characters that fits it best (with 0–2 blank columns between them).
 */
function split(g: Glyph, font: Record<string, string[]>): Glyph[] {
  const w = g[0]?.length ?? 0;
  const widest = Math.max(...Object.values(font).map(t => t[0].length));
  if (w <= widest + 1) return [g];
  const cut = (a: number, b: number): Glyph => g.map(l => l.slice(a, b));
  const dp: Array<{cost: number; from: number; at: number} | null> = Array(
    w + 1,
  ).fill(null);
  dp[0] = {cost: 0, from: -1, at: 0};
  const widths = [...new Set(Object.values(font).map(t => t[0].length))];
  for (let j = 1; j <= w; j++) {
    for (const tw of widths) {
      const i = j - tw;
      if (i < 0) continue;
      const d = match(cut(i, j), font)[0]?.d ?? 99;
      for (let gap = 0; gap <= 2; gap++) {
        const k = i - gap;
        if (k < 0 || !dp[k]) continue;
        // Skipped columns should be blank: any ink there counts against this split.
        let ink = 0;
        for (let x = k; x < i; x++) for (const l of g) ink += l[x];
        const c = dp[k]!.cost + d + ink * 2 + gap * 0.3;
        if (!dp[j] || c < dp[j]!.cost) dp[j] = {cost: c, from: k, at: i};
      }
    }
  }
  if (!dp[w]) return [g];
  const parts: Glyph[] = [];
  for (let j = w; j > 0 && dp[j]; j = dp[j]!.from)
    parts.unshift(cut(dp[j]!.at, j));
  return parts;
}

/** Up to 6 candidate strings, most likely first: the best reading, then with unclear characters swapped. */
function candidates(guesses: Guess[][]): string[] {
  const unclear = guesses
    .map((g, i) => ({i, gap: (g[1]?.d ?? 99) - (g[0]?.d ?? 0)}))
    .filter(u => u.gap <= 3)
    .sort((a, b) => a.gap - b.gap)
    .slice(0, 3)
    .map(u => u.i);
  const combos: Array<{s: string; cost: number}> = [];
  for (let m = 0; m < 1 << unclear.length; m++) {
    let cost = 0;
    const s = guesses
      .map((g, i) => {
        const k = unclear.indexOf(i);
        const pick = k >= 0 && m & (1 << k) ? g[1] : g[0];
        cost += pick?.d ?? 99;
        return pick?.ch ?? '?';
      })
      .join('');
    combos.push({s, cost});
  }
  return combos
    .sort((a, b) => a.cost - b.cost)
    .slice(0, 6)
    .map(c => c.s);
}

const TEXT_ROWS = 9; // 7 rows of digits, one above for safety, one below for the comma's tail

/**
 * Read the status bar. Pass the spot from last time to look there first. Returns the raw
 * text (or null when no bar is visible) and where the bar is.
 */
/** Why the last read found nothing (for the "what the overlay sees" view). */
export let why = '';
/** The last read's measurements, for problem reports. */
export const lastInfo: {
  scale?: number;
  blurry?: boolean;
  rows?: number;
  pairs?: string;
  level?: string[];
  levelBoxes?: number;
} = {};

/**
 * Some browsers hand over the shared window in "limited range" colour (black is 16, white 235),
 * which dulls the orange level boxes and white digits enough that they aren't recognised. When
 * nothing in the picture is near full black or full white, stretch it back to full range.
 */
function fullRange(img: Img): Img {
  const d = img.data;
  let lo = 255,
    hi = 0;
  for (let i = 0; i < d.length; i += 4 * 7) {
    const a = Math.min(d[i], d[i + 1], d[i + 2]),
      b = Math.max(d[i], d[i + 1], d[i + 2]);
    if (a < lo) lo = a;
    if (b > hi) hi = b;
  }
  if (lo < 12 || hi > 240) return img;
  const out = new Uint8ClampedArray(d.length);
  for (let i = 0; i < d.length; i += 4) {
    out[i] = ((d[i] - 16) * 255) / 219;
    out[i + 1] = ((d[i + 1] - 16) * 255) / 219;
    out[i + 2] = ((d[i + 2] - 16) * 255) / 219;
    out[i + 3] = 255;
  }
  return {width: img.width, height: img.height, data: out};
}

export function readBar(
  img0: Img,
  hint?: BarSpot | null,
): {read: RawRead; spot: BarSpot} | null {
  const img = fullRange(img0);
  const tryIn = (y0: number, y1: number, x0: number, x1: number) => {
    // Start a little higher so a bracket crossing the edge is measured whole.
    const pad = 60;
    const found = stems(
      img,
      Math.max(0, y0 - pad),
      Math.min(img.height, y1),
      Math.max(0, x0),
      Math.min(img.width, x1),
    ).filter(st => st.bot >= y0);
    const rows = bracketRows(found);
    lastInfo.rows = rows.length;
    if (!rows.length) {
      why ||= 'no green brackets';
      return null;
    }
    for (const row of rows) {
      const r = readRow(img, row);
      if (r) {
        why = '';
        return r;
      }
    }
    return null;
  };
  why = '';
  if (hint) {
    const r = tryIn(hint.y0, hint.y1, hint.x0, hint.x1);
    if (r) return r;
  }
  // Full search: the status bar is along the bottom of the game.
  return (
    tryIn(Math.floor(img.height * 0.6), img.height, 0, img.width) ??
    tryIn(0, img.height, 0, img.width)
  );
}

/** For building the font from screenshots: every bracket's text, the text before it, and the level digits. */
export function dumpBar(img: Img): {
  pairs: Array<{inside: string[][]; before: string[][]}>;
  level: string[][];
} | null {
  const row = bracketRows(stems(img, 0, img.height))[0];
  if (!row) return null;
  dumping = {pairs: [], level: []};
  readRow(img, row);
  const out = dumping;
  dumping = null;
  return out;
}
let dumping: {
  pairs: Array<{inside: string[][]; before: string[][]}>;
  level: string[][];
} | null = null;

function readRow(img: Img, row: Stem[]): {read: RawRead; spot: BarSpot} | null {
  // Scale from the typical bracket height (one bracket a pixel off mustn't skew it).
  const hs = row.map(st => st.bot - st.top + 1).sort((a, b) => a - b);
  const mid = hs[Math.floor(hs.length / 2)];
  let s = mid / NATIVE;
  const same = row.filter(st => st.bot - st.top + 1 === mid);
  const top = Math.min(...same.map(st => st.top));
  const bot = top + mid - 1;
  blurry = Math.abs(s - Math.round(s)) > 0.05;
  const {width: W, data: d} = img;
  // Which stems open a bracket: the top and bottom serifs stick out to the right.
  const greenAt = (x: number, y: number) => {
    if (x < 0 || x >= W) return 0;
    const i = (y * W + x) * 4;
    return Math.max(0, d[i + 1] - (d[i] + d[i + 2]) / 2);
  };
  // A serif is green at the top of the bracket but not halfway down (the stem itself is green all the way).
  const side = (st: Stem, dir: 1 | -1) => {
    let sum = 0;
    const mid = Math.round((st.top + st.bot) / 2);
    const rows = Math.max(1, Math.round(s));
    for (let k = 1; k <= Math.ceil(s * 2); k++)
      for (let r = 0; r < rows; r++)
        sum +=
          greenAt(st.x + dir * k, st.top + r) +
          greenAt(st.x + dir * k, st.bot - r) -
          2 * greenAt(st.x + dir * k, mid);
    return sum;
  };
  // A soft picture at about the game's own size (a scaled or filtered window) smears each 1-pixel
  // stem over two columns: then it's blurry even though the scale rounds to a whole number.
  const wide = row.filter(st => {
    const m = Math.round((st.top + st.bot) / 2);
    const c = greenAt(st.x, m),
      n = Math.max(greenAt(st.x + 1, m), greenAt(st.x - 1, m));
    return c > 0 && n >= c * 0.6;
  }).length;
  const soft = s < 1.5 && wide >= Math.ceil(row.length / 2);
  if (soft) blurry = true;
  const opens = (st: Stem) => side(st, 1) > side(st, -1);
  let pairs: Array<{a: Stem; b: Stem}> = [];
  for (let i = 0; i < row.length - 1; i++)
    if (opens(row[i]) && !opens(row[i + 1])) {
      pairs.push({a: row[i], b: row[i + 1]});
      i++;
    }
  // Too soft to see the serifs: try each neighbouring pair of marks (a stray green mark at either
  // end of the row would throw off pairing them in order); only one with a % inside counts.
  const guessed = !pairs.length && blurry && row.length >= 2;
  if (guessed)
    pairs = row.slice(0, -1).map((st, i) => ({a: st, b: row[i + 1]}));
  if (!pairs.length) {
    why ||= 'green marks, but no [ ] pairs';
    return null;
  }
  // A steadier ruler than the bracket height: the HP and MP brackets follow their labels at fixed
  // places on the bar, 111 game pixels apart. A pixel of blur is <1% there, not 10–15%.
  // (The EXP bracket moves with the length of the EXP number.)
  if (pairs.length >= 3 && !guessed) {
    const [hp, mp] = pairs.slice(-3).map(p => p.a.x);
    const s1 = (mp - hp) / 111;
    if (Math.abs(s1 - s) / s < 0.3) s = s1;
  }
  blurry = soft || Math.abs(s - Math.round(s)) > 0.05;
  lastInfo.scale = Math.round(s * 1000) / 1000;
  lastInfo.blurry = blurry;
  lastInfo.pairs = pairs
    .map(p => `${p.a.x}-${p.b.x}@${p.a.top}-${p.a.bot}`)
    .join(' ');
  const y0 = top - s; // one native row above
  const readText = (xa: number, xb: number) => {
    const cols = Math.max(1, Math.round((xb - xa) / s));
    // A stretched window doesn't line up with the game's pixel grid: try a few offsets and
    // keep the one whose characters match the font best.
    const segment = (bits: Float32Array) =>
      glyphs(bits, cols, TEXT_ROWS).flatMap(x => {
        const parts = Object.keys(TEXT_GLYPHS).length
          ? split(x.g, TEXT_GLYPHS)
          : [x.g];
        let at = x.x0;
        return parts.map(g => {
          const o = {x0: at, x1: at + g[0].length - 1, g};
          at += g[0].length;
          return o;
        });
      });
    let gl = segment(toNative(img, xa, y0, cols, TEXT_ROWS, s));
    if (blurry && Object.keys(TEXT_GLYPHS).length) {
      const score = (g: typeof gl) =>
        g.length
          ? g.reduce((m, x) => m + (match(x.g, TEXT_GLYPHS)[0]?.d ?? 20) + 2, 0)
          : 99;
      let best = score(gl);
      for (const fx of [0, 1 / 3, 2 / 3])
        for (const fy of [0, 1 / 3, 2 / 3]) {
          if (!fx && !fy) continue;
          const g2 = segment(
            toNative(img, xa + fx * s, y0 + fy * s, cols, TEXT_ROWS, s),
          );
          const sc = score(g2);
          if (sc < best) {
            best = sc;
            gl = g2;
          }
        }
    }
    return {gl, cols};
  };
  if (dumping) {
    for (const p of pairs) {
      const inside = readText(p.a.x + 2 * s, p.b.x - s).gl.map(g =>
        asText(g.g),
      );
      const before = readText(p.a.x - 56 * s, p.a.x - 0.5 * s).gl.map(g =>
        asText(g.g),
      );
      dumping.pairs.push({inside, before});
    }
    readLevel(img, top, bot, s, pairs[0].a.x);
    return null;
  }
  // EXP is the last bracket pair whose text ends in %.
  let pct: string[] = [];
  let pair: (typeof pairs)[number] | null = null;
  for (const p of [...pairs].reverse()) {
    const {gl} = readText(p.a.x + 2 * s, p.b.x - s);
    const gs = gl.map(g => match(g.g, TEXT_GLYPHS));
    if (gs.length >= 4 && gs[gs.length - 1][0]?.ch === '%') {
      // The percentage is always digits, a separator and two decimals: tidy stray specks.
      const tidy = (x: string) => {
        const n = x.replace(/[.,]/g, '');
        return /^\d{3,5}$/.test(n) ? `${n.slice(0, -2)}.${n.slice(-2)}` : null;
      };
      pct = [
        ...new Set(
          candidates(gs.slice(0, -1))
            .map(tidy)
            .filter((x): x is string => !!x),
        ),
      ];
      // Something ending in "%" that isn't a percentage (a stray row of green marks): keep looking,
      // so a false row can't end the search with nothing read.
      if (!pct.length) continue;
      pair = p;
      break;
    }
  }
  if (!pair) {
    why ||= 'brackets found, but no % inside them';
    return null;
  }
  // The number sits just left of "[", up to the EXP label (a gap of 4+ pixels).
  const span = 56; // a six-digit number with its comma ("329,712") is ~42 game pixels wide
  const xa = pair.a.x - span * s;
  const {gl, cols} = readText(xa, pair.a.x - 0.5 * s);
  // Walk left while the characters look like the number's (the bold EXP label doesn't).
  const numG: Guess[][] = [];
  let edge = cols;
  const digitsSoFar = () => numG.filter(g => /\d/.test(g[0].ch)).length;
  const hasSep = () => numG.some(g => /[.,]/.test(g[0].ch));
  for (let i = gl.length - 1; i >= 0; i--) {
    // The number starts right by the bracket; inside it, characters are close together.
    const gap = edge - gl[i].x1 - 1;
    // In a soft picture the thousands comma can blur away, leaving a wider gap after exactly
    // three digits ("90,328" seen as "90 328"): bridge it, once, as the separator.
    const lostComma =
      blurry && gap > 6 && gap <= 9 && digitsSoFar() === 3 && !hasSep();
    if (gap > (numG.length ? 6 : 5) && !lostComma) break;
    const m = match(gl[i].g, TEXT_GLYPHS);
    if (lostComma && m[0] && m[0].d <= 14 && /\d/.test(m[0].ch))
      numG.unshift([{ch: ',', d: 0} as Guess]);
    if (!m[0] || m[0].d > (blurry ? 14 : 9) || !/[\d.,]/.test(m[0].ch)) break; // live video adds a little noise
    numG.unshift(m);
    edge = gl[i].x0;
  }
  while (numG.length && !/\d/.test(numG[0][0].ch)) numG.shift();
  // A real EXP number: up to 7 digits, single separators between them (the EXP label isn't).
  const numberLike = (x: string) =>
    /^\d([.,]?\d)*$/.test(x) && x.replace(/[.,]/g, '').length <= 7;
  const exp =
    numG.length && numG.some(g => /\d/.test(g[0].ch))
      ? candidates(numG).filter(numberLike)
      : [];
  // Level: the orange boxes left of the first bracket.
  const lv = readLevel(img, top, bot, s, pairs[0].a.x);
  // Where to look next time: the bar's row, with room for the level boxes below it.
  const spot = {
    y0: Math.floor(top - 6 * s),
    y1: Math.ceil(bot + 14 * s),
    x0: 0,
    x1: Math.min(img.width, Math.ceil(pair.b.x + 4 * s)),
  };
  return {read: {lv, exp, pct}, spot};
}

function readLevel(
  img: Img,
  top: number,
  bot: number,
  s: number,
  xMax: number,
): string[] {
  const {width: W, data: d} = img;
  const ya = Math.max(0, Math.floor(top - 3 * s));
  const yb = Math.min(img.height - 1, Math.ceil(bot + 9 * s));
  // Columns with a tall orange run are inside a level box.
  const boxCols: number[] = [];
  for (let x = 0; x < Math.min(xMax, W); x++) {
    // Orange, plus the white digit inside the box (a column through the digit has less orange).
    let n = 0,
      o = 0;
    for (let y = ya; y <= yb; y++) {
      const i = (y * W + x) * 4;
      if (isOrange(d, i)) {
        n++;
        o++;
      } else if (Math.min(d[i], d[i + 1], d[i + 2]) > 150) n++;
    }
    boxCols.push(n >= 6 * s && o >= 2 * s ? 1 : 0);
  }
  const boxes: Array<[number, number]> = [];
  for (let x = 0; x < boxCols.length; x++) {
    if (!boxCols[x]) continue;
    const a = x;
    while (x < boxCols.length && boxCols[x]) x++;
    if (x - a >= 6 * s && x - a <= 16 * s) boxes.push([a, x - 1]);
  }
  lastInfo.levelBoxes = boxes.length;
  if (!boxes.length || boxes.length > 3) return [];
  const per: Guess[][] = [];
  const seen: Glyph[] = [];
  for (const [a, b] of boxes) {
    // The box's top and bottom, then the white digit inside it on the native grid.
    let t = yb,
      u = ya;
    for (let y = ya; y <= yb; y++)
      if (
        isOrange(d, (y * W + Math.round((a + b) / 2)) * 4) ||
        isOrange(d, (y * W + a + Math.round(s)) * 4)
      ) {
        t = Math.min(t, y);
        u = Math.max(u, y);
      }
    const cols = Math.max(1, Math.round((b - a + 1) / s));
    const rows = Math.max(1, Math.round((u - t + 1) / s));
    const bits = toNative(img, a, t, cols, rows, s, isOrange);
    // Trim to the digit.
    const g = glyphs(bits, cols, rows).filter(x => x.x1 > 0 && x.x0 < cols - 1);
    if (g.length !== 1) return [];
    const lines = g[0].g;
    const on = (l: number[]) => l.some(v => v > 0.45);
    const r0 = lines.findIndex(on);
    const r1 = lines.length - 1 - [...lines].reverse().findIndex(on);
    if (r0 < 0) return [];
    if (dumping) {
      dumping.level.push(asText(lines.slice(r0, r1 + 1)));
      continue;
    }
    const digit = lines.slice(r0, r1 + 1);
    seen.push(digit);
    per.push(match(digit, levelFont()));
  }
  lastLevel = seen;
  // A digit we haven't learned yet scores badly: send "?" for it, never a guess.
  return candidates(
    per.map(g => (g[0] && g[0].d <= (blurry ? 16 : 8) ? g : [{ch: '?', d: 0}])),
  );
}

// ---- level digits learned on this computer ----
// The server works out the level from the EXP number when the digits aren't known yet. Once
// it has, the shapes of those digits are kept here, so later readings (even with the EXP
// number hidden) can read the level too.
let lastLevel: Glyph[] = [];
export const LEARN_KEY = 'tq.lvGlyphs';
let learned: Record<string, string[]> | null = null;
function levelFont(): Record<string, string[]> {
  if (!learned) {
    try {
      learned = JSON.parse(kv.get(LEARN_KEY) ?? '{}');
    } catch {
      learned = {};
    }
  }
  return {...shared, ...learned, ...LEVEL_GLYPHS};
}

/** Digit shapes other players' overlays learned (only ones at least two players agree on). */
let shared: Record<string, string[]> = {};
export const BAD_KEY = 'tq.lvBadShared';
export function addSharedGlyphs(g: Record<string, string[][]>) {
  let bad: string[] = [];
  try {
    bad = JSON.parse(kv.get(BAD_KEY) ?? '[]');
  } catch {
    /* none */
  }
  const out: Record<string, string[]> = {};
  for (const [d, list] of Object.entries(g)) {
    if (!/^\d$/.test(d) || !Array.isArray(list)) continue;
    list.forEach((sh, i) => {
      if (!Array.isArray(sh) || bad.includes(sh.join('/'))) return;
      // A shared shape that is really another digit's built-in shape (a 3 someone taught as 5)
      // would misread that digit for everyone: skip it.
      const near = match(
        sh.map(l => [...l].map(c => (c === '#' ? 1 : 0))),
        LEVEL_GLYPHS,
      )[0];
      if (near && near.ch !== d && near.d <= 3) return;
      out[`${d}~s${i}`] = sh;
    });
  }
  shared = out;
}
/** Shapes this overlay learned, waiting to be sent so other overlays can learn them too. */
const toShare: Array<{digit: string; shape: string[]}> = [];
export const takeGlyphsToShare = () => toShare.splice(0, 3);
const share = (digit: string, shape: string[]) => {
  if (
    !toShare.some(
      x => x.digit === digit && x.shape.join('/') === shape.join('/'),
    )
  )
    toShare.push({digit, shape});
};
/** Shapes the player showed to be wrong (they corrected a level read with one), to report. */
const toReportWrong: Array<{digit: string; shape: string[]}> = [];
export const takeWrongToReport = () => toReportWrong.splice(0, 3);
const reportWrong = (digit: string, shape: string[]) => {
  if (
    !toReportWrong.some(
      x => x.digit === digit && x.shape.join('/') === shape.join('/'),
    )
  )
    toReportWrong.push({digit, shape});
};
/** The server confirmed this level for the last reading: remember any digit shapes we didn't know. */
export function learnLevel(lv: number) {
  const digits = String(lv);
  if (lastLevel.length !== digits.length) return;
  const font = levelFont();
  let added = false;
  lastLevel.forEach((g, i) => {
    const m = match(g, font)[0];
    if (m && m.d <= 8) return; // already known
    learned![`${digits[i]}~l${Object.keys(learned!).length}`] = asText(g);
    share(digits[i], asText(g));
    added = true;
  });
  if (added) kv.set(LEARN_KEY, JSON.stringify(learned));
}

/**
 * The player told us their level (the digits aren't known yet and the EXP number is hidden, so
 * the server can't work it out). Learn the unknown digits from it, but only if it agrees with
 * the digits we can already read, so a typo can't teach a wrong shape.
 */
export function teachLevel(lv: number): boolean {
  const digits = String(lv);
  if (
    !Number.isInteger(lv) ||
    lv < 1 ||
    lv > 200 ||
    lastLevel.length !== digits.length
  )
    return false;
  const font = levelFont();
  const ok = lastLevel.every((g, i) => {
    const m = match(g, font)[0];
    return !(m && m.d <= 8) || m.ch[0] === digits[i];
  });
  if (!ok) return false;
  learnLevel(lv);
  return true;
}
/**
 * The player says the level we read is wrong. Relearn each digit shape from their answer: a shape
 * we learned before that disagrees is replaced, and one that matched a built-in shape for another
 * digit is learned on top of it for this player.
 */
export function correctLevel(lv: number) {
  const digits = String(lv);
  if (lastLevel.length !== digits.length) return;
  const font = levelFont();
  lastLevel.forEach((g, i) => {
    const m = match(g, font)[0];
    if (m && m.d <= 8 && m.ch[0] === digits[i]) return; // already right
    if (m && m.d <= 8 && !/~[sl]/.test(m.key ?? '')) {
      // A built-in shape for another digit (often 5 for a 3: the built-in font has no 3, 4, 6, 8
      // or 9 yet). Learn this player's exact shape: an exact match beats the built-in one, so the
      // correction sticks. Built-in shapes stay as they are for everyone else; the shape is only
      // shared when the built-in font doesn't have that digit at all.
      learned![`${digits[i]}~l${Date.now().toString(36)}${i}`] = asText(g);
      if (!(digits[i] in LEVEL_GLYPHS)) share(digits[i], asText(g));
      return;
    }
    if (m && m.d <= 8 && m.key?.includes('~s')) {
      // A shared shape that's wrong for this player: stop using it here.
      // A shared shape that's wrong for this player: stop using it here, and tell the server (it
      // stops sharing a shape once two players report it).
      try {
        const bad: string[] = JSON.parse(kv.get(BAD_KEY) ?? '[]');
        bad.push(shared[m.key!].join('/'));
        kv.set(BAD_KEY, JSON.stringify(bad.slice(-20)));
      } catch {
        /* bad list unreadable */
      }
      reportWrong(m.ch, shared[m.key!]);
      delete shared[m.key!];
    } else if (m && m.d <= 8) {
      // One we learned here (and may have sent before): replace it, and report the old one.
      reportWrong(m.ch, learned![m.key!]);
      delete learned![m.key!];
    }
    learned![`${digits[i]}~l${Date.now().toString(36)}${i}`] = asText(g);
    share(digits[i], asText(g));
  });
  kv.set(LEARN_KEY, JSON.stringify(learned));
}

/** How many level digits the last picture had (0 when the level boxes weren't found). */
export const levelDigitCount = () => lastLevel.length;

/** A cheap look at a picture: how much of it is bright, and a fingerprint to spot frozen frames. */
export function frameStats(px: Uint8ClampedArray | Uint8Array, n: number) {
  let bright = 0,
    hash = 0;
  for (let k = 0; k < 400; k++) {
    const i = Math.floor((k * 7919) % n) * 4;
    const v = Math.min(px[i], px[i + 1], px[i + 2]);
    if (v > 24) bright++;
    hash = (hash * 31 + px[i] + px[i + 1] * 3 + px[i + 2] * 7) | 0;
  }
  return {bright, hash: String(hash)};
}
