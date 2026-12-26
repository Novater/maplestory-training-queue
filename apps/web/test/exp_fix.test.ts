// A level correction sticks, even where a built-in digit shape is the one that's wrong
// (the built-in font has no 3, so a player's 3 was read as 5 and every correction undone).
import {existsSync, readFileSync} from 'node:fs';
import {expect, it} from 'vitest';
import {correctLevel, readBar, takeWrongToReport} from '../src/lib/exp_read';
const DIR = process.env.EXP_FIX ?? 'test/.screens';
const load = (n: string) => ({
  ...JSON.parse(readFileSync(`${DIR}/${n}.json`, 'utf8')),
  data: new Uint8Array(readFileSync(`${DIR}/${n}.rgba`)),
});

it.runIf(existsSync(`${DIR}/w1663_lv72.json`))(
  'a correction over a built-in shape is learned and used from then on',
  () => {
    const image = load('w1663_lv72');
    expect(readBar(image)!.read.lv[0]).toBe('72');
    // Pretend this player's last digit is really a 3 that the built-in font reads as 2.
    correctLevel(73);
    expect(readBar(image)!.read.lv[0]).toBe('73');
    expect(takeWrongToReport()).toEqual([]); // a built-in shape isn't reported
    // Correcting back: the shape learned as 3 is replaced, and reported as wrong for 3.
    correctLevel(72);
    expect(readBar(image)!.read.lv[0]).toBe('72');
    const wrong = takeWrongToReport();
    expect(wrong.map(w => w.digit)).toEqual(['3']);
  },
);
