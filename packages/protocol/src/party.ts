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
export function sameName(first: string, second: string) {
  const x = first.toLowerCase(),
    y = second.toLowerCase();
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
  session: PartySession,
  stretches: Array<[number, string]> | undefined,
  minute: number,
): string | undefined {
  const i = minute - Math.floor(session.start / expMinute());
  if (i < 0 || i >= session.rec.mn.length) return undefined;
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
export function partiedAt(
  sessions: PartySession[],
  minute: number,
): number[][] {
  const roster = sessions.map(s => {
    const r = atMinute(s, s.rec.py, minute);
    return r === undefined ? null : rosterNames(r).names;
  });
  // Union-find over pairs where either lists the other.
  const parent = sessions.map((_, i) => i);
  const find = (i: number): number =>
    parent[i] === i ? i : (parent[i] = find(parent[i]));
  for (let first = 0; first < sessions.length; first++)
    for (let second = first + 1; second < sessions.length; second++) {
      if (roster[first] === null || roster[second] === null) continue; // not both tracking this minute
      if (
        roster[first]!.some(n => sameName(n, sessions[second].ign)) ||
        roster[second]!.some(n => sameName(n, sessions[first].ign))
      )
        parent[find(first)] = find(second);
    }
  const sets = new Map<number, number[]>();
  sessions.forEach((_, i) => {
    if (roster[i] !== null)
      sets.set(find(i), [...(sets.get(find(i)) ?? []), i]);
  });
  return [...sets.values()].filter(x => x.length >= 2);
}

/** The party logs in a set of sessions that overlap in time. */
export function partyLogs(sessions: PartySession[]): PartyLogSpan[] {
  if (sessions.length < 2) return [];
  const minuteMs = expMinute();
  const firstMinute = Math.min(
    ...sessions.map(s => Math.floor(s.start / minuteMs)),
  );
  const lastMinute = Math.max(
    ...sessions.map(s => Math.floor(s.start / minuteMs) + s.rec.mn.length - 1),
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
  for (let minute = firstMinute; minute <= lastMinute; minute++) {
    for (const set of partiedAt(sessions, minute)) {
      // Continues a log that has one of these players; else a new one.
      let log = open.find(o => set.some(i => o.members.has(i)));
      if (!log) {
        const first = set
          .map(i =>
            rosterNames(
              atMinute(sessions[i], sessions[i].rec.py, minute) ?? '',
            ),
          )
          .find(r => r.lead >= 0);
        const lead = first ? first.names[first.lead] : null;
        // The leader as their IGN when they're tracked (the bars may have misread it).
        log = {
          members: new Set(),
          order: [],
          from: minute,
          last: minute,
          lead:
            lead && (sessions.find(s => sameName(lead, s.ign))?.ign ?? lead),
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
      log.last = minute;
      // Names in the bars that aren't a tracked session: party members not on partyquest.gg.
      const here = new Set<string>();
      let any = false;
      for (const i of set)
        for (const name of rosterNames(
          atMinute(sessions[i], sessions[i].rec.py, minute) ?? '',
        ).names) {
          any = true;
          if (sessions.some(s => sameName(name, s.ign))) continue;
          const key =
            [...log.others.keys()].find(o => sameName(o, name)) ?? name;
          const minutesByMap = log.others.get(key) ?? new Map<string, number>();
          log.others.set(key, minutesByMap);
          if (!here.has(key)) {
            here.add(key);
            minutesByMap.set(name, (minutesByMap.get(name) ?? 0) + 1);
          }
        }
      if (any) log.seen++;
    }
    // Ended: nobody together for the grace time.
    for (let k = open.length - 1; k >= 0; k--)
      if (minute - open[k].last >= PARTY_GRACE_MIN)
        done.push(...open.splice(k, 1));
  }
  done.push(...open);
  // An outside name counts when it showed for a fair part of the log (a one-off misread doesn't),
  // spelt the way it was read most often.
  const outside = (o: Open) =>
    [...o.others.values()]
      .map(minutesByMap => {
        const all = [...minutesByMap.entries()].sort((a, b) => b[1] - a[1]);
        return {n: all[0][0], k: all.reduce((t, [, c]) => t + c, 0)};
      })
      .filter(x => x.k >= Math.max(2, Math.ceil(o.seen * 0.25)))
      .map(x => x.n);
  return done
    .sort((a, b) => a.from - b.from)
    .map(o => ({
      slugs: o.order.map(i => sessions[i].slug),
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
  sessions: PartySession[],
  log: Pick<PartyLogSpan, 'slugs' | 'from' | 'to'>,
): PartyGroup[] {
  const minuteMs = expMinute();
  const mine = sessions.filter(s => log.slugs.includes(s.slug));
  const byKey = new Map<string, PartyGroup & {tot: Map<number, number>}>();
  let previous = new Map<string, string>(); // key → key last minute, to know where visits start
  for (let minute = log.from; minute <= log.to; minute++) {
    const now = new Map<string, string>();
    for (const set of partiedAt(mine, minute)) {
      // Split each partied set by map.
      const onMap = new Map<string, number[]>();
      for (const i of set) {
        const mapName = mapAt(mine[i], minute);
        if (mapName) onMap.set(mapName, [...(onMap.get(mapName) ?? []), i]);
      }
      for (const [mapName, indexes] of onMap) {
        if (indexes.length < 2) continue;
        const who = indexes.map(i => mine[i].slug).sort();
        const key = `${mapName}|${who.join(',')}`;
        const group = byKey.get(key) ?? {
          who,
          map: mapName,
          parts: [] as Array<[number, number]>,
          mins: 0,
          best: null as number | null,
          bestAt: null as number | null,
          tot: new Map<number, number>(),
        };
        if (!previous.has(key)) group.parts.push([minute, minute + 1]);
        else group.parts[group.parts.length - 1][1] = minute + 1;
        group.mins++;
        group.tot.set(
          minute,
          indexes.reduce(
            (s, i) => s + (mine[i].rec.mn[minuteIn(mine[i], minute)] ?? 0),
            0,
          ),
        );
        byKey.set(key, group);
        now.set(key, key);
      }
    }
    previous = now;
  }
  const out: PartyGroup[] = [];
  for (const group of byKey.values()) {
    if (group.mins < PARSE_WINDOW_MIN) continue;
    for (const [start, end] of group.parts)
      for (
        let windowStart = start;
        windowStart + PARSE_WINDOW_MIN <= end;
        windowStart++
      ) {
        let sum = 0;
        for (let k = windowStart; k < windowStart + PARSE_WINDOW_MIN; k++)
          sum += group.tot.get(k) ?? 0;
        const rate = Math.round(
          (sum / (PARSE_WINDOW_MIN * minuteMs)) * 3_600_000,
        );
        if (group.best === null || rate > group.best) {
          group.best = rate;
          group.bestAt = windowStart;
        }
      }
    const {tot: _t, ...rest} = group;
    out.push(rest);
  }
  return out.sort((a, b) => a.parts[0][0] - b.parts[0][0]);
}

/** The size range a group or party is compared within: 2–3 or 4–6 (1: solo). */
export const sizeBucket = (n: number) => (n >= 4 ? 4 : n >= 2 ? 2 : 1);
