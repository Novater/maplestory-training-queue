import {describe, expect, it} from 'vitest';
import {fitHeight} from '../src/lib/fit';

const at = (
  content: number,
  now: number,
  extra: Partial<Parameters<typeof fitHeight>[0]> = {},
) =>
  fitHeight({
    content,
    now,
    nowW: 380,
    w: 380,
    avail: 1040,
    mini: false,
    ...extra,
  });

describe('fitting the overlay window', () => {
  it('grows for any taller content, even a few pixels (the bottom would be cut off)', () => {
    expect(at(512, 500)).toBe(512);
    expect(at(501, 500)).toBe(501);
  });
  it('leaves a little spare room alone (no twitching), shrinks for more', () => {
    expect(at(490, 500)).toBe(null);
    expect(at(476, 500)).toBe(null);
    expect(at(450, 500)).toBe(450);
  });
  it('never taller than the screen, never shorter than the minimum', () => {
    expect(at(2000, 500)).toBe(1000);
    expect(at(100, 500)).toBe(200);
    expect(at(30, 120, {mini: true})).toBe(40);
  });
  it('a width change resizes even when the height is right', () => {
    expect(at(500, 500, {nowW: 300})).toBe(500);
  });
});
