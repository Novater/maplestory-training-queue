import {describe, expect, it} from 'vitest';
import {type PartySession, partyGroups, partyLogs} from '../src';

const MIN = 60_000;
/** A session starting at wall minute `at`, `n` minutes long, earning `per` a minute, with map and party stretches. */
const S = (
  slug: string,
  ign: string,
  at: number,
  n: number,
  mp: Array<[number, string]>,
  py: Array<[number, string]>,
  per = 10_000,
): PartySession => ({
  slug,
  ign,
  start: at * MIN,
  rec: {mn: Array.from({length: n}, () => per), sm: [], pl: [], mp, py},
});

describe('party logs', () => {
  it('two players in each other’s party bars make a party log; others in the bars are noted', () => {
    const a = S(
      'a',
      'Kirra',
      100,
      60,
      [[0, 'pd3']],
      [[0, '*Kirra|Maya|Pebbleton']],
    );
    const b = S(
      'b',
      'Maya',
      100,
      60,
      [[0, 'pd3']],
      [[0, '*Kirra|Maya|Pebbleton']],
    );
    const [log, ...more] = partyLogs([a, b]);
    expect(more.length).toBe(0);
    expect(log).toMatchObject({
      slugs: ['a', 'b'],
      from: 100,
      to: 159,
      lead: 'Kirra',
      others: ['Pebbleton'],
    });
  });
  it('someone with Display HP off still counts when the other’s bars show them; misread names still match', () => {
    const a = S(
      'a',
      'TofuDew',
      0,
      30,
      [[0, 'pd3']],
      [[0, '*Tofubew|viglenthy']],
    );
    const b = S('b', 'violently', 0, 30, [[0, 'pd3']], [[0, '']]);
    expect(partyLogs([a, b])[0]?.slugs.sort()).toEqual(['a', 'b']);
  });
  it('the test panel’s misreads: “Alico” is Alicat; a one-off garbage name isn’t a party member; outside names keep their usual spelling', () => {
    const py: Array<[number, string]> = [
      [0, '*Kirra|Maya|Alico|Pebblcton'],
      [7, '*Kirra|Maya|Alico|RIE|Pebblcton'],
      [8, '*Kirra|Maya|Alico|Pebbleton'],
      [9, '*Kirra|Maya|Alico|Pebblcton'],
    ];
    const a = S('a', 'Kirra', 0, 30, [[0, 'pd3']], py);
    const b = S('b', 'Maya', 0, 30, [[0, 'pd3']], py);
    const c = S('c', 'Alicat', 0, 30, [[0, 'pd3']], [[0, '']]);
    const [log] = partyLogs([a, b, c]);
    expect(log.slugs.sort()).toEqual(['a', 'b', 'c']);
    expect(log.others).toEqual(['Pebblcton']);
    expect(log.lead).toBe('Kirra');
  });
  it('not partied in the game (same room, same map, but no bars): no party log', () => {
    expect(
      partyLogs([
        S('a', 'Kirra', 0, 30, [[0, 'pd3']], [[0, '']]),
        S('b', 'Maya', 0, 30, [[0, 'pd3']], [[0, '']]),
      ]),
    ).toEqual([]);
  });
  it('joining and leaving keep the same log; a break of 10 minutes or more starts a new one', () => {
    const a = S(
      'a',
      'Kirra',
      0,
      120,
      [[0, 'pd3']],
      [
        [0, 'Kirra|Maya'],
        [40, ''],
        [45, 'Kirra|Maya|Alicat'],
        [70, ''],
        [90, 'Kirra|Maya'],
      ],
    );
    const b = S(
      'b',
      'Maya',
      0,
      120,
      [[0, 'pd3']],
      [
        [0, 'Kirra|Maya'],
        [40, ''],
        [45, 'Kirra|Maya|Alicat'],
        [70, ''],
        [90, 'Kirra|Maya'],
      ],
    );
    const c = S(
      'c',
      'Alicat',
      45,
      25,
      [[0, 'pd3']],
      [[0, 'Kirra|Maya|Alicat']],
    );
    const logs = partyLogs([a, b, c]);
    expect(logs.map(l => [l.from, l.to, l.slugs.length])).toEqual([
      [0, 69, 3],
      [90, 119, 2],
    ]);
  });
  it('groups: partied players on the same map, each with its own best 10 minutes', () => {
    const a = S(
      'a',
      'Kirra',
      0,
      60,
      [
        [0, 'pd3'],
        [30, 'ef'],
      ],
      [[0, 'Kirra|Maya|Saltmarsh']],
    );
    const b = S(
      'b',
      'Maya',
      0,
      60,
      [
        [0, 'pd3'],
        [30, 'ef'],
      ],
      [[0, 'Kirra|Maya|Saltmarsh']],
      20_000,
    );
    const c = S(
      'c',
      'Saltmarsh',
      0,
      60,
      [
        [0, 'dt'],
        [30, 'ef'],
      ],
      [[0, 'Kirra|Maya|Saltmarsh']],
    );
    const [log] = partyLogs([a, b, c]);
    const g = partyGroups([a, b, c], log);
    expect(g.map(x => [x.map, x.who.join('+'), x.mins])).toEqual([
      ['pd3', 'a+b', 30],
      ['ef', 'a+b+c', 30],
    ]);
    expect(g[0].best).toBe(30_000 * 60); // 10k + 20k a minute together
    expect(g[1].best).toBe(40_000 * 60);
  });
});
