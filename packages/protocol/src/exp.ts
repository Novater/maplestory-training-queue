// EXP tracking. The overlay reads the game's status bar and sends the raw text it saw
// (with runner-up guesses for unclear characters). Everything else happens here, on the
// server: parsing, checks, level-ups, deaths, the rolling rate and the session summary.
// Nothing is shown to anyone until a reading has passed these checks.

/** EXP needed to go from `lv` to `lv + 1` in MapleStory Classic World (1–99). */
export function expToNext(level: number): number {
  return TABLE[level] ?? 0;
}
const TABLE: number[] = [0];
for (let level = 1; level <= 99; level++) {
  if (level <= 5) TABLE[level] = (Math.floor((level * level) / 2) + 15) * level;
  else if (level <= 50) {
    const q = Math.floor((level * level) / 3);
    TABLE[level] = (q + 19) * q;
  } else if (level <= 89) TABLE[level] = Math.floor(TABLE[level - 1] * 1.0548);
  else TABLE[level] = Math.floor(TABLE[level - 1] * 2.1);
}
/** Total EXP earned from level 1 up to the start of `lv`. */
const CUMULATIVE_EXP: number[] = [0, 0];
for (let level = 2; level <= 100; level++)
  CUMULATIVE_EXP[level] = CUMULATIVE_EXP[level - 1] + TABLE[level - 1];
export const MAX_LEVEL = 100;

/** What the overlay read off the screen: candidate strings for each field, best guess first. */
export interface RawRead {
  lv: string[];
  /** Empty when the game hides the number (only the percentage shows). */
  exp: string[];
  pct: string[];
}

/** A reading that passed the checks on its own. */
export interface Reading {
  lv: number;
  /** EXP into the current level (estimated from the percentage when the number is hidden). */
  exp: number;
  /** The number was on screen and agreed with the percentage. */
  exact: boolean;
}

const digits = (s: string) =>
  /^[0-9][0-9.,]*$/.test(s) ? Number(s.replace(/[.,]/g, '')) : NaN;
function parsePercent(s: string): number | null {
  const m = /^(\d{1,3})[.,](\d{2})%?$/.exec(s.trim());
  if (!m) return null;
  const v = Number(m[1]) * 100 + Number(m[2]); // hundredths of a percent
  return v <= 10000 ? v : null;
}
/** The percentage as we show it (two decimals, cut off). */
const shownPercent = (exp: number, level: number) =>
  Math.floor((exp * 10000) / TABLE[level]);
/**
 * Does this number match the percentage the game showed? The game rounds to two decimals
 * (329,712 of 709,716 = 46.4569% shows as 46.46%); accept a cut-off reading as well.
 */
const agrees = (exp: number, level: number, p: number) => {
  const x = (exp * 10000) / TABLE[level];
  return Math.floor(x) === p || Math.round(x) === p;
};

/**
 * Turn the raw text into one reading, or null when nothing checks out. With the number on
 * screen, number ÷ level-table must give the displayed percentage; that also confirms (or
 * works out) the level. With only the percentage, the level has to be read.
 */
const total = (r: {lv: number; exp: number}) => CUMULATIVE_EXP[r.lv] + r.exp;
/** b follows on from a: no real drop, and no more than a normal step's gain (3% of a level). */
function carriesOn(
  a: {lv: number; exp: number},
  b: {lv: number; exp: number},
): boolean {
  const d = total(b) - total(a);
  return d >= -noise(a.lv) * 2 && d <= TABLE[a.lv] * 0.03;
}

export function resolveRead(
  raw: RawRead,
  near?: Reading | null,
  reason?: {text: string},
): Reading | null {
  const take = (a: unknown) =>
    Array.isArray(a)
      ? a
          .filter((x): x is string => typeof x === 'string' && x.length <= 16)
          .slice(0, 6)
      : [];
  // Level text may have "?" for a digit the reader didn't recognise: "7?" means 70–79.
  const pats = take(raw?.lv).filter(x => /^[\d?]{1,2}$/.test(x));
  const fitsPat = (level: number) =>
    !pats.length ||
    pats.some(
      p =>
        p.length === String(level).length &&
        [...p].every((digit, i) => digit === '?' || digit === String(level)[i]),
    );
  let levels = pats
    .filter(x => !x.includes('?'))
    .map(Number)
    .filter(n => Number.isInteger(n) && n >= 1 && n <= 99);
  const exps = take(raw?.exp)
    .map(digits)
    .filter(n => Number.isFinite(n) && n >= 0);
  const pcts = take(raw?.pct)
    .map(parsePercent)
    .filter((n): n is number => n !== null);
  const fail = (w: string) => {
    if (reason) reason.text = w;
    return null;
  };
  if (!pcts.length) return fail('no EXP % was read');
  // First, a reading that simply carries on from the last one (same level or the next), using
  // any of the number's candidates: a misread level digit (a 3 read as 5) plus a misread
  // alternative number that happens to fit that wrong level mustn't move the player's level.
  if (near && exps.length) {
    for (const e of exps)
      for (const level of [near.lv, near.lv + 1])
        if (
          level <= 99 &&
          e < TABLE[level] &&
          pcts.some(p => agrees(e, level, p)) &&
          carriesOn(near, {lv: level, exp: e})
        )
          return {lv: level, exp: e, exact: true};
  }
  for (const percent of pcts) {
    for (const e of exps) {
      for (const level of levels)
        if (e < TABLE[level] && agrees(e, level, percent))
          return {lv: level, exp: e, exact: true};
    }
  }
  // Number and percentage agree but the level digits didn't: the table says which level it is.
  for (const percent of pcts) {
    for (const exp of exps) {
      const fit = [];
      for (let level = 1; level <= 99; level++)
        if (fitsPat(level) && exp < TABLE[level] && agrees(exp, level, percent))
          fit.push(level);
      // Level digits misread outright: any level, as long as only one fits.
      if (!fit.length)
        for (let level = 1; level <= 99; level++)
          if (exp < TABLE[level] && agrees(exp, level, percent))
            fit.push(level);
      if (fit.length === 1 && (percent > 0 || exp > 0))
        return {lv: fit[0], exp: exp, exact: true};
      // Several levels fit a small number (just after a level-up, say): the level that carries
      // on from the last reading wins, then the one we already know, then the next one.
      if (near) {
        const continuing = fit.find(level =>
          carriesOn(near, {lv: level, exp: exp}),
        );
        if (continuing) return {lv: continuing, exp: exp, exact: true};
        if (fit.includes(near.lv)) return {lv: near.lv, exp: exp, exact: true};
        if (fit.includes(near.lv + 1))
          return {lv: near.lv + 1, exp: exp, exact: true};
      }
    }
  }
  if (exps.length) {
    // A number was read but nothing agreed: a misread, or a level that's not clear yet.
    const anyFit = exps.some(e =>
      pcts.some(p => {
        for (let level = 1; level <= 99; level++)
          if (e < TABLE[level] && agrees(e, level, p)) return true;
        return false;
      }),
    );
    if (anyFit)
      return fail(
        'the level digits can’t be read yet and the EXP fits more than one level',
      );
    // A garbled number (a blurry window): with the level read, the percentage alone will do.
    // Less precise, and still checked against the readings before it.
    if (!levels.length)
      return fail(
        'the EXP number and % don’t agree (a misread), and the level can’t be read',
      );
  }
  // Only the percentage. The level comes from the screen, or from what we knew a moment ago
  // (a big drop in the percentage then means a level-up).
  // (A partly read level, "7?", still narrows it down.)
  if (!levels.length && near) {
    levels = [near.lv, near.lv + 1].filter(l => l <= 99 && fitsPat(l));
    if (!levels.length) levels = [near.lv];
  }
  if (!levels.length) {
    // Only the percentage and a partly read level: fine if just one level fits the pattern.
    const only = pats.length
      ? Array.from({length: 99}, (_, i) => i + 1).filter(fitsPat)
      : [];
    if (only.length === 1) levels = only;
    else
      return fail(
        'the level digits can’t be read yet, and the EXP number is hidden',
      );
  }
  const options: Reading[] = [];
  for (const percent of pcts) {
    if (percent >= 10000) continue;
    let level = levels[0];
    if (
      near &&
      level === near.lv &&
      !take(raw?.lv).length &&
      percent + 5000 < shownPercent(near.exp, near.lv) &&
      near.lv < 99
    )
      level = near.lv + 1;
    options.push({
      lv: level,
      exp: Math.ceil((percent * TABLE[level]) / 10000),
      exact: false,
    });
    for (const other of levels.slice(1))
      options.push({
        lv: other,
        exp: Math.ceil((percent * TABLE[other]) / 10000),
        exact: false,
      });
  }
  if (!options.length) return null;
  if (!near) return options[0];
  // Unclear digits: the guess that carries on from the last reading is the likely one.
  return options.find(o => carriesOn(near, o)) ?? options[0];
}

// ---------------- per-player tracking ----------------

export interface ExpPoint {
  at: number;
  g: number;
}
export interface ExpTrack {
  /** The last accepted reading. */
  cur: (Reading & {at: number}) | null;
  /** A reading that didn't fit the last one, waiting for the next reading to back it up. */
  pending: (Reading & {at: number}) | null;
  /** EXP gained so far this session (deaths aren't subtracted), over time. */
  hist: ExpPoint[];
  g: number;
  first: {at: number; lv: number; exp: number} | null;
  lastMsg: number;
  lost: boolean;
  best: number;
  /** Rate snapshots, one every 30 s, for the owner's graph; null marks a death. */
  spark: Array<number | null>;
  sparkAt: number;
  levelUpAt: number | null;
  death: {at: number; lostPct: number} | null;
  /** EXP earned in each 30 seconds, oldest first (the last hour); null: no readings then (paused, away). */
  sl?: Array<number | null>;
  /** The 30 seconds being filled: when they started, EXP so far, and whether any reading came in. */
  slAt?: number;
  slG?: number;
  slSeen?: boolean;
  /** The slot length these slots were kept at (a change of step starts the graph over). */
  slMs?: number;
  /** Deaths and level-ups in the last hour, for marks on the graph. */
  marks?: Array<{at: number; k: 'd' | 'l'}>;
  /** The whole session for its report: EXP earned each minute since it began (null: no readings
   *  that minute, e.g. paused), deaths and level-ups by minute, and where you were (room name, or ''). */
  mn?: Array<number | null>;
  sm?: Array<[number, 'd' | 'l']>;
  pl?: Array<[number, string]>;
  /** Which map (an id from MAPS, or '' if not said), by minute, like pl. */
  mp?: Array<[number, string]>;
  /** The overlay said "in town" (not a training map) at some point: a map found later doesn't count for earlier minutes. */
  mpTown?: true;
  /** Who was in your in-game party, by minute (read off the game's party HP bars): see expParty. */
  py?: Array<[number, string]>;
  /** Deaths this session, and the EXP % they cost. */
  deaths?: number;
  lostPct?: number;
  /** Why nothing is shown yet (for the player's own "What the overlay sees"). */
  why?: string;
  /** The most EXP reached (as a running total); only going past it counts as EXP earned. */
  top?: number;
  /** Milliseconds actually sharing (pauses over a minute left out), for the average. */
  act?: number;
  /** The steady EXP/hr when EXP last went up: the "last pace" shown while someone is idle. */
  pace?: number;
  /** Paused by the player (a town run, a break) since then: nothing counts until they resume. */
  held?: number;
}

/**
 * How long "a minute" is. Always 60 seconds, except on a test server (EXP_MINUTE_MS), where the
 * whole clock (minutes, slots, windows, idle times) runs faster so the tests don't wait real minutes.
 * Rates are still per real hour.
 */
let MIN_MS = 60_000;
/** The graph's finest step: 30 seconds (2 to a minute, 120 to the hour kept). */
export let SLOT_MS = 30_000;
const SLOTS = 120;
const PER_MIN = 2;
/** Close any finished 30-second slots up to `now`. */
function rollSlots(track: ExpTrack, now: number) {
  if (track.slAt === undefined || track.slMs !== SLOT_MS) {
    track.slAt = now;
    track.slG = 0;
    track.slSeen = false;
    track.sl = [];
    track.slMs = SLOT_MS;
    return;
  }
  const slots = (track.sl ??= []);
  if (now - track.slAt > 61 * MIN_MS) {
    // Gone over an hour: the whole graph is a gap.
    slots.length = 0;
    for (let i = 0; i < SLOTS; i++) slots.push(null);
    track.slAt = now - ((now - track.slAt) % SLOT_MS);
    track.slG = 0;
    track.slSeen = false;
  }
  while (now - track.slAt >= SLOT_MS) {
    slots.push(track.slSeen ? (track.slG ?? 0) : null);
    if (slots.length > SLOTS) slots.shift();
    track.slG = 0;
    track.slSeen = false;
    track.slAt += SLOT_MS;
  }
  if (track.marks)
    track.marks = track.marks.filter(m => now - m.at < 61 * MIN_MS);
}
const mark = (t: ExpTrack, at: number, k: 'd' | 'l') => {
  (t.marks ??= []).push({at, k});
  if (t.first) (t.sm ??= []).push([Math.floor((at - t.first.at) / MIN_MS), k]);
};
/** Up to 24 hours of minutes per session. */
const SESSION_MIN = 24 * 60;

/** Paused this long, the session is over: resuming starts a new one (with the recap). */
export const EXP_HOLD_MAX_MS = 2 * 3_600_000;
/** No readings this long (overlay or game closed, gone): the session ends and is saved by itself, like End. */
export const EXP_END_IDLE_MS = 30 * 60_000;
/** A new session that starts from where the last one is (Reset): it shows at once, with nothing earned. */
export function expFreshTrack(
  old: ExpTrack | undefined,
  now: number,
): ExpTrack {
  const t = newTrack(now);
  if (old?.cur) start(t, {...old.cur, at: now});
  return t;
}
/** The player paused: the clock and averages stop where they are. */
export function expHold(t: ExpTrack, now: number) {
  if (!t.held) {
    rollSlots(t, now);
    t.held = now;
  }
}
/**
 * The player resumed: everything moves forward by the time paused, as if the pause never happened,
 * so the average, the steady rate and "idle" carry on from where they were.
 */
export function expResume(track: ExpTrack, now: number) {
  if (!track.held) return;
  const d = Math.max(0, now - track.held);
  delete track.held;
  for (const p of track.hist) p.at += d;
  if (track.first) track.first.at += d;
  if (track.cur) track.cur.at += d;
  if (track.pending) track.pending.at += d;
  track.sparkAt += d;
  track.lastMsg = now;
  // The per-minute graph keeps real time: the paused minutes show as a gap.
}

/** "Peak" is the best rate over any 5 minutes. */
export let EXP_WINDOW_MS = 5 * 60_000;
/** The steady rate weighs recent EXP most: EXP from 2 minutes ago counts about a third as much. */
export let EXP_STEADY_TAU_MS = 2 * 60_000;
/** "now": EXP over the last minute. */
export let EXP_NOW_MS = 60_000;
/** No EXP for this long while sharing: the row says so (AFK, stuck, dead). */
export let EXP_QUIET_MS = 3 * 60_000;
/** No EXP for this long while sharing: shown as Idle. */
export let EXP_IDLE_MS = 60_000;
export let SPARK_STEP_MS = 15_000;
export let EXP_PAUSE_MS = 60_000;
let HIST_KEEP_MS = 30 * 60_000;

/** Run the clock with a shorter minute (test servers only; see MIN_MS). */
export function setExpMinute(ms: number) {
  if (!(ms > 0) || ms === MIN_MS) return;
  MIN_MS = ms;
  SLOT_MS = ms / 2;
  EXP_WINDOW_MS = 5 * ms;
  EXP_STEADY_TAU_MS = 2 * ms;
  EXP_NOW_MS = ms;
  EXP_QUIET_MS = 3 * ms;
  EXP_IDLE_MS = ms;
  SPARK_STEP_MS = ms / 4;
  EXP_PAUSE_MS = ms;
  HIST_KEEP_MS = 30 * ms;
  PARSE_MIN_MS = 10 * ms;
}
export const expMinute = () => MIN_MS;

export function newTrack(now: number): ExpTrack {
  return {
    cur: null,
    pending: null,
    hist: [],
    g: 0,
    first: null,
    lastMsg: now,
    lost: false,
    best: 0,
    spark: [],
    sparkAt: now,
    levelUpAt: null,
    death: null,
  };
}

/** Changes smaller than this are reading noise (percent cut-offs, number appearing or vanishing). */
const noise = (level: number) => Math.floor(TABLE[level] * 0.0002) + 1;

type Step = 'same' | 'gain' | 'levelup' | 'noise' | 'death' | 'jump' | 'odd';
function step(from: Reading, to: Reading): {k: Step; d: number} {
  const difference = total(to) - total(from);
  if (to.lv === from.lv) {
    if (difference === 0) return {k: 'same', d: difference};
    if (difference > 0)
      return {
        k: difference <= TABLE[from.lv] * 0.03 ? 'gain' : 'jump',
        d: difference,
      };
    if (-difference <= Math.max(noise(from.lv), TABLE[from.lv] * 0.01))
      return {k: 'noise', d: difference};
    return {
      k: -difference <= TABLE[from.lv] * 0.15 ? 'death' : 'odd',
      d: difference,
    };
  }
  // A level-up gains what was left of the old level plus a little of the new one. A step that
  // gains most of a level at once is a misread level, not EXP earned.
  if (
    to.lv === from.lv + 1 &&
    difference > 0 &&
    to.exp <= TABLE[to.lv] * 0.25 &&
    difference <= TABLE[from.lv] * 0.03 + to.exp
  )
    return {k: 'levelup', d: difference};
  // More than a normal step forward (readings were missed, or the level was misread before).
  if (to.lv === from.lv + 1 && difference > 0)
    return {k: 'jump', d: difference};
  return {k: 'odd', d: difference};
}

/** Feed one message from the overlay. Returns true when what the party sees changed. */
export function trackRead(
  track: ExpTrack,
  raw: RawRead | null,
  now: number,
): boolean {
  track.lastMsg = now;
  rollSlots(track, now);
  if (raw) track.slSeen = true;
  const wasLost = track.lost;
  track.lost = false;
  const reason = {text: ''};
  const reading = raw
    ? resolveRead(raw, track.cur ?? track.pending, reason)
    : null;
  if (!reading) {
    track.why = raw ? reason.text : '';
    return wasLost;
  }
  track.why = '';
  const stamped = {...reading, at: now};
  if (!track.cur) {
    // Nothing shown yet: wait for a second reading that carries on from the first.
    const pending = track.pending;
    const pendingChange = pending ? step(pending, reading) : null;
    if (
      pending &&
      pendingChange &&
      ['same', 'gain', 'levelup', 'noise'].includes(pendingChange.k)
    ) {
      start(track, pending);
      apply1(track, stamped, pendingChange, now);
      return true;
    }
    track.pending = stamped;
    track.why = 'waiting for a second reading to confirm';
    return wasLost;
  }
  let change = step(track.cur, reading);
  // A small step from an exact reading is trusted at once; anything surprising needs a second look.
  const trusted =
    change.k === 'same' ||
    change.k === 'noise' ||
    (change.k === 'gain' &&
      (reading.exact || change.d <= TABLE[track.cur.lv] * 0.003)) ||
    (change.k === 'levelup' && reading.exact);
  if (!trusted) {
    const pending = track.pending;
    const backs =
      pending &&
      ['same', 'gain', 'noise', 'levelup'].includes(step(pending, reading).k);
    if (!backs) {
      track.pending = stamped;
      return wasLost;
    }
    // The surprising reading was real: apply it, then this one.
    const pendingChange = step(track.cur, pending!);
    apply1(track, pending!, pendingChange, pending!.at);
    change = step(track.cur!, reading);
  }
  track.pending = null;
  const changed = apply1(track, stamped, change, now);
  return changed || wasLost;
}

function apply1(
  track: ExpTrack,
  reading: Reading & {at: number},
  change: {k: Step; d: number},
  now: number,
): boolean {
  const previous = track.cur!;
  if (change.k === 'odd') {
    // Confirmed but not a normal step (another character, a skipped level): start over from here.
    start(track, reading);
    track.best = 0;
    track.spark = [];
    track.death = null;
    track.levelUpAt = null;
    return true;
  }
  if (change.k === 'jump') {
    // A confirmed jump forward: carry on from here, in the same session, but don't count the
    // jump as EXP earned just now (that's what sent EXP/hr sky-high after a misread level).
    if (reading.lv > previous.lv) {
      track.levelUpAt = now;
      mark(track, now, 'l');
    }
    track.cur = reading;
    track.top = Math.max(track.top ?? 0, total(reading));
    push(track, now, 0);
    return true;
  }
  if (change.k === 'noise') {
    // Follow the latest reading, but a wobble doesn't count as EXP gained or lost.
    track.cur = reading;
    push(track, now, 0);
    return (
      shownPercent(reading.exp, reading.lv) !==
      shownPercent(previous.exp, previous.lv)
    );
  }
  if (change.k === 'death') {
    track.death = {
      at: now,
      lostPct: Math.round((-change.d / TABLE[previous.lv]) * 10000) / 100,
    };
    mark(track, now, 'd');
    track.deaths = (track.deaths ?? 0) + 1;
    track.lostPct =
      Math.round(((track.lostPct ?? 0) + track.death.lostPct) * 100) / 100;
    track.spark.push(null);
    track.cur = reading;
    track.top = total(reading); // EXP lost: earning it back counts again
    push(track, now, 0);
    return true;
  }
  if (change.k === 'levelup') {
    track.levelUpAt = now;
    mark(track, now, 'l');
  }
  track.cur = reading;
  // A reading that flickers (1.43% ↔ 1.44%) mustn't count each flick back up as EXP earned.
  const top = track.top ?? total(previous);
  const earned = Math.max(0, total(reading) - top);
  track.top = Math.max(top, total(reading));
  push(track, now, earned);
  return change.k !== 'same';
}

function start(track: ExpTrack, reading: Reading & {at: number}) {
  track.cur = reading;
  track.pending = null;
  track.first = {at: reading.at, lv: reading.lv, exp: reading.exp};
  track.top = total(reading);
  track.hist = [{at: reading.at, g: 0}];
  track.g = 0;
  track.sparkAt = reading.at;
  track.sl = [];
  track.slAt = reading.at;
  track.slG = 0;
  track.slSeen = true;
  track.slMs = SLOT_MS;
  track.marks = [];
  track.deaths = 0;
  track.lostPct = 0;
  track.mn = [0];
  track.sm = [];
  track.pl = track.pl?.length ? [[0, track.pl[track.pl.length - 1][1]]] : [];
  track.mp = track.mp?.length ? [[0, track.mp[track.mp.length - 1][1]]] : [];
}

/** Where the session is from now on (a room's name, or '' on your own), for the report. */
export function expPlace(t: ExpTrack, now: number, place: string) {
  stretchSet((t.pl ??= []), t, now, place);
}
/** Which map the session is on from now on (a map id, or ''). `town`: the overlay saw a town, not "unknown". */
export function expMap(t: ExpTrack, now: number, map: string, town = false) {
  if (town) t.mpTown = true;
  // The first map picked counts for the whole session so far (forgot to pick it at the start), unless
  // the overlay said it was in town before: then those minutes stay in town.
  if (map && !t.mpTown && !(t.mp ?? []).some(([, v]) => v)) {
    t.mp = [[0, map]];
    return;
  }
  stretchSet((t.mp ??= []), t, now, map);
}
/** The map the player is on now, if said. */
export const expMapNow = (t: ExpTrack | null | undefined) =>
  t?.mp?.[t.mp.length - 1]?.[1] || '';

function stretchSet(
  timeline: Array<[number, string]>,
  track: ExpTrack,
  now: number,
  value: string,
) {
  if (timeline[timeline.length - 1]?.[1] === value) return;
  const i = track.first
    ? Math.max(0, Math.floor((now - track.first.at) / MIN_MS))
    : 0;
  // Nothing said yet: until now it was '' (on your own; no map).
  if (!timeline.length && i > 0) timeline.push([0, '']);
  // A stretch shorter than a minute is folded into the next one (and back to the same value, it's one stretch).
  if (timeline.length && timeline[timeline.length - 1][0] === i) {
    timeline.pop();
    if (timeline[timeline.length - 1]?.[1] === value) return;
  }
  timeline.push([i, value]);
}

/** The value with the most minutes (the session's main map), or ''. */
export function mainOf(
  timeline: Array<[number, string]>,
  minuteCount: number,
): string {
  const tally = new Map<string, number>();
  timeline.forEach(([minute, value], i) => {
    if (value)
      tally.set(
        value,
        (tally.get(value) ?? 0) +
          Math.max(
            0,
            (i + 1 < timeline.length ? timeline[i + 1][0] : minuteCount) -
              minute,
          ),
      );
  });
  let best = '',
    most = 0;
  for (const [v, k] of tally)
    if (k > most) {
      best = v;
      most = k;
    }
  return best;
}

/** A finished session as its report keeps it. */
export interface ExpRecord {
  mn: Array<number | null>;
  sm: Array<[number, 'd' | 'l']>;
  pl: Array<[number, string]>;
  mp?: Array<[number, string]>;
  py?: Array<[number, string]>;
}
export function expRecord(t: ExpTrack): ExpRecord {
  return {
    mn: t.mn ?? [],
    sm: t.sm ?? [],
    pl: t.pl ?? [],
    mp: t.mp ?? [],
    ...(t.py?.length ? {py: t.py} : {}),
  };
}

/**
 * A party roster as sent by the overlay: names read off the game's party HP bars, "|" between
 * them, "*" before the leader's ("*TofuDew|violently"); '' when no party bars are showing.
 * Cleaned up here: at most 6 names of game-name characters.
 */
export function partyRoster(roster: unknown): string {
  if (typeof roster !== 'string') return '';
  const names = roster
    .split('|')
    .slice(0, 6)
    .map(
      n =>
        (n.startsWith('*') ? '*' : '') +
        n.replace(/[^A-Za-z0-9]/g, '').slice(0, 13),
    )
    .filter(n => n.replace('*', '').length >= 2);
  return names.length >= 2 ? names.join('|') : '';
}
/** The names in a roster (without the leader's "*"), and which one leads (-1: not known). */
export function rosterNames(v: string): {names: string[]; lead: number} {
  const parts = v ? v.split('|') : [];
  return {
    names: parts.map(n => n.replace(/^\*/, '')),
    lead: parts.findIndex(n => n.startsWith('*')),
  };
}

/** Who's in the party from now on (a roster, or '' for no party seen). */
export function expParty(t: ExpTrack, now: number, roster: unknown) {
  stretchSet((t.py ??= []), t, now, partyRoster(roster));
}

function push(track: ExpTrack, now: number, gained: number) {
  // Time actually sharing: gaps longer than a pause (game hidden, overlay closed) don't count,
  // so the average is EXP per hour of training, not per hour since the session began.
  const previousAt = track.hist[track.hist.length - 1]?.at;
  if (previousAt !== undefined && now > previousAt)
    track.act = (track.act ?? 0) + Math.min(now - previousAt, EXP_PAUSE_MS);
  track.g += gained;
  track.slG = (track.slG ?? 0) + gained;
  if (track.first) {
    const i = Math.floor((now - track.first.at) / MIN_MS);
    if (i >= 0 && i < SESSION_MIN) {
      const minutes = (track.mn ??= []);
      while (minutes.length <= i) minutes.push(null);
      minutes[i] = (minutes[i] ?? 0) + gained;
    }
  }
  track.hist.push({at: now, g: track.g});
  while (track.hist.length > 2 && track.hist[1].at < now - HIST_KEEP_MS)
    track.hist.shift();
  const recentRate = windowRate(track, now, EXP_WINDOW_MS);
  if (recentRate !== null && now - (track.first?.at ?? now) >= EXP_WINDOW_MS)
    track.best = Math.max(track.best, recentRate);
  const r = expRate(track, now);
  if (gained > 0 && r !== null && r > 0) track.pace = r;
  while (now - track.sparkAt >= SPARK_STEP_MS) {
    track.sparkAt += SPARK_STEP_MS;
    track.spark.push(r === null ? 0 : Math.round(r));
    if (track.spark.length > 360) track.spark.shift();
  }
}

/** EXP per hour over the last `ms` (or since the start, after the first minute). */
export function windowRate(
  track: ExpTrack,
  now: number,
  ms: number,
): number | null {
  if (!track.hist.length || !track.first || now - track.first.at < MIN_MS)
    return null;
  const from = now - ms;
  let base = track.hist[0];
  for (const p of track.hist) {
    if (p.at <= from) base = p;
    else break;
  }
  return ((track.g - base.g) / Math.max(now - base.at, 1)) * 3_600_000;
}

/**
 * The steady EXP per hour: every gain counts, recent ones most (weight e^(−age/3 min)). It's
 * nearly as smooth as a 10-minute average but shows a stop or a better spot in 2–3 minutes.
 * Early in a session it's scaled up for the short time there's been.
 */
export function expRate(track: ExpTrack, now: number): number | null {
  if (!track.hist.length || !track.first || now - track.first.at < MIN_MS)
    return null;
  let sum = 0;
  for (let i = track.hist.length - 1; i > 0; i--) {
    const d = track.hist[i].g - track.hist[i - 1].g;
    const age = now - (track.hist[i].at + track.hist[i - 1].at) / 2; // earned over the gap between readings
    if (age > EXP_STEADY_TAU_MS * 10) break;
    if (d > 0) sum += d * Math.exp(-age / EXP_STEADY_TAU_MS);
  }
  const span = 1 - Math.exp(-(now - track.first.at) / EXP_STEADY_TAU_MS);
  return (sum / EXP_STEADY_TAU_MS / Math.max(span, 1e-6)) * 3_600_000;
}

/** When EXP last went up (or the session started). */
export function lastGainAt(t: ExpTrack): number {
  for (let i = t.hist.length - 1; i > 0; i--)
    if (t.hist[i].g > t.hist[i - 1].g) return t.hist[i].at;
  return t.first?.at ?? 0;
}

/** A session's numbers for the party meter. */
export interface SessionStats {
  /** EXP earned this session, and EXP/hr over the time actually sharing (null early on). */
  g: number;
  avg: number | null;
  gainedPct: number;
  since: number;
  /** The last 15 minutes: EXP earned and EXP/hr (null until a minute has passed). */
  g15: number;
  r15: number | null;
  /** Deaths this session and the EXP % they cost; deaths in the last 15 minutes. */
  d: number;
  dl: number;
  d15: number;
  /** Where the session started: level and % into it (hundredths), for the brighter part of the bar. */
  fromLv: number;
  fromPct: number;
}

/** The meter's numbers for a session (shared with the party). */
export function sessionStats(
  track: ExpTrack,
  now: number,
): SessionStats | null {
  if (!track.first) return null;
  const {bars, barEnd, marks} = barsView(track, now);
  const last = bars.slice(-15);
  const values = last.filter((b): b is number => b !== null);
  const partial = now - barEnd < SLOT_MS && track.slSeen ? (track.slG ?? 0) : 0;
  const gainedLast15 = Math.round(
    values.reduce((a, b) => a + b / 60, 0) + partial,
  );
  const act = track.act ?? 0;
  return {
    g: Math.round(track.g),
    avg: act >= MIN_MS ? Math.round((track.g / act) * 3_600_000) : null,
    gainedPct: gainedPercent(track),
    since: track.first.at,
    g15: gainedLast15,
    r15: values.length
      ? Math.round(values.reduce((a, b) => a + b, 0) / values.length)
      : null,
    d: track.deaths ?? 0,
    dl: track.lostPct ?? 0,
    d15: marks.filter(([i, k]) => k === 'd' && i >= bars.length - 15).length,
    fromLv: track.first.lv,
    fromPct: shownPercent(track.first.exp, track.first.lv),
  };
}

/** What the party sees on a row. */
export interface ExpView {
  lv: number;
  /** Progress into the level, hundredths of a percent (as the game shows it). */
  pct: number;
  /** EXP per hour (null while it's still measuring). */
  rate: number | null;
  /** Minutes to the next level at this rate. */
  eta: number | null;
  /** EXP per hour over the last 2 minutes (jumpier; null while measuring). */
  now?: number | null;
  /** Minutes since EXP last went up, once it's been 3 or more while sharing. */
  quiet?: number;
  /** Minutes since EXP last went up, once it's been 1 or more while sharing ("Idle 4m"). */
  idle?: number;
  /** While idle: minutes to the next level at the pace they had before stopping. */
  lastEta?: number;
  /** While paused or lost: when they stopped (server time), for "Away 12m". */
  awayAt?: number;
  /** Paused by the player since then (server time): "Paused 4m". */
  held?: number;
  st: 'live' | 'paused' | 'lost';
  /** The map they're on now (a map id; missing: town or not known), for grouping the room. */
  map?: string;
  up?: number;
  died?: {at: number; lostPct: number};
  /** This session, for the party meter (everyone sees it). */
  ses?: SessionStats;
  /** In a room: their per-minute bars, for their card. */
  graph?: GraphData;
  /** The owner's own extras. */
  me?: {
    /** EXP earned this session (deaths not taken off). */ g: number;
    gainedPct: number;
    since: number;
    best: number | null;
    /** The per-minute and 15-second graph (see GraphData). */ bars: Array<
      number | null
    >;
    bars15: Array<number | null>;
    marks15: Array<[number, 'd' | 'l']>;
    /** EXP so far in the running slot. */ cur?: number | null;
    /** When the last bar ended (server time). */ barEnd: number;
    /** Deaths (d) and level-ups (l): [bar index, kind]. */ marks: Array<
      [number, 'd' | 'l']
    >;
    /** EXP/hr over the whole session (null in the first 2 minutes). */ avg?:
      number | null;
  };
}

export function expView(
  track: ExpTrack,
  now: number,
  owner: boolean,
  room = false,
): ExpView | null {
  const current = track.cur;
  if (!current) return null;
  // Paused: everything as it was when they paused.
  if (track.held) now = track.held;
  const rate = expRate(track, now);
  const left = TABLE[current.lv] - current.exp;
  const view: ExpView = {
    lv: current.lv,
    pct: shownPercent(current.exp, current.lv),
    rate: rate === null ? null : Math.round(rate),
    eta: rate && rate > 0 ? Math.ceil((left / rate) * 60) : null,
    st: track.held
      ? 'paused'
      : track.lost
        ? 'lost'
        : now - track.lastMsg > EXP_PAUSE_MS
          ? 'paused'
          : 'live',
  };
  if (track.held) {
    view.held = track.held;
    view.awayAt = track.held;
    view.eta = null;
  }
  const nowRate = windowRate(track, now, EXP_NOW_MS);
  if (nowRate !== null) view.now = Math.round(nowRate);
  const still = now - lastGainAt(track);
  if (view.st === 'live' && still >= EXP_QUIET_MS)
    view.quiet = Math.floor(still / MIN_MS);
  if (view.st === 'live' && still >= EXP_IDLE_MS) {
    view.idle = Math.floor(still / MIN_MS);
    if (track.pace) view.lastEta = Math.ceil((left / track.pace) * 60);
  }
  if (view.st !== 'live' && !track.held)
    view.awayAt = view.st === 'paused' ? track.lastMsg : lastGainAt(track);
  if (track.levelUpAt && now - track.levelUpAt < 10 * MIN_MS)
    view.up = track.levelUpAt;
  const map = expMapNow(track);
  if (map) view.map = map;
  const stats = sessionStats(track, now);
  if (stats) view.ses = stats;
  if (room && !owner) view.graph = barsView(track, now);
  if (track.death && now - track.death.at < 10 * MIN_MS)
    view.died = track.death;
  if (owner) {
    const ms = (current.at ?? now) - (track.first?.at ?? now);
    const act = track.act ?? ms;
    view.me = {
      g: Math.round(track.g),
      gainedPct: gainedPercent(track),
      since: track.first?.at ?? now,
      best: track.best ? Math.round(track.best) : null,
      ...barsView(track, now),
      avg: act >= MIN_MS ? Math.round((track.g / act) * 3_600_000) : null,
    };
  }
  return view;
}

/** Net progress this session in levels × 100 (e.g. 112.6 = a level and an eighth). */
function gainedPercent(t: ExpTrack): number {
  if (!t.cur || !t.first) return 0;
  const a = t.first.lv + t.first.exp / TABLE[t.first.lv];
  const b = t.cur.lv + t.cur.exp / TABLE[t.cur.lv];
  return Math.round((b - a) * 1000) / 10;
}

/** The "Nice session" card when someone finishes. */
export interface ExpSummary {
  fromLv: number;
  toLv: number;
  /** EXP earned. */ g?: number;
  gainedPct: number;
  ms: number;
  avg: number | null;
  best: number | null;
  /** Time actually sharing, and deaths. */ act?: number;
  deaths?: number;
  since?: number;
  /** Its report's link id (partyquest.gg/s/…), once saved. */ id?: string;
}
/** The graph's data: finished 30-second slots (the last 15 minutes) and whole minutes (the last hour), as EXP/hr. */
export interface GraphData {
  /** EXP/hr each minute, oldest first (up to 60); null: paused or away the whole minute. */ bars: Array<
    number | null
  >;
  /** EXP/hr each slot (SLOT_MS), oldest first, covering the last 15 minutes. */ bars15: Array<
    number | null
  >;
  /** When the last slot ended (server time); minutes end there too. */ barEnd: number;
  /** Deaths (d) and level-ups (l): [index into bars, kind], and the same for bars15. */ marks: Array<
    [number, 'd' | 'l']
  >;
  marks15: Array<[number, 'd' | 'l']>;
  /** EXP so far in the slot that's still running (from barEnd), for the bar that grows live; null if no reading yet. */ cur?:
    number | null;
}
/** The finished slots up to `now`, without changing the track. */
export function barsView(track: ExpTrack, now: number): GraphData {
  if (track.slMs !== SLOT_MS)
    return {bars: [], bars15: [], barEnd: now, marks: [], marks15: []};
  const out = [...(track.sl ?? [])];
  let at = track.slAt ?? now;
  let seen = !!track.slSeen,
    gained = track.slG ?? 0;
  if (now - at > 61 * MIN_MS) {
    out.length = 0;
    for (let i = 0; i < SLOTS; i++) out.push(null);
    at = now - ((now - at) % SLOT_MS);
    seen = false;
  }
  while (now - at >= SLOT_MS) {
    out.push(seen ? gained : null);
    gained = 0;
    seen = false;
    at += SLOT_MS;
  }
  const slots = out.slice(-SLOTS);
  const perHr = 3_600_000 / SLOT_MS;
  const bars15 = slots
    .slice(-15 * PER_MIN)
    .map(v => (v === null ? null : Math.round(v * perHr)));
  // Whole minutes, counted back from the last slot: EXP/hr over the slots that had readings.
  const bars: Array<number | null> = [];
  for (let end = slots.length; end > 0 && bars.length < 60; end -= PER_MIN) {
    const q = slots
      .slice(Math.max(0, end - PER_MIN), end)
      .filter((v): v is number => v !== null);
    bars.unshift(
      q.length
        ? Math.round((q.reduce((a, b) => a + b, 0) / q.length) * perHr)
        : null,
    );
  }
  const marks: Array<[number, 'd' | 'l']> = [],
    marks15: Array<[number, 'd' | 'l']> = [];
  for (const timelineMark of track.marks ?? []) {
    if (timelineMark.at >= at) continue;
    const i = bars.length - Math.ceil((at - timelineMark.at) / MIN_MS);
    if (i >= 0) marks.push([i, timelineMark.k]);
    const j = bars15.length - Math.ceil((at - timelineMark.at) / SLOT_MS);
    if (j >= 0) marks15.push([j, timelineMark.k]);
  }
  return {
    bars,
    bars15,
    barEnd: at,
    marks,
    marks15,
    cur: seen ? Math.round(gained) : null,
  };
}

export function expSummary(track: ExpTrack, now: number): ExpSummary | null {
  if (!track.cur || !track.first) return null;
  const ms = (track.cur.at ?? now) - track.first.at;
  if (ms < MIN_MS) return null;
  return {
    fromLv: track.first.lv,
    toLv: track.cur.lv,
    g: Math.round(track.g),
    gainedPct: gainedPercent(track),
    ms,
    avg: Math.round((track.g / Math.max(track.act ?? ms, 1)) * 3_600_000),
    best: track.best ? Math.round(track.best) : null,
    act: Math.round(track.act ?? ms),
    deaths: track.deaths ?? 0,
    since: track.first.at,
  };
}

/** Rooms: overlay open but no EXP this long counts as away. */
export const ROOM_IDLE_AWAY_MIN = 60;
/** Rooms: paused this long counts as away (it's also when the session ends). */
export const ROOM_PAUSE_AWAY_MIN = 120;
/**
 * Is someone in a room here? Away has two kinds: gone (overlay and site closed, no EXP), which
 * the room confirms after a short grace, and idle or paused too long, which starts at a known
 * time (`since`). `minute` is a minute in ms (shorter in tests).
 */
export function roomPresence(options: {
  open: boolean;
  track?: ExpTrack;
  now: number;
  minute: number;
}): {here: true} | {here: false; since?: number} {
  const track = options.track;
  if (track?.held) {
    const end = track.held + ROOM_PAUSE_AWAY_MIN * options.minute;
    if (options.now >= end) return {here: false, since: end};
    return options.open ? {here: true} : {here: false};
  }
  const expLive =
    !!track && !track.lost && options.now - track.lastMsg <= EXP_PAUSE_MS;
  if (!options.open && !expLive) return {here: false};
  if (track?.first) {
    const end = lastGainAt(track) + ROOM_IDLE_AWAY_MIN * options.minute;
    if (options.now >= end) return {here: false, since: end};
  }
  return {here: true};
}

// ---------- Parses (like Warcraft Logs): how a session's EXP/hr ranks on its map ----------

/** Parses compare with every session on the map; "your level" parses with players in the same 5 levels (70–74). */
export const levelBucket = (level: number) => Math.floor(level / 5) * 5;
/** Shortest session that counts, and fewest sessions before a parse is shown. */
export let PARSE_MIN_MS = 10 * MIN_MS;
export const PARSE_MIN_N = 5;
/**
 * The parse: the share of sessions this rate beats, 0–99, and 100 for the fastest (or faster).
 * `pool` is the others' average EXP/hr, any order. Null until there are enough sessions.
 */
export function parseOf(rate: number, pool: number[]): number | null {
  if (pool.length < PARSE_MIN_N) return null;
  if (rate >= Math.max(...pool)) return 100;
  return Math.min(
    99,
    Math.floor((pool.filter(x => x < rate).length / pool.length) * 100),
  );
}
/** Colour names for a parse, as on Warcraft Logs. */
export function parseTier(
  percentile: number,
): 'gold' | 'pink' | 'orange' | 'purple' | 'blue' | 'green' | 'grey' {
  return percentile >= 100
    ? 'gold'
    : percentile >= 99
      ? 'pink'
      : percentile >= 95
        ? 'orange'
        : percentile >= 75
          ? 'purple'
          : percentile >= 50
            ? 'blue'
            : percentile >= 25
              ? 'green'
              : 'grey';
}

/** Minutes in a row that a parse is taken over: a session's (or a map's) best stretch this long. */
export const PARSE_WINDOW_MIN = 10;

/** One map within a session: all its visits together. */
export interface MapRun {
  map: string;
  /** Visits: [first minute, minute after the last). */
  parts: Array<[number, number]>;
  /** Minutes there with a reading (gaps left out). */
  mins: number;
  /** EXP earned there. */
  g: number;
  /** Average EXP/hr there. */
  avg: number;
  /** Best 10 minutes in a row there, as EXP/hr, and the minute it starts (null under 10 minutes in a row). */
  best: number | null;
  bestAt: number | null;
  /** The level at its first minute. */
  lv: number;
  /** Party size at the best 10 minutes, as a range: 1 solo, 2 for 2–3, 4 for 4–6 (from the party HP bars). */
  psize: number;
}

/**
 * The maps of a session, longest first. Visits to the same map are added together. The best 10
 * minutes have to be 10 minutes in a row on that map with a reading each minute: a trip to town or
 * a gap breaks the stretch.
 */
export function mapRuns(record: ExpRecord, fromLevel: number): MapRun[] {
  const minutes = record.mn ?? [];
  const mapSpans = record.mp ?? [];
  const minuteCount = minutes.length;
  const byMap = new Map<string, MapRun>();
  mapSpans.forEach(([runStart, map], i) => {
    const end = Math.min(
      minuteCount,
      i + 1 < mapSpans.length ? mapSpans[i + 1][0] : minuteCount,
    );
    if (!map || end <= runStart) return;
    const run = byMap.get(map) ?? {
      map,
      parts: [],
      mins: 0,
      g: 0,
      avg: 0,
      best: null,
      bestAt: null,
      lv: fromLevel,
      psize: 1,
    };
    if (!run.parts.length)
      run.lv =
        fromLevel +
        record.sm.filter(([k, kind]) => kind === 'l' && k < runStart).length;
    run.parts.push([runStart, end]);
    for (let minute = runStart; minute < end; minute++)
      if (minutes[minute] !== null && minutes[minute] !== undefined) {
        run.mins++;
        run.g += minutes[minute] as number;
      }
    // The best 10 minutes in a row within this visit.
    for (
      let windowStart = runStart;
      windowStart + PARSE_WINDOW_MIN <= end;
      windowStart++
    ) {
      let sum = 0,
        ok = true;
      for (
        let minute = windowStart;
        minute < windowStart + PARSE_WINDOW_MIN;
        minute++
      ) {
        const v = minutes[minute];
        if (v === null || v === undefined) {
          ok = false;
          break;
        }
        sum += v;
      }
      if (!ok) continue;
      const rate = (sum / (PARSE_WINDOW_MIN * MIN_MS)) * 3_600_000; // per real hour, whatever a minute is
      if (run.best === null || rate > run.best) {
        run.best = Math.round(rate);
        run.bestAt = windowStart;
      }
    }
    byMap.set(map, run);
  });
  // Party size at the best stretch: the most names in the party bars during it.
  const sizeAt = (i: number) => {
    let v = '';
    for (const [a, x] of record.py ?? []) {
      if (a <= i) v = x;
      else break;
    }
    return v ? v.split('|').length : 1;
  };
  for (const run of byMap.values())
    if (run.bestAt !== null) {
      let n = 1;
      for (let k = run.bestAt; k < run.bestAt + PARSE_WINDOW_MIN; k++)
        n = Math.max(n, sizeAt(k));
      run.psize = n >= 4 ? 4 : n >= 2 ? 2 : 1;
    }
  return [...byMap.values()]
    .map(r => ({
      ...r,
      g: Math.round(r.g),
      avg: r.mins ? Math.round((r.g / (r.mins * MIN_MS)) * 3_600_000) : 0,
    }))
    .sort((x, y) => y.mins - x.mins);
}
