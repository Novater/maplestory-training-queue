import {describe, expect, it} from 'vitest';
import {
  sessionStats,
  roomPresence,
  expFreshTrack,
  expHold,
  expResume,
  expToNext,
  expRate,
  expSummary,
  expView,
  expPlace,
  expMap,
  expRecord,
  mainOf,
  parseOf,
  parseTier,
  newTrack,
  resolveRead,
  trackRead,
  type RawRead,
} from '../src/exp';

const R = (
  lv: string | string[],
  exp: string | string[] | null,
  pct: string | string[],
): RawRead => ({
  lv: Array.isArray(lv) ? lv : [lv],
  exp: exp === null ? [] : Array.isArray(exp) ? exp : [exp],
  pct: Array.isArray(pct) ? pct : [pct],
});

describe('EXP table', () => {
  it('matches the published Classic World numbers', () => {
    expect(expToNext(1)).toBe(15);
    expect(expToNext(6)).toBe(372);
    expect(expToNext(30)).toBe(95_700);
    expect(expToNext(49)).toBe(655_200);
    expect(expToNext(69)).toBe(1_955_750);
    expect(expToNext(70)).toBe(2_062_925);
    expect(expToNext(89)).toBe(5_684_790);
    expect(expToNext(99)).toBe(9_482_161_548);
  });
});

describe('reading the status bar', () => {
  it('accepts the level 72 screenshot (1,256 [0.05%])', () => {
    expect(resolveRead(R('72', '1,256', '0.05'))).toEqual({
      lv: 72,
      exp: 1256,
      exact: true,
    });
    expect(resolveRead(R('72', '1.256', '0.05%'))).toEqual({
      lv: 72,
      exp: 1256,
      exact: true,
    });
  });
  it('uses the percentage when the number is hidden (level 69, 87.30%)', () => {
    const r = resolveRead(R('69', null, '87.30'))!;
    expect(r.lv).toBe(69);
    expect(r.exact).toBe(false);
    expect(Math.floor((r.exp * 10000) / expToNext(69))).toBe(8730);
  });
  it('falls back to the percentage when the number is garbled but the level was read', () => {
    const r = resolveRead(R('72', '7,256', '0.05'))!;
    expect(r.lv).toBe(72);
    expect(r.exact).toBe(false);
    expect(resolveRead(R([], '7,256', '0.05'))).toBeNull();
  });
  it('picks the runner-up guess that makes number and percentage agree', () => {
    expect(resolveRead(R('72', ['1,856', '1,256'], '0.05'))).toEqual({
      lv: 72,
      exp: 1256,
      exact: true,
    });
  });
  it('works out the level from the number when the level digits were misread', () => {
    // 1,147,608 is 50.00% only at level 72. (A tiny number like 1,256 fits several levels: no guess then.)
    expect(resolveRead(R('78', '1,147,608', '50.00'))?.lv).toBe(72);
    expect(resolveRead(R('78', '1,256', '0.05'))).toBeNull();
  });
  it('rejects junk', () => {
    expect(resolveRead(R('72', null, 'x'))).toBeNull();
    expect(resolveRead(R('0', null, '10.00'))).toBeNull();
    expect(resolveRead({} as RawRead)).toBeNull();
  });
});

describe('tracking', () => {
  const T = expToNext(72);
  const pct = (exp: number) => {
    const p = Math.floor((exp * 10000) / T);
    return `${Math.floor(p / 100)}.${String(p % 100).padStart(2, '0')}`;
  };
  const read = (exp: number, lv = 72) =>
    R(
      String(lv),
      exp.toLocaleString('en-US'),
      lv === 72
        ? pct(exp)
        : (() => {
            const t = expToNext(lv);
            const p = Math.floor((exp * 10000) / t);
            return `${Math.floor(p / 100)}.${String(p % 100).padStart(2, '0')}`;
          })(),
    );

  it('shows nothing until a second reading backs up the first', () => {
    const t = newTrack(0);
    trackRead(t, read(1256), 0);
    expect(expView(t, 0, false)).toBeNull();
    trackRead(t, read(2000), 2000);
    expect(expView(t, 2000, false)?.lv).toBe(72);
  });

  it('measures EXP/hr from steady kills', () => {
    const t = newTrack(0);
    let exp = 1000;
    for (let s = 0; s <= 20 * 60; s += 2) {
      trackRead(t, read(exp), s * 1000);
      exp += 400;
    } // 400 per 2 s = 720k/hr
    const r = expRate(t, 20 * 60_000)!;
    expect(Math.abs(r - 720_000)).toBeLessThan(3000);
    const v = expView(t, 20 * 60_000, true)!;
    expect(v.st).toBe('live');
    expect(v.eta).toBeGreaterThan(0);
  });

  it('ignores a single misread spike, but accepts a real big jump once it is confirmed', () => {
    const t = newTrack(0);
    trackRead(t, read(10_000), 0);
    trackRead(t, read(10_400), 2000);
    // A reading that jumps by 20% of the level is held back...
    trackRead(t, read(10_400 + Math.floor(T * 0.2)), 4000);
    expect(expView(t, 4000, false)!.pct).toBe(Math.floor((10_400 * 10000) / T));
    // ...and dropped when the next reading carries on from the old value.
    trackRead(t, read(10_800), 6000);
    expect(expView(t, 6000, false)!.pct).toBe(Math.floor((10_800 * 10000) / T));
    // A real jump (quest turn-in) followed by a reading that continues from it is accepted.
    const big = 10_800 + Math.floor(T * 0.2);
    trackRead(t, read(big), 8000);
    trackRead(t, read(big + 300), 10_000);
    expect(expView(t, 10_000, false)!.pct).toBe(
      Math.floor(((big + 300) * 10000) / T),
    );
  });

  it('counts a level-up and keeps the rate going across it', () => {
    const t = newTrack(0);
    let exp = T - 4000;
    trackRead(t, read(exp), 0);
    exp += 1000;
    trackRead(t, read(exp), 2000);
    trackRead(t, read(500, 73), 4000); // 2,500 EXP over the line
    const v = expView(t, 4000, false)!;
    expect(v.lv).toBe(73);
    expect(v.up).toBe(4000);
    expect(t.g).toBe(1000 + 3000 + 500);
  });

  it('marks a death and leaves the lost EXP out of the rate', () => {
    const t = newTrack(0);
    trackRead(t, read(500_000), 0);
    trackRead(t, read(500_400), 2000);
    const g = t.g;
    const after = 500_400 - Math.floor(T * 0.1);
    trackRead(t, read(after), 4000); // held until backed up
    trackRead(t, read(after + 200), 6000);
    const v = expView(t, 6000, false)!;
    expect(v.died?.lostPct).toBeCloseTo(10, 0);
    expect(t.g).toBe(g + 200);
  });

  it('treats percentage wobble when the number disappears as noise, not a death', () => {
    const t = newTrack(0);
    const T69 = expToNext(69);
    const e = Math.floor(T69 * 0.873) + 50;
    trackRead(t, R('69', e.toLocaleString('en-US'), '87.30'), 0);
    trackRead(t, R('69', null, '87.30'), 2000);
    trackRead(t, R('69', null, '87.31'), 4000);
    expect(expView(t, 4000, false)?.died).toBeUndefined();
    expect(expView(t, 4000, false)?.pct).toBe(8731);
  });

  it('goes paused when readings stop, and gives a session summary', () => {
    const t = newTrack(0);
    let exp = 1000;
    for (let s = 0; s <= 15 * 60; s += 2) {
      trackRead(t, read(exp), s * 1000);
      exp += 300;
    }
    expect(expView(t, 15 * 60_000 + 90_000, false)!.st).toBe('paused');
    const sum = expSummary(t, 16 * 60_000)!;
    expect(sum.fromLv).toBe(72);
    expect(sum.avg).toBeGreaterThan(500_000);
  });

  it('a lost game window shows as lost until readings come back', () => {
    const t = newTrack(0);
    trackRead(t, read(1000), 0);
    trackRead(t, read(1400), 2000);
    t.lost = true;
    expect(expView(t, 3000, false)!.st).toBe('lost');
    trackRead(t, read(1800), 4000);
    expect(expView(t, 4000, false)!.st).toBe('live');
  });
});

describe('unclear digits with only the percentage', () => {
  it('picks the guess that carries on from the last reading', () => {
    const T69 = expToNext(69);
    const t = newTrack(0);
    trackRead(t, R('69', null, '87.29'), 0);
    trackRead(t, R('69', null, '87.29'), 2000);
    // The reader isn't sure whether the first digit is 8 or 6 (blurry window).
    trackRead(t, R([], null, ['67.30', '87.30']), 4000);
    expect(expView(t, 4000, false)!.pct).toBe(8730);
    expect(expView(t, 4000, false)!.lv).toBe(69);
    expect(T69).toBeGreaterThan(0);
  });
  it('keeps the known level when the level digits can’t be read, and spots a level-up', () => {
    const t = newTrack(0);
    trackRead(t, R('69', null, '99.90'), 0);
    trackRead(t, R('69', null, '99.95'), 2000);
    trackRead(t, R([], null, '0.10'), 4000);
    expect(expView(t, 4000, false)!.lv).toBe(69); // a level-up from the percentage alone waits for a second reading
    trackRead(t, R([], null, '0.12'), 6000);
    expect(expView(t, 6000, false)!.lv).toBe(70);
  });
});

describe('level digits the reader doesn’t know yet', () => {
  it('a partly read level ("7?") plus number and % finds the level', () => {
    // 1,256 is 0.05% at both 72 and 73; "7?" alone can't say which, but at 50% only one fits.
    expect(resolveRead(R('7?', '1,147,608', '50.00'))?.lv).toBe(72);
    const why = {text: ''};
    expect(resolveRead(R('7?', '1,256', '0.05'), null, why)).toBeNull();
    expect(why.text).toMatch(/level digits/);
  });
  it('says why a reading was rejected', () => {
    const t = newTrack(0);
    trackRead(t, R([], '9,999', '0.05'), 0);
    expect(t.why).toMatch(/don’t agree/);
    trackRead(t, R('72', '1,256', '0.05'), 2000);
    expect(t.why).toMatch(/second reading/);
  });
});

describe('a Lv 50 Hunter on a Mac (reports from a tester)', () => {
  it('329,712 [46.46%] is Lv 50: the game rounds the % (46.4569 → 46.46), and the level comes from the table', () => {
    expect(resolveRead(R('??', '329,712', '46.46'))).toEqual({
      lv: 50,
      exp: 329712,
      exact: true,
    });
    expect(resolveRead(R('??', '328,126', '46.23'))).toEqual({
      lv: 50,
      exp: 328126,
      exact: true,
    });
    expect(resolveRead(R('??', '323,793', '45.62'))).toEqual({
      lv: 50,
      exp: 323793,
      exact: true,
    });
  });
});

describe('EXP/hr across a level-up', () => {
  // A steady player levels up. Some level digits are still unknown to the reader ("5?"),
  // and the number may be hidden. The level and EXP/hr must stay right throughout.
  function sim(
    start: number,
    rate: number,
    lvText: (lv: number) => string[],
    showNum: boolean,
  ) {
    const t = newTrack(0);
    let lv = start,
      exp = Math.floor(expToNext(start) * 0.97);
    let worst = 0,
      wrongLv = 0,
      levelled = false;
    for (let s = 10; s <= 30 * 60; s += 10) {
      exp += Math.round((rate / 3600) * 10);
      if (exp >= expToNext(lv)) {
        exp -= expToNext(lv);
        lv++;
        levelled = true;
      }
      const pct = Math.floor((exp * 10000) / expToNext(lv));
      const p = `${Math.floor(pct / 100)}.${String(pct % 100).padStart(2, '0')}%`;
      trackRead(
        t,
        {lv: lvText(lv), exp: showNum ? [String(exp)] : [], pct: [p]},
        s * 1000,
      );
      const v = expView(t, s * 1000, false);
      if (!v) continue;
      if (v.lv !== lv) wrongLv++;
      if (v.rate !== null)
        worst = Math.max(worst, Math.abs(v.rate - rate) / rate);
    }
    return {worst, wrongLv, levelled};
  }
  const cases: Array<
    [string, number, number, (l: number) => string[], boolean]
  > = [
    [
      '50→51, "1" unknown, number shown',
      50,
      90_000,
      l => [String(l).replace('1', '?')],
      true,
    ],
    [
      '50→51, "1" unknown, % only',
      50,
      90_000,
      l => [String(l).replace('1', '?')],
      false,
    ],
    [
      '72→73, "3" unknown, number shown',
      72,
      268_000,
      l => [String(l).replace('3', '?')],
      true,
    ],
    [
      '72→73, "3" unknown, % only',
      72,
      268_000,
      l => [String(l).replace('3', '?')],
      false,
    ],
    ['72→73, digits known, number shown', 72, 268_000, l => [String(l)], true],
  ];
  for (const [name, start, rate, lvText, showNum] of cases) {
    it(name, () => {
      const r = sim(start, rate, lvText, showNum);
      expect(r.levelled).toBe(true);
      expect(r.wrongLv).toBeLessThanOrEqual(1); // one reading while a level-up is confirmed
      expect(r.worst).toBeLessThan(0.09); // the steady rate looks back ~2 min, so %-only steps wobble it more
    });
  }
});

describe('a jump forward after missed readings', () => {
  it('keeps the session, and doesn’t count the jump as EXP/hr', () => {
    const t = newTrack(0);
    const T = expToNext(72);
    const send = (at: number, lv: number, exp: number) => {
      const p = Math.floor((exp * 10000) / expToNext(lv));
      trackRead(
        t,
        {
          lv: [String(lv)],
          exp: [String(exp)],
          pct: [`${Math.floor(p / 100)}.${String(p % 100).padStart(2, '0')}`],
        },
        at * 1000,
      );
    };
    let e = 7000;
    for (let s = 0; s <= 600; s += 10) {
      send(s, 72, e);
      e += 745;
    } // ~268k/hr
    const since = expView(t, 600_000, true)!.me!.since;
    // The overlay missed readings: next it sees 99.98%, then the next level.
    send(610, 72, T - 400);
    send(612, 72, T - 400);
    send(614, 73, 2900);
    send(616, 73, 2900);
    const v = expView(t, 616_000, true)!;
    expect(v.lv).toBe(73);
    expect(v.me!.since).toBe(since);
    expect(v.rate!).toBeLessThan(400_000);
  });
});

describe('the steady rate and "now"', () => {
  const T = expToNext(72);
  const read = (exp: number) => ({
    lv: ['72'],
    exp: [String(exp)],
    pct: [
      `${Math.floor((exp * 10000) / T / 100)}.${String(Math.floor((exp * 10000) / T) % 100).padStart(2, '0')}%`,
    ],
  });
  // Kill waves: 3 kills in the first 3 s of every 8 s, ~270k/hr. AFK from 30 to 36 min.
  function run(untilS: number) {
    const t = newTrack(0);
    let exp = 100_000;
    for (let s = 0; s <= untilS; s += 2) {
      const m = s / 60;
      if (!(m >= 30 && m < 36) && s % 8 < 4) exp += 300;
      trackRead(t, read(exp), s * 1000);
    }
    return t;
  }
  it('reads about right when training steadily', () => {
    const t = run(25 * 60);
    const v = expView(t, 25 * 60_000, true)!;
    expect(Math.abs(v.rate! - 270_000) / 270_000).toBeLessThan(0.06);
    expect(Math.abs(v.now! - 270_000) / 270_000).toBeLessThan(0.1);
    expect(v.quiet).toBeUndefined();
  });
  it('shows a stop within 3 minutes, and flags it', () => {
    const t = run(33 * 60);
    const v = expView(t, 33 * 60_000, true)!;
    expect(v.now).toBe(0);
    expect(v.rate!).toBeLessThan(270_000 * 0.4); // a 10-minute average would still say ~190k
    expect(v.quiet).toBe(3);
  });
  it('recovers within a few minutes of training again', () => {
    const t = run(40 * 60);
    const v = expView(t, 40 * 60_000, true)!;
    expect(v.rate!).toBeGreaterThan(270_000 * 0.7);
    expect(v.quiet).toBeUndefined();
  });
  it('a 3 misread as 5 (with a misread number that fits 75) doesn’t move a Lv 73 player', () => {
    const raw = {
      lv: ['75'],
      exp: ['4,608', '4,606', '4,808', '4.608', '4,806', '4.606'],
      pct: ['0.19', '0.18'],
    };
    expect(resolveRead(raw, {lv: 73, exp: 3000, exact: true})).toEqual({
      lv: 73,
      exp: 4608,
      exact: true,
    });
  });
  it('training: no idle, with a time to level', () => {
    const v = expView(run(25 * 60), 25 * 60_000, true)!;
    expect(v.idle).toBeUndefined();
    expect(v.eta).toBeGreaterThan(0);
    expect(v.awayAt).toBeUndefined();
  });
  it('idle after a minute with no EXP, keeping the last pace for time to level', () => {
    const v = expView(run(34 * 60), 34 * 60_000, true)!;
    expect(v.idle).toBe(4);
    // The steady rate has dropped, but the "last pace" estimate stays close to the training one.
    const t = run(29.9 * 60);
    const before = expView(t, Math.floor((29.9 * 60) / 2) * 2000, true)!;
    expect(Math.abs(v.lastEta! - before.eta!)).toBeLessThanOrEqual(
      Math.ceil(before.eta! * 0.1) + 1,
    );
    expect(v.eta!).toBeGreaterThan(v.lastEta!);
  });
  it('away once readings stop, from when they stopped', () => {
    const t = run(20 * 60);
    const v = expView(t, 20 * 60_000 + 5 * 60_000, true)!;
    expect(v.st).toBe('paused');
    expect(v.awayAt).toBe(20 * 60_000);
  });
  it('pause: frozen while paused, and the session carries on as if it never happened', () => {
    const t = run(20 * 60);
    const before = expView(t, 20 * 60_000, true)!;
    expHold(t, 20 * 60_000);
    const held = expView(t, 50 * 60_000, true)!; // a 30-minute town run
    expect(held.held).toBe(20 * 60_000);
    expect(held.st).toBe('paused');
    expect(held.me!.avg).toBe(before.me!.avg);
    expect(held.me!.g).toBe(before.me!.g);
    expect(held.idle).toBeUndefined();
    expResume(t, 50 * 60_000);
    // Training again: readings carry on from the same EXP, 30 minutes later.
    let exp = t.cur!.exp;
    for (let s = 50 * 60 + 2; s <= 55 * 60; s += 2) {
      if (s % 8 < 4) exp += 300;
      trackRead(t, read(exp), s * 1000);
    }
    const after = expView(t, 55 * 60_000, true)!;
    expect(after.held).toBeUndefined();
    expect(Math.abs(after.me!.avg! - 270_000) / 270_000).toBeLessThan(0.08); // the pause didn't drag it down
    expect(Math.abs(after.rate! - 270_000) / 270_000).toBeLessThan(0.1);
    expect(after.me!.g).toBeGreaterThan(before.me!.g);
    expect(expSummary(t, 55 * 60_000)!.ms).toBeLessThan(26 * 60_000); // paused time isn't session time
  });
  it('reset: a new session that shows at once, at the same level, with nothing earned', () => {
    const t = expFreshTrack(run(10 * 60), 10 * 60_000);
    const v = expView(t, 10 * 60_000 + 2000, true)!;
    expect(v.lv).toBe(72);
    expect(v.me!.g).toBe(0);
    expect(v.rate).toBeNull();
  });
  it('session EXP is the EXP earned', () => {
    const v = expView(run(10 * 60), 10 * 60_000, true)!;
    expect(v.me!.g).toBe(150 * 300); // 300 EXP on half of the 2-second readings over 10 minutes
  });
  it('the graph: one bar per minute of real EXP, as EXP/hr', () => {
    const t = run(20 * 60);
    const m = expView(t, 20 * 60_000, true)!.me!;
    expect(m.bars.length).toBe(20);
    // 300 EXP on half the 2-second readings = 4,500 EXP a minute = 270k/hr
    for (const b of m.bars.slice(1))
      expect(Math.abs(b! - 270_000)).toBeLessThanOrEqual(18_000);
    expect(m.barEnd).toBe(20 * 60_000);
  });
  it('the graph: the running 30 s comes with it, for the bar that grows live', () => {
    const t = run(20 * 60 + 20); // 20 s into a new slot
    const m = expView(t, 20 * 60_000 + 20_000, true)!.me!;
    expect(m.barEnd).toBe(20 * 60_000);
    // 300 EXP on half the readings: about 1,500 EXP in 20 s
    expect(m.cur).toBeGreaterThan(900);
    expect(m.cur).toBeLessThan(2100);
  });
  it('the report: EXP for every minute of the whole session (paused time left out), and where you were', () => {
    const t = run(10 * 60);
    expPlace(t, 10 * 60_000, 'Wolf room');
    expHold(t, 10 * 60_000);
    expResume(t, 15 * 60_000);
    let exp = t.cur!.exp;
    for (let s = 15 * 60 + 2; s <= 90 * 60; s += 2) {
      if (s % 8 < 4) exp += 300;
      trackRead(t, read(exp), s * 1000);
    }
    const r = expRecord(t);
    expect(r.mn.length).toBe(86); // 90 minutes less the 5 paused: more than the graph's last hour
    const total = r.mn.reduce<number>((a, b) => a + (b ?? 0), 0);
    expect(Math.abs(total - t.g)).toBeLessThan(1);
    expect(r.pl[0]).toEqual([0, '']); // on your own until the room
    expect(r.pl.at(-1)![1]).toBe('Wolf room');
    expPlace(t, 90 * 60_000, '');
    expect(expRecord(t).pl.at(-1)![1]).toBe('');
  });
  it('the graph: 30-second bars for the last 15 minutes', () => {
    const t = run(20 * 60);
    const m = expView(t, 20 * 60_000, true)!.me!;
    expect(m.bars15.length).toBe(30);
    const mean = m.bars15.reduce((a, b) => a! + b!, 0)! / 30;
    expect(Math.abs(mean - 270_000)).toBeLessThan(15_000);
    // 2 slots make each minute
    expect(
      Math.abs(
        m.bars15.slice(-2).reduce((a, b) => a! + b!, 0)! / 2 - m.bars.at(-1)!,
      ),
    ).toBeLessThan(2);
  });
  it('the graph: paused minutes are a gap, a death is marked', () => {
    const t = run(10 * 60);
    expHold(t, 10 * 60_000);
    expResume(t, 15 * 60_000);
    let exp = t.cur!.exp;
    for (let s = 15 * 60 + 2; s <= 18 * 60; s += 2) {
      if (s % 8 < 4) exp += 300;
      trackRead(t, read(exp), s * 1000);
    }
    const lost = exp - Math.floor(T * 0.05);
    trackRead(t, read(lost), 18 * 60_000 + 2000); // died
    trackRead(t, read(lost), 18 * 60_000 + 4000);
    for (let s = 18 * 60 + 6; s <= 21 * 60; s += 2)
      trackRead(t, read(lost), s * 1000);
    const m = expView(t, 21 * 60_000, true)!.me!;
    expect(m.bars.slice(11, 15)).toEqual([null, null, null, null]); // paused 11:00 to 15:00
    expect(m.bars[16]).toBeGreaterThan(200_000);
    expect(m.marks).toContainEqual([18, 'd']);
    expect(
      m.marks15.some(([i, k]) => k === 'd' && i === m.bars15.length - 6),
    ).toBe(true); // died 2:58 before the end
    expect(m.bars[19]).toBe(0);
  });
  it('the meter: session, last 15 minutes and deaths', () => {
    const t = run(20 * 60);
    const exp = t.cur!.exp;
    const lost = exp - Math.floor(T * 0.05);
    trackRead(t, read(lost), 20 * 60_000 + 2000);
    trackRead(t, read(lost), 20 * 60_000 + 4000);
    const st = sessionStats(t, 21 * 60_000)!;
    expect(Math.abs(st.r15! - 270_000)).toBeLessThan(25_000);
    expect(Math.abs(st.g15 - 15 * 4500)).toBeLessThan(6000);
    expect(st.d).toBe(1);
    expect(st.d15).toBe(1);
    expect(st.dl).toBeCloseTo(5, 0);
    expect(st.fromLv).toBe(72);
    expect(st.fromPct).toBe(Math.floor((t.first!.exp * 10000) / T));
    expect(expView(t, 21 * 60_000, false, true)!.graph!.bars.length).toBe(21);
    expect(expView(t, 21 * 60_000, false)!.graph).toBeUndefined();
    expect(expView(t, 21 * 60_000, false)!.ses!.g).toBe(st.g);
  });
  it('the graph: slots kept at another step start over', () => {
    const t = run(10 * 60);
    t.slMs = 15_000;
    expect(expView(t, 10 * 60_000, true)!.me!.bars).toEqual([]);
    trackRead(t, read(t.cur!.exp + 300), 10 * 60_000 + 2000);
    expect(t.slMs).toBe(30_000);
    expect(t.sl).toEqual([]);
  });
  it('the graph: gone over an hour shows an empty hour', () => {
    const t = run(10 * 60);
    const m = expView(t, 200 * 60_000, true)!.me!;
    expect(m.bars.length).toBe(60);
    expect(m.bars.every(b => b === null)).toBe(true);
  });

  describe('rooms: who is here', () => {
    const M = 60_000;
    it('closed everything: away (the room adds a short grace)', () => {
      expect(roomPresence({open: false, now: 10 * M, minute: M})).toEqual({
        here: false,
      });
    });
    it('overlay open and training: here', () => {
      const t = run(10 * 60);
      expect(
        roomPresence({open: true, track: t, now: 10 * M, minute: M}),
      ).toEqual({here: true});
    });
    it('overlay open but no EXP for an hour: away from the hour mark', () => {
      const t = run(10 * 60);
      let last = 0;
      for (let i = 1; i < t.hist.length; i++)
        if (t.hist[i].g > t.hist[i - 1].g) last = t.hist[i].at;
      expect(
        roomPresence({open: true, track: t, now: last + 59 * M, minute: M})
          .here,
      ).toBe(true);
      expect(
        roomPresence({open: true, track: t, now: last + 75 * M, minute: M}),
      ).toEqual({here: false, since: last + 60 * M});
    });
    it('open, not sharing EXP: here', () => {
      expect(roomPresence({open: true, now: 500 * M, minute: M})).toEqual({
        here: true,
      });
    });
    it('paused with the overlay open: here for 2 hours, then away', () => {
      const t = run(10 * 60);
      expHold(t, 10 * M);
      expect(
        roomPresence({open: true, track: t, now: 100 * M, minute: M}),
      ).toEqual({here: true}); // past the idle hour, but paused
      expect(
        roomPresence({open: true, track: t, now: 131 * M, minute: M}),
      ).toEqual({here: false, since: 130 * M});
    });
    it('paused and closed the app: the usual away', () => {
      const t = run(10 * 60);
      expHold(t, 10 * M);
      expect(
        roomPresence({open: false, track: t, now: 20 * M, minute: M}),
      ).toEqual({here: false});
    });
  });
});

describe('session maps and parses', () => {
  it('records the map by minute and finds the main one', () => {
    const t = newTrack(0);
    const T = 2295216;
    const rd = (exp: number) => ({
      lv: ['72'],
      exp: [String(exp)],
      pct: [
        `${Math.floor((exp * 10000) / T / 100)}.${String(Math.floor((exp * 10000) / T) % 100).padStart(2, '0')}%`,
      ],
    });
    let exp = 100_000;
    for (let s = 0; s <= 30 * 60; s += 2) {
      if (s === 10 * 60) expMap(t, s * 1000, 'drake-hunting-ground');
      if (s % 8 < 4) exp += 300;
      trackRead(t, rd(exp), s * 1000);
    }
    expect(t.mp).toEqual([[0, 'drake-hunting-ground']]); // picked late: counts for the whole session
    expMap(t, 20 * 60_000, 'wolf-territory');
    expect(t.mp).toEqual([
      [0, 'drake-hunting-ground'],
      [20, 'wolf-territory'],
    ]);
    expect(mainOf(t.mp!, 30)).toBe('drake-hunting-ground');
    expect(
      mainOf(
        [
          [0, 'a'],
          [5, 'b'],
        ],
        30,
      ),
    ).toBe('b');
    expect(
      mainOf(
        [
          [0, 'a'],
          [20, 'b'],
        ],
        30,
      ),
    ).toBe('a');
  });
  it('parses: the fastest is 100, otherwise the share you beat; none with too few sessions', () => {
    const pool = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000];
    expect(parseOf(1000, pool)).toBe(100);
    expect(parseOf(950, pool)).toBe(90);
    expect(parseOf(50, pool)).toBe(0);
    expect(parseOf(500, [1, 2, 3])).toBeNull();
    expect([100, 99, 96, 80, 60, 30, 10].map(parseTier)).toEqual([
      'gold',
      'pink',
      'orange',
      'purple',
      'blue',
      'green',
      'grey',
    ]);
  });
});
