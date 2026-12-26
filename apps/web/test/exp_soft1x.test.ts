import {readFileSync, existsSync} from 'node:fs';
import {expect, it} from 'vitest';
import {resolveRead} from '@tq/protocol';
import {readBar} from '../src/lib/exp_read';
const load = (n: string) => ({
  ...JSON.parse(readFileSync(`test/.screens/${n}.json`, 'utf8')),
  data: new Uint8Array(readFileSync(`test/.screens/${n}.rgba`)),
});
// A report from a 1366×768 game shared at about its own size but soft (scaled or filtered by the
// system): brackets two pixels wide with no visible serifs, and the thousands comma blurred away.
it.runIf(existsSync('test/.screens/chasie.json'))(
  'a soft picture at the game’s own size reads (Lv 66, 90,328, 5.42%)',
  () => {
    const r = readBar(load('chasie'))!;
    expect(r.read.pct).toContain('5.42');
    expect(r.read.exp[0]).toBe('90,328');
    expect(resolveRead(r.read)).toEqual({lv: 66, exp: 90328, exact: true});
  },
  60_000,
);

// The same player's second report: the chat box and the bar's own decorations sit lower than the
// brackets and make rows of green marks of their own, with stray marks at the ends of the real row.
it.runIf(existsSync('test/.screens/chasie2top.json'))(
  'the bar is found past the chat box and decorations (two pictures)',
  () => {
    const a = readBar(load('chasie2top'))!;
    expect(a.read.pct[0]).toBe('23.92');
    expect(resolveRead(a.read)).toEqual({lv: 66, exp: 398624, exact: true});
    const b = readBar(load('chasie2strip'))!;
    expect(b.read.pct[0]).toBe('23.89');
    expect(resolveRead(b.read)).toEqual({lv: 66, exp: 398202, exact: true});
  },
  60_000,
);
