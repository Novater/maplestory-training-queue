import {describe, it, expect} from 'vitest';
import {trustedGlyphs} from '../src/index';
const three = [
  '.#####.',
  '##...##',
  '.....##',
  '..####.',
  '.....##',
  '##...##',
  '.#####.',
].join('/');
const threeB = [
  '.#####.',
  '##...##',
  '.....##',
  '..####.',
  '.....##',
  '##...##',
  '######.',
].join('/'); // 1 pixel off
describe('shared level digits', () => {
  it('needs two different players', () => {
    expect(trustedGlyphs([{digit: '3', shape: three, u: 'a'}])).toEqual({});
    expect(
      trustedGlyphs([
        {digit: '3', shape: three, u: 'a'},
        {digit: '3', shape: three, u: 'a'},
      ]),
    ).toEqual({});
  });
  it('counts near-identical shapes from two players', () => {
    const g = trustedGlyphs([
      {digit: '3', shape: three, u: 'a'},
      {digit: '3', shape: threeB, u: 'b'},
    ]);
    expect(g['3']?.length).toBeGreaterThan(0);
  });
  it('drops a shape someone else sent for a different digit', () => {
    const g = trustedGlyphs([
      {digit: '3', shape: three, u: 'a'},
      {digit: '3', shape: threeB, u: 'b'},
      {digit: '8', shape: three, u: 'c'},
    ]);
    expect(g['3']).toBeUndefined();
  });
});
describe('unlearning shared level digits', () => {
  const five = [
    '#######',
    '##.....',
    '##.....',
    '.#####.',
    '.....##',
    '##...##',
    '.#####.',
  ].join('/');
  // Two players taught a 3 as "5" (the bug from the Lv 73 report); two others the real 3.
  const taught = [
    {digit: '5', shape: three, u: 'a'},
    {digit: '5', shape: threeB, u: 'b'},
    {digit: '3', shape: three, u: 'c'},
    {digit: '3', shape: three, u: 'd'},
    {digit: '5', shape: five, u: 'a'},
    {digit: '5', shape: five, u: 'e'},
  ];
  it('a clash blocks both until it is reported', () => {
    const g = trustedGlyphs(taught);
    expect(g['3']).toBeUndefined();
    expect(g['5']).toEqual([five.split('/')]);
  });
  it('one report is not enough', () => {
    expect(
      trustedGlyphs(taught, [{digit: '5', shape: three, u: 'c'}])['3'],
    ).toBeUndefined();
  });
  it('two players reporting it wrong drops it, and the right shape is shared again', () => {
    const g = trustedGlyphs(taught, [
      {digit: '5', shape: three, u: 'c'},
      {digit: '5', shape: threeB, u: 'd'},
    ]);
    expect(g['5']).toEqual([five.split('/')]);
    expect(g['3']).toEqual([three.split('/')]);
  });
});
