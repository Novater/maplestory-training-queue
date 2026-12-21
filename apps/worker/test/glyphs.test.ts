import { describe, it, expect } from 'vitest';
import { trustedGlyphs } from '../src/index';
const three = ['.#####.', '##...##', '.....##', '..####.', '.....##', '##...##', '.#####.'].join('/');
const threeB = ['.#####.', '##...##', '.....##', '..####.', '.....##', '##...##', '######.'].join('/'); // 1 pixel off
describe('shared level digits', () => {
  it('needs two different players', () => {
    expect(trustedGlyphs([{ digit: '3', shape: three, u: 'a' }])).toEqual({});
    expect(trustedGlyphs([{ digit: '3', shape: three, u: 'a' }, { digit: '3', shape: three, u: 'a' }])).toEqual({});
  });
  it('counts near-identical shapes from two players', () => {
    const g = trustedGlyphs([{ digit: '3', shape: three, u: 'a' }, { digit: '3', shape: threeB, u: 'b' }]);
    expect(g['3']?.length).toBeGreaterThan(0);
  });
  it('drops a shape someone else sent for a different digit', () => {
    const g = trustedGlyphs([{ digit: '3', shape: three, u: 'a' }, { digit: '3', shape: threeB, u: 'b' }, { digit: '8', shape: three, u: 'c' }]);
    expect(g['3']).toBeUndefined();
  });
});
