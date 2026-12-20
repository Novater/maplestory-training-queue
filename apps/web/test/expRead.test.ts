// Reads real screenshots of the status bar. The screenshots stay on this machine (they show
// players' names and chat), so this test only runs where they are.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveRead } from '@tq/protocol';
import { readBar } from '../src/lib/expRead';
const DIR = process.env.EXP_FIX ?? 'test/.screens';
const load = (n: string) => ({ ...JSON.parse(readFileSync(`${DIR}/${n}.json`, 'utf8')), data: new Uint8Array(readFileSync(`${DIR}/${n}.rgba`)) });

describe.runIf(existsSync(DIR))('reading real screenshots', () => {
  it('normal size (800 wide): Lv 72, 1,256 [0.05%]', () => {
    const r = readBar(load('w800_lv72'))!;
    console.log(JSON.stringify(r.read));
    expect(r.read.lv[0]).toBe('72');
    expect(r.read.exp[0]).toBe('1,256');
    expect(r.read.pct[0]).toBe('0.05');
    expect(resolveRead(r.read)).toEqual({ lv: 72, exp: 1256, exact: true });
  });
  it('twice the size (1663 wide): the same reading', () => {
    const r = readBar(load('w1663_lv72'))!;
    console.log(JSON.stringify(r.read));
    expect(resolveRead(r.read)).toEqual({ lv: 72, exp: 1256, exact: true });
  });
  it('stretched and blurry (998 wide): 87.30%, no number', () => {
    const r = readBar(load('w998_lv69'))!;
    console.log(JSON.stringify(r?.read));
    expect(r.read.exp).toEqual([]);
    expect(r.read.pct).toContain('87.30');
  });
  it('a bigger window (1607 wide, Lv 72, 33,064 [1.44%]) reads exactly, first time and from the spot', () => {
    const img = load('w1607_lv72b');
    const r = readBar(img)!;
    expect(resolveRead(r.read)).toEqual({ lv: 72, exp: 33064, exact: true });
    expect(r.read.lv[0]).toBe('72');
    expect(resolveRead(readBar(img, r.spot)!.read)).toEqual({ lv: 72, exp: 33064, exact: true });
  });
  it('the whole game window (2554×1480, foliage and chat everywhere) reads exactly and quickly', () => {
    const img = load('full_lv72');
    const t0 = performance.now();
    const r = readBar(img)!;
    const ms = performance.now() - t0;
    expect(resolveRead(r.read)).toEqual({ lv: 72, exp: 33064, exact: true });
    expect(ms).toBeLessThan(300);
    // And from the spot afterwards: a few rows only.
    const t1 = performance.now();
    expect(resolveRead(readBar(img, r.spot)!.read)).toEqual({ lv: 72, exp: 33064, exact: true });
    console.log('whole window', ms.toFixed(0), 'ms; from the spot', (performance.now() - t1).toFixed(1), 'ms');
  });
  it('reads again from the spot it found, and is quick', () => {
    const img = load('w1663_lv72');
    const first = readBar(img)!;
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) readBar(img, first.spot);
    const ms = (performance.now() - t0) / 20;
    console.log('ms per read', ms.toFixed(2));
    expect(ms).toBeLessThan(25);
  });
});
