// Finds the game's minimap in a picture of the game window and cuts out its title, ready to read.
// The minimap can be anywhere, open or folded (the − button), with or without its name panel; what
// it always has is the orange WORLD button at the right of its title bar, so that's what we look for.
//
//   open:   [mini map          - + WORLD]      folded: [Street : Map name  - + WORLD]
//           [icon  Street                ]
//           [icon  Map name              ]
//
// The cut-out is black text on white, scaled up so each line is about 60 px tall (what the text
// reader likes best).

export interface Px { data: Uint8ClampedArray | Uint8Array; width: number; height: number }
export interface MapCut {
  /** 'panel': the open minimap's name panel; 'title': the title bar (folded: the map's name; open with the panel hidden: "mini map"). */
  kind: 'panel' | 'title';
  /** The cut-out: black text on white, 1 byte a pixel. */
  bin: Uint8Array; w: number; h: number;
  /** Where the WORLD button was, to look there first next time. */
  at: { x: number; y: number; w: number; h: number };
  /** A short fingerprint of the cut-out: reading again is only needed when it changes. */
  hash: string;
}

const near = (d: Px['data'], i: number, r: number, g: number, b: number, tol: number) =>
  Math.abs(d[i] - r) <= tol && Math.abs(d[i + 1] - g) <= tol && Math.abs(d[i + 2] - b) <= tol;
const isOrange = (d: Px['data'], i: number) => near(d, i, 221, 153, 17, 26);
const isPanel = (d: Px['data'], i: number) => near(d, i, 153, 187, 204, 16);
const isLight = (d: Px['data'], i: number) => d[i] >= 195 && d[i + 1] >= 195 && d[i + 2] >= 195;

interface Box { x0: number; y0: number; x1: number; y1: number }

/** Orange blobs shaped like the WORLD button (about 4 times wider than tall), biggest first. */
function worldButtons(p: Px, area?: Box): Box[] {
  const { data: d, width: W, height: H } = p;
  const S = 2; // look at every other pixel: the button is at least 8 px tall
  const a = area ?? { x0: 0, y0: 0, x1: W - 1, y1: H - 1 };
  const gw = Math.floor((a.x1 - a.x0) / S) + 1, gh = Math.floor((a.y1 - a.y0) / S) + 1;
  const mask = new Uint8Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const x = a.x0 + gx * S, y = a.y0 + gy * S;
    if (isOrange(d, (y * W + x) * 4)) mask[gy * gw + gx] = 1;
  }
  const out: Box[] = [];
  const stack: number[] = [];
  for (let k = 0; k < mask.length; k++) {
    if (mask[k] !== 1) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1, n = 0;
    mask[k] = 2; stack.push(k);
    while (stack.length) {
      const q = stack.pop()!; const gx = q % gw, gy = (q - gx) / gw; n++;
      if (gx < x0) x0 = gx; if (gx > x1) x1 = gx; if (gy < y0) y0 = gy; if (gy > y1) y1 = gy;
      for (const nq of [q - 1, q + 1, q - gw, q + gw]) {
        if (nq < 0 || nq >= mask.length || mask[nq] !== 1) continue;
        if ((nq === q - 1 && gx === 0) || (nq === q + 1 && gx === gw - 1)) continue;
        mask[nq] = 2; stack.push(nq);
      }
    }
    const bw = (x1 - x0 + 1) * S, bh = (y1 - y0 + 1) * S;
    const fill = n / ((x1 - x0 + 1) * (y1 - y0 + 1));
    if (bh >= 6 && bh <= 60 && bw / bh >= 2.6 && bw / bh <= 7 && fill > 0.5) out.push({ x0: a.x0 + x0 * S, y0: a.y0 + y0 * S, x1: a.x0 + x1 * S + S - 1, y1: a.y0 + y1 * S + S - 1 });
  }
  return out.sort((p1, p2) => (p2.x1 - p2.x0) * (p2.y1 - p2.y0) - (p1.x1 - p1.x0) * (p1.y1 - p1.y0));
}

/** The minimap's − and + buttons sit just left of WORLD: something bright blue there. */
function hasBlueButtons(p: Px, b: Box): number | null {
  const { data: d, width: W } = p;
  const h = b.y1 - b.y0 + 1, y = (b.y0 + b.y1) >> 1;
  for (let x = b.x0 - 1; x >= Math.max(0, b.x0 - 4 * h); x--) {
    const i = (y * W + x) * 4;
    if (d[i + 2] >= 190 && d[i] <= 130 && d[i + 1] >= 140) {
      // Walk left over the buttons to where the title bar's own background starts.
      let xl = x;
      for (let k = x; k >= Math.max(0, b.x0 - 5 * h); k--) {
        const j = (y * W + k) * 4;
        if (d[j + 2] >= 160 && d[j] <= 140) xl = k;
        else if (xl - k > h) break;
      }
      return xl;
    }
  }
  return null;
}

/** Scale a black-on-white mask up by k (nearest pixel: the game's font is pixel art). */
function scaleUp(src: Uint8Array, w: number, h: number, k: number) {
  if (k === 1) return { bin: src, w, h };
  const W = w * k, H = h * k, out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) { const sy = ((y / k) | 0) * w; for (let x = 0; x < W; x++) out[y * W + x] = src[sy + ((x / k) | 0)]; }
  return { bin: out, w: W, h: H };
}

function fingerprint(bin: Uint8Array, w: number, h: number): string {
  // Count dark pixels in an 8×4 grid: changes when the text changes, not with a pixel of noise.
  const cells = new Array(32).fill(0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!bin[y * w + x]) cells[((y * 4 / h) | 0) * 8 + ((x * 8 / w) | 0)]++;
  const per = (w * h) / 32;
  return cells.map((c) => Math.min(35, Math.round((c / per) * 70)).toString(36)).join('');
}

/** Cut out rows y0..y1, columns x0..x1: text pixels (white, or dark) → black, the rest → white, with a margin. */
function cut(p: Px, box: Box, dark: boolean, lineH: number): { bin: Uint8Array; w: number; h: number } {
  const { data: d, width: W } = p;
  const m = 6;
  const w = box.x1 - box.x0 + 1 + 2 * m, h = box.y1 - box.y0 + 1 + 2 * m;
  const bin = new Uint8Array(w * h).fill(255);
  for (let y = box.y0; y <= box.y1; y++) for (let x = box.x0; x <= box.x1; x++) {
    const i = (y * W + x) * 4;
    const on = dark ? Math.max(d[i], d[i + 1], d[i + 2]) < 90 : Math.min(d[i], d[i + 1], d[i + 2]) > 200;
    if (on) bin[(y - box.y0 + m) * w + (x - box.x0 + m)] = 0;
  }
  const k = Math.max(1, Math.min(6, Math.round(60 / Math.max(1, lineH))));
  return scaleUp(bin, w, h, k);
}

/**
 * The minimap's title, cut out and ready to read, or null when there's no minimap in the picture
 * (closed, or covered by another window). `hint` is where the WORLD button was last time.
 */
export function findMinimap(p: Px, hint?: MapCut['at'] | null): MapCut | null {
  const { data: d, width: W, height: H } = p;
  let buttons: Box[] = [];
  if (hint) {
    const pad = hint.h * 3;
    const area = { x0: Math.max(0, hint.x - pad * 8), y0: Math.max(0, hint.y - pad), x1: Math.min(W - 1, hint.x + hint.w + pad), y1: Math.min(H - 1, hint.y + hint.h + pad) };
    buttons = worldButtons(p, area);
  }
  if (!buttons.length) buttons = worldButtons(p);
  for (const b of buttons) {
    const bx = hasBlueButtons(p, b);
    if (bx === null) continue;
    const bh = b.y1 - b.y0 + 1;
    // The title bar: light background to the left of the buttons, until the window's edge.
    const ty0 = Math.max(0, b.y0 - 1), ty1 = Math.min(H - 1, b.y1 + 1);
    let left = bx - 2, gap = 0;
    for (let x = bx - 2; x >= 0; x--) {
      let light = 0;
      for (let y = ty0; y <= ty1; y++) if (isLight(d, (y * W + x) * 4)) light++;
      if (light >= 2) { left = x; gap = 0; } else if (++gap > Math.max(3, bh >> 2)) break;
    }
    if (bx - left < bh * 3) continue; // too short to be a title bar
    const at = { x: b.x0, y: b.y0, w: b.x1 - b.x0 + 1, h: bh };
    // The name panel, if it's open: the panel's blue-grey just under the title bar.
    let pTop = -1, pBot = -1;
    const xs = [0.3, 0.5, 0.7, 0.9].map((f) => Math.round(left + (bx - left) * f));
    for (let y = b.y1 + 1; y < Math.min(H, b.y1 + bh * 9); y++) {
      if (xs.some((x) => isPanel(d, (y * W + x) * 4))) { if (pTop < 0) pTop = y; pBot = y; } else if (pTop >= 0 && y - pBot > bh) break;
    }
    if (pTop >= 0 && pBot - pTop >= bh * 2) {
      const ph = pBot - pTop + 1;
      // The map's round icon takes a square at the left of the panel; the text starts after it.
      const box = { x0: Math.min(b.x1, left + Math.round(ph * 0.95)), y0: pTop, x1: b.x1 + 2, y1: pBot };
      const c = cut(p, box, false, ph / 2.2);
      return { kind: 'panel', ...c, at, hash: 'p' + fingerprint(c.bin, c.w, c.h) };
    }
    const c = cut(p, { x0: left, y0: ty0, x1: bx - 2, y1: ty1 }, true, bh * 0.8);
    return { kind: 'title', ...c, at, hash: 't' + fingerprint(c.bin, c.w, c.h) };
  }
  return null;
}
