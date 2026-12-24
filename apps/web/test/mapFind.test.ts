import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { findMinimap, findMinimapDebug } from '../src/lib/mapFind';

// Screenshots of the whole game window, kept off GitHub (they show other players): test/.screens/minimap/<name>_<w>x<h>.rgba
const DIR = 'test/.screens/minimap';
const shots: Record<string, string> = {
  town: 'town_2548x1459', fleeting: 'fleeting_2555x1481', perilous: 'perilous_2546x1482', moved: 'moved_2553x1475',
  folded: 'folded_2500x1438', panelhidden: 'panelhidden_2545x1474', covered: 'covered_2540x1427',
};
const load = (f: string) => { const [w, h] = f.split('_')[1].split('x').map(Number); return { data: new Uint8Array(readFileSync(`${DIR}/${f}.rgba`)), width: w, height: h }; };
const half = (f: string) => { const [n, s] = f.split('_'); const [w, h] = s.split('x').map(Number); return `${n}-half_${w >> 1}x${h >> 1}`; };
// Writes the cut-outs as PGM so they can be checked with the tesseract command line.
const pgm = (name: string, c: { bin: Uint8Array; w: number; h: number }) => {
  let s = `P2\n${c.w} ${c.h}\n255\n`;
  for (let y = 0; y < c.h; y++) s += Array.from(c.bin.subarray(y * c.w, (y + 1) * c.w)).join(' ') + '\n';
  writeFileSync(`${DIR}/${name}.pgm`, s);
};

it.runIf(existsSync(DIR))('finds the minimap title in each screenshot, at full and half size', () => {
  // Covered by a shop window: a sliver may still be found, but nothing readable comes out of it.
  const want: Record<string, string | null> = { town: 'panel', fleeting: 'panel', perilous: 'panel', moved: 'panel', folded: 'title', panelhidden: 'title', covered: 'any' };
  for (const [k, f] of Object.entries(shots)) for (const file of [f, half(f)]) {
    const c = findMinimap(load(file));
    if (c) pgm(file.split('_')[0], c);
    if (want[k] !== 'any') expect(c?.kind ?? null, file).toBe(want[k]);
  }
});

/** The picture as a shared window can arrive: limited-range colour, and colour (not brightness) blurred over 2×2 pixels like video. */
function asVideo(p: { data: Uint8Array; width: number; height: number }) {
  const { width: W, height: H } = p, d = new Uint8Array(p.data);
  for (let y = 0; y + 1 < H; y += 2) for (let x = 0; x + 1 < W; x += 2) {
    const px = [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]].map(([a, b]) => (b * W + a) * 4);
    const yv = px.map((i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    const cb = px.reduce((s, i, k) => s + (d[i + 2] - yv[k]), 0) / 4, cr = px.reduce((s, i, k) => s + (d[i] - yv[k]), 0) / 4;
    px.forEach((i, k) => {
      const r = yv[k] + cr, b = yv[k] + cb, g = (yv[k] - 0.299 * r - 0.114 * b) / 0.587;
      [r, g, b].forEach((v, c) => { d[i + c] = Math.round(16 + (Math.max(0, Math.min(255, v)) * 219) / 255); });
    });
  }
  return { data: d, width: W, height: H };
}

it.runIf(existsSync(DIR))('still finds it in a shared window’s duller, blurrier colours', () => {
  for (const k of ['town', 'fleeting', 'perilous', 'moved', 'folded']) for (const file of [shots[k], half(shots[k])]) {
    const c = findMinimap(asVideo(load(file)));
    if (!c && process.env.DBG) console.log(file, JSON.stringify(findMinimapDebug(asVideo(load(file)))));
    expect(c?.kind ?? null, file).toBe(k === 'folded' ? 'title' : 'panel');
    if (c) pgm(`${file.split('_')[0]}-video`, c);
  }
});
