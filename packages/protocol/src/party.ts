// Party logs, built from saved sessions: like a Warcraft Logs report with several players in it.
//
//   - Two players were partied at a minute if either one's party HP bars listed the other (so a
//     player with Display HP off still counts when the others' bars show them).
//   - A party log runs while 2 or more tracked players are partied, and ends once fewer than 2
//     have been for 10 minutes. People joining or leaving don't start a new one.
//   - Groups: party members on the same map at the same time. Each group (the same people on the
//     same map, its visits added together) gets its own best 10 minutes and parse, against groups
//     of the same size on that map.
//
// Minutes here are wall-clock minutes (ms / minute length), so sessions that started at different
// times line up.

import {type ExpRecord, PARSE_WINDOW_MIN, expMinute, rosterNames} from './exp';
import {likeness} from './map_match';

export interface PartySession {
  slug: string;
  ign: string;
  start: number;
  rec: ExpRecord;
}
export interface PartyLogSpan {
  /** The sessions in it (slugs), in the order they joined. */
  slugs: string[];
  /** First and last wall minute (inclusive). */
  from: number;
  to: number;
  /** Who led the in-game party at the start (an IGN as read), or null. */
  lead: string | null;
  /** Names seen in the party bars that aren't any tracked session (not on partyquest.gg). */
  others: string[];
}

/** The party grace: below 2 players for this many minutes ends a log. */
export const PARTY_GRACE_MIN = 10;

/**
 * Is a name read off the party bars this IGN? Reading small game text isn't perfect ("Alico" for
 * Alicat), so a close start and length is enough too: it's only ever matched against the few
 * players tracking at the same time.
 */
export function sameName(a: string, b: string) {
  const x = a.toLowerCase(),
    y = b.toLowerCase();
  const l = likeness(x, y);
  if (l >= 0.7) return true;
  return (
    x.length >= 4 &&
    y.length >= 4 &&
    x.slice(0, 3) === y.slice(0, 3) &&
    Math.abs(x.length - y.length) <= 2 &&
    l >= 0.5
  );
}

/** A session's value (from per-minute stretches) at a wall minute, or undefined outside the session. */
function atMinute(
  s: PartySession,
  stretches: Array<[number, string]> | undefined,
  m: number,
): string | undefined {
  const i = m - Math.floor(s.start / expMinute());
  if (i < 0 || i >= s.rec.mn.length) return undefined;
  let v = '';
  for (const [a, x] of stretches ?? []) {
    if (a <= i) v = x;
    else break;
  }
  return v;
}
/** Minute index within the session for a wall minute. */
export const minuteIn = (s: PartySession, m: number) =>
  m - Math.floor(s.start / expMinute());
/** The session's map at a wall minute ('' for town / none, undefined when not tracking). */
export const mapAt = (s: PartySession, m: number) =>
  s.rec.mn[minuteIn(s, m)] === undefined ? undefined : atMinute(s, s.rec.mp, m);

/** Who was partied with whom at each wall minute: sets of session indexes (2 or more each). */
export function partiedAt(ss: PartySession[], m: number): number[][] {
  const roster = ss.map(s => {
    const r = atMinute(s, s.rec.py, m);
    return r === undefined ? null : rosterNames(r).names;
  });
  // Union-find over pairs where either lists the other.
  const up = ss.map((_, i) => i);
  const find = (i: number): number => (up[i] === i ? i : (up[i] = find(up[i])));
  for (let a = 0; a < ss.length; a++)
    for (let b = a + 1; b < ss.length; b++) {
      if (roster[a] === null || roster[b] === null) continue; // not both tracking this minute
      if (
        roster[a]!.some(n => sameName(n, ss[b].ign)) ||
        roster[b]!.some(n => sameName(n, ss[a].ign))
      )
        up[find(a)] = find(b);
    }
  const sets = new Map<number, number[]>();
  ss.forEach((_, i) => {
    if (roster[i] !== null)
      sets.set(find(i), [...(sets.get(find(i)) ?? []), i]);
  });
  return [...sets.values()].filter(x => x.length >= 2);
}

/** The party logs in a set of sessions that overlap in time. */
export function partyLogs(ss: PartySession[]): PartyLogSpan[] {
  if (ss.length < 2) return [];
  const M = expMinute();
  const m0 = Math.min(...ss.map(s => Math.floor(s.start / M)));
  const m1 = Math.max(
    ...ss.map(s => Math.floor(s.start / M) + s.rec.mn.length - 1),
  );
  // others: each outside name (as first read) → how it's been spelt, and in how many minutes.
  interface Open {
    members: Set<number>;
    order: number[];
    from: number;
    last: number;
    lead: string | null;
    others: Map<string, Map<string, number>>;
    seen: number;
  }
  const open: Open[] = [];
  const done: Open[] = [];
  for (let m = m0; m <= m1; m++) {
    for (const set of partiedAt(ss, m)) {
      // Continues a log that has one of these players; else a new one.
      let log = open.find(o => set.some(i => o.members.has(i)));
      if (!log) {
        const first = set
          .map(i => rosterNames(atMinute(ss[i], ss[i].rec.py, m) ?? ''))
          .find(r => r.lead >= 0);
        const lead = first ? first.names[first.lead] : null;
        // The leader as their IGN when they're tracked (the bars may have misread it).
        log = {
          members: new Set(),
          order: [],
          from: m,
          last: m,
          lead: lead && (ss.find(s => sameName(lead, s.ign))?.ign ?? lead),
          others: new Map(),
          seen: 0,
        };
        open.push(log);
      }
      for (const i of set)
        if (!log.members.has(i)) {
          log.members.add(i);
          log.order.push(i);
        }
      log.last = m;
      // Names in the bars that aren't a tracked session: party members not on partyquest.gg.
      const here = new Set<string>();
      let any = false;
      for (const i of set)
        for (const n of rosterNames(atMinute(ss[i], ss[i].rec.py, m) ?? '')
          .names) {
          any = true;
          if (ss.some(s => sameName(n, s.ign))) continue;
          const key = [...log.others.keys()].find(o => sameName(o, n)) ?? n;
          const sp = log.others.get(key) ?? new Map<string, number>();
          log.others.set(key, sp);
          if (!here.has(key)) {
            here.add(key);
            sp.set(n, (sp.get(n) ?? 0) + 1);
          }
        }
      if (any) log.seen++;
    }
    // Ended: nobody together for the grace time.
    for (let k = open.length - 1; k >= 0; k--)
      if (m - open[k].last >= PARTY_GRACE_MIN) done.push(...open.splice(k, 1));
  }
  done.push(...open);
  // An outside name counts when it showed for a fair part of the log (a one-off misread doesn't),
  // spelt the way it was read most often.
  const outside = (o: Open) =>
    [...o.others.values()]
      .map(sp => {
        const all = [...sp.entries()].sort((a, b) => b[1] - a[1]);
        return {n: all[0][0], k: all.reduce((t, [, c]) => t + c, 0)};
      })
      .filter(x => x.k >= Math.max(2, Math.ceil(o.seen * 0.25)))
      .map(x => x.n);
  return done
    .sort((a, b) => a.from - b.from)
    .map(o => ({
      slugs: o.order.map(i => ss[i].slug),
      from: o.from,
      to: o.last,
      lead: o.lead,
      others: outside(o),
    }));
}

export interface PartyGroup {
  /** Session slugs of the players, and the map. */
  who: string[];
  map: string;
  /** Visits: [first wall minute, minute after the last). */
  parts: Array<[number, number]>;
  mins: number;
  /** Best 10 minutes in a row of the group's combined EXP, per hour, and where it starts (wall minute). */
  best: number | null;
  bestAt: number | null;
}

/**
 * The groups in a party log: the same players partied on the same map, at least 10 minutes in all.
 * Visits to the same map by the same people are added together.
 */
export function partyGroups(
  ss: PartySession[],
  log: Pick<PartyLogSpan, 'slugs' | 'from' | 'to'>,
): PartyGroup[] {
  const M = expMinute();
  const mine = ss.filter(s => log.slugs.includes(s.slug));
  const by = new Map<string, PartyGroup & {tot: Map<number, number>}>();
  let prev = new Map<string, string>(); // key → key last minute, to know where visits start
  for (let m = log.from; m <= log.to; m++) {
    const now = new Map<string, string>();
    for (const set of partiedAt(mine, m)) {
      // Split each partied set by map.
      const onMap = new Map<string, number[]>();
      for (const i of set) {
        const mp = mapAt(mine[i], m);
        if (mp) onMap.set(mp, [...(onMap.get(mp) ?? []), i]);
      }
      for (const [mp, xs] of onMap) {
        if (xs.length < 2) continue;
        const who = xs.map(i => mine[i].slug).sort();
        const key = `${mp}|${who.join(',')}`;
        const g = by.get(key) ?? {
          who,
          map: mp,
          parts: [] as Array<[number, number]>,
          mins: 0,
          best: null as number | null,
          bestAt: null as number | null,
          tot: new Map<number, number>(),
        };
        if (!prev.has(key)) g.parts.push([m, m + 1]);
        else g.parts[g.parts.length - 1][1] = m + 1;
        g.mins++;
        g.tot.set(
          m,
          xs.reduce(
            (s, i) => s + (mine[i].rec.mn[minuteIn(mine[i], m)] ?? 0),
            0,
          ),
        );
        by.set(key, g);
        now.set(key, key);
      }
    }
    prev = now;
  }
  const out: PartyGroup[] = [];
  for (const g of by.values()) {
    if (g.mins < PARSE_WINDOW_MIN) continue;
    for (const [a, b] of g.parts)
      for (let s = a; s + PARSE_WINDOW_MIN <= b; s++) {
        let sum = 0;
        for (let k = s; k < s + PARSE_WINDOW_MIN; k++) sum += g.tot.get(k) ?? 0;
        const rate = Math.round((sum / (PARSE_WINDOW_MIN * M)) * 3_600_000);
        if (g.best === null || rate > g.best) {
          g.best = rate;
          g.bestAt = s;
        }
      }
    const {tot: _t, ...rest} = g;
    out.push(rest);
  }
  return out.sort((a, b) => a.parts[0][0] - b.parts[0][0]);
}

/** The size range a group or party is compared within: 2–3 or 4–6 (1: solo). */
export const sizeBucket = (n: number) => (n >= 4 ? 4 : n >= 2 ? 2 : 1);
