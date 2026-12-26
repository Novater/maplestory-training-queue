// Finds the game's party panel (shown with Display HP on) in a picture of the game window, and cuts
// out each member's name, ready to read. The panel can be anywhere; what gives it away is the HP
// bars: a black and white outline around a red fill that runs from bright red to dark red, with a
// pink line near the top.
//
//   [★ TofuDew      [■■■■■■■■■■░░░░░]]
//   [☼ violently    [■■■■■■■■■░░░░░░]]
//
// Each name is cut out black on white and scaled up; the row with the big gold star is the leader.

import {fullRange, type Px} from './mapFind';

export interface PartyRow {
  /** The name, black text on white, 1 byte a pixel. */
  bin: Uint8Array;
  w: number;
  h: number;
  /** A short fingerprint: reading again is only needed when it changes. */
  hash: string;
}
export interface PartyCut {
  rows: PartyRow[];
  /** Which row has the leader's star (-1 if it couldn't tell). */
  lead: number;
  /** Where the bars were (left edge, first row, width), to look there first next time. */
  at: {x: number; y: number; w: number; h: number};
}

const isPink = (d: Px['data'], i: number) =>
  d[i] >= 215 &&
  d[i + 1] >= 95 &&
  d[i + 1] <= 185 &&
  d[i + 2] >= 95 &&
  d[i + 2] <= 185 &&
  Math.abs(d[i + 1] - d[i + 2]) < 30;
// Loose enough for a dull (limited-range) picture the colour fix didn't catch: white can be 235,202,202.
const isRed = (d: Px['data'], i: number) =>
  d[i] >= 150 && d[i + 1] <= 75 && d[i + 2] <= 75;
const isWhite = (d: Px['data'], i: number) =>
  d[i] >= 195 && d[i + 1] >= 190 && d[i + 2] >= 190;
const isBlack = (d: Px['data'], i: number) =>
  d[i] <= 45 && d[i + 1] <= 45 && d[i + 2] <= 45;
// The leader's star has a deep orange (255,136,0) the members' little suns don't.
const isStar = (d: Px['data'], i: number) =>
  d[i] >= 205 &&
  d[i + 1] >= 80 &&
  d[i + 1] <= 165 &&
  d[i + 2] <= 80 &&
  d[i] - d[i + 1] >= 60;

interface Bar {
  x0: number;
  x1: number;
  y: number;
  top: number;
  bot: number;
}

/** HP bars: rows of pink with red above and below inside a white outline. */
function hpBars(
  p: Px,
  area: {x0: number; y0: number; x1: number; y1: number},
): Bar[] {
  const {data: d, width: W} = p;
  const bars: Bar[] = [];
  for (let y = area.y0 + 2; y <= area.y1 - 3; y++) {
    let run = 0,
      start = 0;
    for (let x = area.x0; x <= area.x1 + 1; x += 2) {
      // The fill's pink line, or (blurred, at small sizes) its red.
      const pink =
        x <= area.x1 &&
        (isPink(d, (y * W + x) * 4) || isRed(d, (y * W + x) * 4));
      if (pink) {
        if (!run) start = x;
        run++;
        continue;
      }
      if (run >= 6) {
        const mid = start + ((run * 2) >> 1);
        // Red just below the pink line, and the white outline above (within a few pixels).
        let redBelow = false,
          whiteAbove = -1,
          whiteBelow = -1;
        for (let k = 1; k <= 4 && !redBelow; k++)
          if (
            y + k <= area.y1 &&
            (isRed(d, ((y + k) * W + mid) * 4) ||
              isPink(d, ((y + k) * W + mid) * 4))
          )
            redBelow = true;
        for (let k = 1; k <= 6; k++)
          if (y - k >= 0 && isWhite(d, ((y - k) * W + mid) * 4)) {
            whiteAbove = y - k;
            break;
          }
        for (let k = 2; k <= 26; k++)
          if (y + k <= area.y1 && isWhite(d, ((y + k) * W + mid) * 4)) {
            whiteBelow = y + k;
            break;
          }
        if (redBelow && whiteAbove >= 0 && whiteBelow > 0) {
          // The fill starts at the pink's left end; the bar ends at the black outline on the right (past the empty grey).
          let x1 = start + run * 2;
          while (
            x1 < area.x1 &&
            !isBlack(d, (y * W + x1) * 4) &&
            !isWhite(d, (y * W + x1) * 4)
          )
            x1++;
          // One bar per outline (every red row inside it would match).
          if (
            !bars.some(
              b =>
                Math.abs(b.x0 - start) <= 4 &&
                Math.abs(b.top - whiteAbove) <= 3,
            )
          )
            bars.push({x0: start, x1, y, top: whiteAbove, bot: whiteBelow});
        }
      }
      run = 0;
    }
  }
  return bars;
}

/** Cut out dark text in a box: black on white, with a margin, scaled so the text is about 50 px tall. */
function cutDark(
  p: Px,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  textH: number,
) {
  const {data: d, width: W, height: H} = p;
  x0 = Math.max(0, x0);
  y0 = Math.max(0, y0);
  x1 = Math.min(W - 1, x1);
  y1 = Math.min(H - 1, y1);
  const m = 6,
    w = x1 - x0 + 1 + 2 * m,
    h = y1 - y0 + 1 + 2 * m;
  const bin = new Uint8Array(Math.max(0, w * h)).fill(255);
  // Dark against this panel's own background: half-way down from its usual brightness, so the
  // softened edges of the letters stay (a fixed "near black" cut breaks thin strokes apart).
  const hist = new Uint32Array(256);
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = (y * W + x) * 4;
      hist[Math.max(d[i], d[i + 1], d[i + 2])]++;
    }
  let half = ((x1 - x0 + 1) * (y1 - y0 + 1)) >> 1,
    bg = 0;
  while (bg < 255 && (half -= hist[bg]) > 0) bg++;
  const cut = Math.max(60, Math.min(140, Math.round(bg * 0.55)));
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = (y * W + x) * 4;
      if (Math.max(d[i], d[i + 1], d[i + 2]) < cut)
        bin[(y - y0 + m) * w + (x - x0 + m)] = 0;
    }
  const k = Math.max(1, Math.min(6, Math.round(50 / Math.max(1, textH))));
  if (k === 1) return {bin, w, h};
  const out = new Uint8Array(w * k * h * k);
  for (let y = 0; y < h * k; y++)
    for (let x = 0; x < w * k; x++)
      out[y * w * k + x] = bin[((y / k) | 0) * w + ((x / k) | 0)];
  return {bin: out, w: w * k, h: h * k};
}

function fingerprint(bin: Uint8Array, w: number, h: number): string {
  const cells = new Array(24).fill(0);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (!bin[y * w + x])
        cells[(((y * 2) / h) | 0) * 12 + (((x * 12) / w) | 0)]++;
  const per = (w * h) / 24;
  return cells
    .map(c => Math.min(35, Math.round((c / per) * 70)).toString(36))
    .join('');
}

/** The party panel's names, cut out, or null when there's no party panel in the picture. */
export function findParty(
  p0: Px,
  hint?: PartyCut['at'] | null,
): PartyCut | null {
  const p = fullRange(p0).p;
  const {width: W, height: H} = p;
  let bars: Bar[] = [];
  if (hint) {
    const area = {
      x0: Math.max(0, hint.x - hint.w * 3),
      y0: Math.max(0, hint.y - hint.h * 2),
      x1: Math.min(W - 1, hint.x + hint.w * 2),
      y1: Math.min(H - 1, hint.y + hint.h * 9),
    };
    bars = hpBars(p, area);
  }
  if (!bars.length) bars = hpBars(p, {x0: 0, y0: 0, x1: W - 1, y1: H - 1});
  if (!bars.length) return null;
  // A party has two or more members: a lone bar is something else (a monster's HP).
  // The panel's rows: bars lined up on the left, about the same width. Take the biggest such set.
  let best: Bar[] = [];
  for (const b of bars) {
    const set = bars.filter(
      c =>
        Math.abs(c.x0 - b.x0) <= 4 &&
        Math.abs(c.x1 - c.x0 - (b.x1 - b.x0)) <=
          Math.max(6, (b.x1 - b.x0) * 0.12),
    );
    if (set.length > best.length) best = set;
  }
  if (best.length < 2) return null;
  best.sort((a, b) => a.y - b.y);
  const bw = best[0].x1 - best[0].x0;
  const bh = best[0].bot - best[0].top;
  if (bw < bh * 6) return null; // not bar-shaped (party bars are about 8 times as wide as tall; small red buttons are about 4)
  // Each row: the name sits left of the bar; the icon (star or sun) first, about a bar's height wide.
  const gold: number[] = [];
  const rows: PartyRow[] = best.map(b => {
    const y0 = b.top - Math.round(bh * 0.35),
      y1 = b.bot + Math.round(bh * 0.35);
    // The panel starts about 1.5 bar-widths left of the bars (it's a fixed width in the game).
    const left = b.x0 - Math.round(bw * 1.55);
    const iconR = left + Math.round(bh * 2.6);
    let g = 0;
    for (let y = y0; y <= y1; y++)
      for (let x = Math.max(0, left); x <= iconR; x++)
        if (y >= 0 && y < H && isStar(p.data, (y * W + x) * 4)) g++;
    gold.push(g);
    const c = cutDark(p, iconR, y0, b.x0 - Math.round(bh * 0.6), y1, bh * 1.1);
    return {...c, hash: fingerprint(c.bin, c.w, c.h)};
  });
  // The leader's star is much bigger than the others' little suns.
  const top = Math.max(...gold);
  const lead =
    top >= 2 && gold.filter(g => g > top * 0.4).length === 1
      ? gold.indexOf(top)
      : -1;
  return {rows, lead, at: {x: best[0].x0, y: best[0].top, w: bw, h: bh}};
}
