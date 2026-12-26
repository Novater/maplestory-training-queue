import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {expect, it} from 'vitest';
import {findParty} from '../src/lib/party_find';
import {asVideo} from './video_like';

// A real screenshot with a party of two (TofuDew, the leader, and violently), kept off GitHub.
const DIR = 'test/.screens/minimap';
const load = (f: string) => {
  const [w, h] = f.split('_')[1].split('x').map(Number);
  return {
    data: new Uint8Array(readFileSync(`${DIR}/${f}.rgba`)),
    width: w,
    height: h,
  };
};
const writePgm = (name: string, c: {bin: Uint8Array; w: number; h: number}) => {
  let s = `P2\n${c.w} ${c.h}\n255\n`;
  for (let y = 0; y < c.h; y++)
    s += Array.from(c.bin.subarray(y * c.w, (y + 1) * c.w)).join(' ') + '\n';
  writeFileSync(`${DIR}/${name}.pgm`, s);
};

it.runIf(existsSync(`${DIR}/party_2546x1482.rgba`))(
  'finds the party panel: two members, the first is the leader',
  () => {
    for (const name of ['party_2546x1482', 'party-half_1273x741'])
      for (const video of [false, true]) {
        const image = load(name);
        const c = findParty(video ? asVideo(image) : image);
        expect(c?.rows.length, `${name}${video ? ' video' : ''}`).toBe(2);
        expect(c?.lead, `${name}${video ? ' video' : ''}`).toBe(0);
        c?.rows.forEach((r, i) =>
          writePgm(`${name.split('_')[0]}${video ? '-video' : ''}-row${i}`, r),
        );
      }
  },
);

it.runIf(existsSync(`${DIR}/town_2548x1459.rgba`))(
  'finds no party where there is none',
  () => {
    for (const f of [
      'town_2548x1459',
      'fleeting_2555x1481',
      'moved_2553x1475',
      'statusbar_800x600',
    ])
      expect(findParty(load(f)), f).toBe(null);
  },
);
