// Reads real screenshots of the status bar. The screenshots stay on this machine (they show
// players' names and chat), so this test only runs where they are.
import {existsSync, readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {resolveRead} from '@tq/protocol';
import {readBar} from '../src/lib/exp_read';
const DIR = process.env.EXP_FIX ?? 'test/.screens';
const load = (n: string) => ({
  ...JSON.parse(readFileSync(`${DIR}/${n}.json`, 'utf8')),
  data: new Uint8Array(readFileSync(`${DIR}/${n}.rgba`)),
});

describe.runIf(existsSync(DIR))('reading real screenshots', () => {
  it('the same window in limited-range colour (as some browsers share it): still reads Lv 71', () => {
    if (!existsSync(`${DIR}/v_lim.json`)) return;
    const image = load('v_lim');
    const spot = {y0: 325, y1: 351, x0: 0, x1: 798};
    const y0 = spot.y0 - 8,
      y1 = spot.y1 + 8,
      W = image.width;
    const crop = {
      width: W,
      height: y1 - y0,
      data: image.data.slice(y0 * W * 4, y1 * W * 4),
    };
    const r = readBar(crop, {...spot, y0: 8, y1: 8 + 26})!;
    expect(r.read.lv[0]).toBe('71');
    expect(r.read.pct).toContain('64.71');
  });
  it('a reported window (1368 wide, Lv 71, % only): reads the 1 and the percentage', () => {
    if (!existsSync(`${DIR}/w1368_lv71_pct.json`)) return;
    const r = readBar(load('w1368_lv71_pct'))!;
    expect(r.read.lv[0]).toBe('71');
    expect(r.read.exp).toEqual([]);
    expect(r.read.pct).toContain('59.80');
  });
  it('normal size (800 wide): Lv 72, 1,256 [0.05%]', () => {
    const r = readBar(load('w800_lv72'))!;
    console.log(JSON.stringify(r.read));
    expect(r.read.lv[0]).toBe('72');
    expect(r.read.exp[0]).toBe('1,256');
    expect(r.read.pct[0]).toBe('0.05');
    expect(resolveRead(r.read)).toEqual({lv: 72, exp: 1256, exact: true});
  });
  it('twice the size (1663 wide): the same reading', () => {
    const r = readBar(load('w1663_lv72'))!;
    console.log(JSON.stringify(r.read));
    expect(resolveRead(r.read)).toEqual({lv: 72, exp: 1256, exact: true});
  });
  it('stretched and blurry (998 wide): 87.30%, no number', () => {
    const r = readBar(load('w998_lv69'))!;
    console.log(JSON.stringify(r?.read));
    expect(r.read.exp).toEqual([]);
    expect(r.read.pct).toContain('87.30');
  });
  it('a bigger window (1607 wide, Lv 72, 33,064 [1.44%]) reads exactly, first time and from the spot', () => {
    const image = load('w1607_lv72b');
    const r = readBar(image)!;
    expect(resolveRead(r.read)).toEqual({lv: 72, exp: 33064, exact: true});
    expect(r.read.lv[0]).toBe('72');
    expect(resolveRead(readBar(image, r.spot)!.read)).toEqual({
      lv: 72,
      exp: 33064,
      exact: true,
    });
  });
  it('the whole game window (2554×1480, foliage and chat everywhere) reads exactly and quickly', () => {
    const image = load('full_lv72');
    const startedAt = performance.now();
    const result = readBar(image)!;
    const ms = performance.now() - startedAt;
    expect(resolveRead(result.read)).toEqual({lv: 72, exp: 33064, exact: true});
    expect(ms).toBeLessThan(300);
    // And from the spot afterwards: a few rows only.
    const endedAt = performance.now();
    expect(resolveRead(readBar(image, result.spot)!.read)).toEqual({
      lv: 72,
      exp: 33064,
      exact: true,
    });
    console.log(
      'whole window',
      ms.toFixed(0),
      'ms; from the spot',
      (performance.now() - endedAt).toFixed(1),
      'ms',
    );
  });
  // Windows display scaling (or Chrome shrinking a big window) hands the overlay a smaller,
  // blurrier copy of the game. The server must still get Lv 72 · 33,064 from it.
  for (const [name, exact] of [
    ['full_2129', true],
    ['full_1920', true],
    ['full_1703', true],
    ['full_1600', true],
    ['full_1280', false],
  ] as const) {
    it(`the whole window shrunk to ${name.slice(5)} wide still gives Lv 72 · 1.44%${exact ? ' · 33,064' : ''}`, () => {
      const r = readBar(load(name))!;
      const got = resolveRead(r.read)!;
      expect(got.lv).toBe(72);
      if (exact) expect(got).toEqual({lv: 72, exp: 33064, exact: true});
      else expect(Math.floor((got.exp * 10000) / 2295216)).toBe(144);
    });
  }
  it('the exact strip the overlay got live (2562×69, video noise and all): Lv 72 · 33,064 · 1.44%', () => {
    const r = readBar(load('live_strip'))!;
    expect(r.read.lv[0]).toBe('72');
    expect(resolveRead(r.read)).toEqual({lv: 72, exp: 33064, exact: true});
  });
  // A tester's Mac (Retina, game window 2674 wide): Lv 50 Hunter, six-digit EXP.
  for (const [name, exp] of [
    ['mac1', 329712],
    ['mac2', 328126],
    ['mac3', 323793],
  ] as const) {
    it(`a Mac tester’s window (${name}): Lv 50 · ${exp.toLocaleString('en-US')}`, () => {
      const r = readBar(load(name))!;
      expect(r.read.lv[0]).toBe('50');
      expect(resolveRead(r.read)).toEqual({lv: 50, exp, exact: true});
    });
  }
  it('reads again from the spot it found, and is quick', () => {
    const image = load('w1663_lv72');
    const first = readBar(image)!;
    const startedAt = performance.now();
    for (let i = 0; i < 20; i++) readBar(image, first.spot);
    const ms = (performance.now() - startedAt) / 20;
    console.log('ms per read', ms.toFixed(2));
    expect(ms).toBeLessThan(25);
  });
});
