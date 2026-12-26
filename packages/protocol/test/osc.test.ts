import {describe, it, expect} from 'vitest';
import {newTrack, trackRead, expView, expToNext} from '../src/exp';
const T72 = expToNext(72);
const pctOf = (n: number) => {
  const p = Math.floor((n * 10000) / T72);
  return `${Math.floor(p / 100)}.${String(p % 100).padStart(2, '0')}%`;
};
describe('idle, with the reading flickering', () => {
  it('counts no EXP when the reading flips between two values', () => {
    const t = newTrack(0);
    const pctRead = (p: number) => ({
      lv: ['72'],
      exp: [] as string[],
      pct: [`1.${p}%`],
    });
    for (let s = 0; s <= 15 * 60; s += 2)
      trackRead(t, pctRead(s % 60 < 30 ? 43 : 44), s * 1000);
    const v = expView(t, 15 * 60_000, true)!;
    expect(v.now).toBe(0);
  });
  it('a misread low number and back counts nothing either', () => {
    const t = newTrack(0);
    const rd = (n: number) => ({lv: ['72'], exp: [String(n)], pct: [pctOf(n)]});
    for (let s = 0; s <= 15 * 60; s += 2)
      trackRead(t, rd(s % 40 < 20 ? 33_064 : 32_900), s * 1000);
    expect(expView(t, 15 * 60_000, true)!.now).toBe(0);
  });
  it('still counts real EXP after a flicker', () => {
    const t = newTrack(0);
    const rd = (n: number) => ({lv: ['72'], exp: [String(n)], pct: [pctOf(n)]});
    let e = 33_000;
    for (let s = 0; s <= 15 * 60; s += 2) {
      e += 150;
      trackRead(t, rd(s % 30 === 0 ? e - 120 : e), s * 1000);
    }
    const v = expView(t, 15 * 60_000, true)!;
    expect(Math.abs(v.rate! - 270_000) / 270_000).toBeLessThan(0.05);
  });
});

describe('a level the player typed in', () => {
  it('starts the session from a typed level, then carries on with % only', () => {
    const t = newTrack(0);
    const r = (lv: string[], p: string) => ({
      lv,
      exp: [] as string[],
      pct: [p],
    });
    trackRead(t, r(['71'], '63.01%'), 0);
    trackRead(t, r(['71'], '63.01%'), 20_000);
    expect(expView(t, 20_000, true)?.lv).toBe(71);
    trackRead(t, r([], '63.05%'), 22_000);
    trackRead(t, r([], '63.09%'), 24_000);
    const v = expView(t, 24_000, true)!;
    expect(v.lv).toBe(71);
    expect(v.pct).toBe(6309);
  });
});

describe('the average', () => {
  it('leaves out time with the tracker paused', () => {
    const t = newTrack(0);
    const rd = (n: number) => ({lv: ['72'], exp: [String(n)], pct: [pctOf(n)]});
    let e = 33_000;
    // 10 min training at ~270k/hr, then 30 min with no readings at all, then 10 min more.
    for (let s = 0; s <= 600; s += 2) {
      e += 150;
      trackRead(t, rd(e), s * 1000);
    }
    for (let s = 2400; s <= 3000; s += 2) {
      e += 150;
      trackRead(t, rd(e), s * 1000);
    }
    const avg = expView(t, 3000_000, true)!.me!.avg!;
    expect(Math.abs(avg - 270_000) / 270_000).toBeLessThan(0.05);
  });
});
