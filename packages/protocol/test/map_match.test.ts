import {describe, expect, it} from 'vitest';
import {matchMapRead, readKey} from '../src';

// Reads taken from real minimap screenshots (the misreads are what the reader really produced).
describe('matchMapRead', () => {
  it('matches clean and slightly wrong reads to the right map', () => {
    expect(
      matchMapRead('Shallow Passage\nThe End of Aleeting Light'),
    ).toMatchObject({kind: 'map', id: 'the-end-of-fleeting-light'});
    expect(matchMapRead('Deep Passage\nPerilous Descent ill')).toMatchObject({
      kind: 'map',
      name: 'Perilous Descent III',
    });
  });
  it('knows towns', () => {
    expect(matchMapRead('Victoria Road\nHenesys Market')).toMatchObject({
      kind: 'town',
      name: 'Henesys Market',
    });
  });
  it('knows the Free Market rooms, however the channel number reads', () => {
    expect(matchMapRead('| Hidden Street\n. Free Market <17')).toMatchObject({
      kind: 'town',
      name: 'Free Market',
    });
    expect(matchMapRead('Hidden Street : Free Market =1 "=')).toMatchObject({
      kind: 'town',
    });
    expect(matchMapRead('Hiklen Street\nFree Market <17>')).toMatchObject({
      kind: 'town',
    });
  });
  it('does not guess when nothing readable came out', () => {
    expect(matchMapRead('')).toMatchObject({kind: 'unread'});
    expect(matchMapRead('—')).toMatchObject({kind: 'unread'});
    expect(matchMapRead('mint trae ||')).toMatchObject({kind: 'unread'});
  });
  it('says a clearly read name it doesn’t know is unknown', () => {
    expect(matchMapRead('Somewhere Road\nBrand Newmap Place')).toMatchObject({
      kind: 'unknown',
    });
  });
  it('reads every cut-out from the screenshots', () => {
    for (const [text, want] of [
      [
        'Shallow Passage\nThe End of Fleeting Light',
        'The End of Fleeting Light',
      ],
      [
        '} Shallow Passage\n* The End of Fleeting Light',
        'The End of Fleeting Light',
      ],
      ['Deep Passage\nPerilous Descent Ill', 'Perilous Descent III'],
      ['Deep Passage\nPerilors Descent ill', 'Perilous Descent III'],
      ['Victoria Road\nHenesys Market', 'Henesys Market'],
      ['Hidden Street :Free tlarket<17> LJ', 'Free Market'],
      ['Hidden Street :Free Markete17> Ld', 'Free Market'],
      // Read from the same screenshots after dulling and blurring them like a shared window:
      [
        'Shallow Passage\nThe Eel of Fleeting Light',
        'The End of Fleeting Light',
      ],
      ['Deep Puss aye\nPerilors Descent ill', 'Perilous Descent III'],
      ['Vie TH ha Fel\nHenesys Market', 'Henesys Market'],
      ['2S Hidden Street\nx Free Market <17>', 'Free Market'],
    ] as const)
      expect((matchMapRead(text) as {name?: string}).name, text).toBe(want);
  });
  it('reads the folded one-line title', () => {
    expect(matchMapRead('Deep Passage : Perilous Descent III')).toMatchObject({
      kind: 'map',
      name: 'Perilous Descent III',
    });
  });
});

describe('learned corrections', () => {
  it('a learned rule wins for exactly that read; other reads are matched as before', () => {
    const read = 'Deep Passage\nPerilous Descent Il';
    const key = readKey(read);
    expect(key).toBe(readKey('Deep  Passage\nPerilous Descent Il'));
    expect(matchMapRead(read, {[key]: 'perilous-descent-ii'})).toMatchObject({
      kind: 'map',
      id: 'perilous-descent-ii',
    });
    expect(
      matchMapRead('Shallow Passage\nThe End of Fleeting Light', {
        [key]: 'perilous-descent-ii',
      }),
    ).toMatchObject({kind: 'map', id: 'the-end-of-fleeting-light'});
    // A rule naming no real map is ignored.
    expect(matchMapRead(read, {[key]: 'nowhere'}).kind).toBe('map');
  });
  it('too little read: no key', () => {
    expect(readKey('ab')).toBe('');
  });
});
