import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {expect, it} from 'vitest';
import {findMinimap, findMinimapDebug} from '../src/lib/map_find';
import {asVideo} from './video_like';

// Screenshots of the whole game window, kept off GitHub (they show other players): test/.screens/minimap/<name>_<w>x<h>.rgba
const DIR = 'test/.screens/minimap';
const shots: Record<string, string> = {
  town: 'town_2548x1459',
  fleeting: 'fleeting_2555x1481',
  perilous: 'perilous_2546x1482',
  moved: 'moved_2553x1475',
  folded: 'folded_2500x1438',
  panelhidden: 'panelhidden_2545x1474',
  covered: 'covered_2540x1427',
};
const load = (f: string) => {
  const [w, h] = f.split('_')[1].split('x').map(Number);
  return {
    data: new Uint8Array(readFileSync(`${DIR}/${f}.rgba`)),
    width: w,
    height: h,
  };
};
const half = (f: string) => {
  const [n, s] = f.split('_');
  const [w, h] = s.split('x').map(Number);
  return `${n}-half_${w >> 1}x${h >> 1}`;
};
// Writes the cut-outs as PGM so they can be checked with the tesseract command line.
const writePgm = (name: string, c: {bin: Uint8Array; w: number; h: number}) => {
  let s = `P2\n${c.w} ${c.h}\n255\n`;
  for (let y = 0; y < c.h; y++)
    s += Array.from(c.bin.subarray(y * c.w, (y + 1) * c.w)).join(' ') + '\n';
  writeFileSync(`${DIR}/${name}.pgm`, s);
};

it.runIf(existsSync(DIR))(
  'finds the minimap title in each screenshot, at full and half size',
  () => {
    // Covered by a shop window: a sliver may still be found, but nothing readable comes out of it.
    const want: Record<string, string | null> = {
      town: 'panel',
      fleeting: 'panel',
      perilous: 'panel',
      moved: 'panel',
      folded: 'title',
      panelhidden: 'title',
      covered: 'any',
    };
    for (const [k, f] of Object.entries(shots))
      for (const file of [f, half(f)]) {
        const c = findMinimap(load(file));
        if (c) writePgm(file.split('_')[0], c);
        if (want[k] !== 'any') expect(c?.kind ?? null, file).toBe(want[k]);
      }
  },
);

it.runIf(existsSync(DIR))(
  'still finds it in a shared window’s duller, blurrier colours',
  () => {
    for (const name of ['town', 'fleeting', 'perilous', 'moved', 'folded'])
      for (const file of [shots[name], half(shots[name])]) {
        const cut = findMinimap(asVideo(load(file)));
        if (!cut && process.env.DBG)
          console.log(
            file,
            JSON.stringify(findMinimapDebug(asVideo(load(file)))),
          );
        expect(cut?.kind ?? null, file).toBe(
          name === 'folded' ? 'title' : 'panel',
        );
        if (cut) writePgm(`${file.split('_')[0]}-video`, cut);
      }
  },
  30_000,
); // ten full-size screenshots made video-like
