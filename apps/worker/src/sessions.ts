// Finished EXP sessions: saved with a short link id for their report (partyquest.gg/s/<id>), from a
// room or from your own inbox. Kept a year, so shared links keep working. Also the parses and the
// map and player pages built from them.
//
// Parses are per map, like Warcraft Logs' per boss: each map in a session (its visits added
// together) is ranked by its best 10 minutes in a row against everyone's best 10 minutes there.
// The maps of each session are kept in exp_runs; older sessions get theirs worked out the first
// time a page needs them.

import {
  type ExpRecord,
  type ExpSummary,
  type MapRun,
  lvBucket,
  mainOf,
  mapById,
  mapRuns,
  parseOf,
} from '@tq/protocol';
import type {Env} from './env';
import {randomId} from './env';
import {logErr} from './log';
import {partyLinks, updatePartyLogs} from './party';

export const SESSION_KEEP_MS = 365 * 86_400_000;

const runInserts = (
  env: Env,
  o: {slug: string; uid: string; ign: string | null; endedAt: number},
  runs: MapRun[],
) =>
  runs
    .filter(r => mapById(r.map))
    .map(r =>
      env.DB.prepare(
        'INSERT INTO exp_runs (slug, user_id, ign, map_id, lv, mins, g, avg, best, best_at, ended_at, psize) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        o.slug,
        o.uid,
        o.ign,
        r.map,
        r.lv,
        r.mins,
        r.g,
        r.avg,
        r.best,
        r.bestAt,
        o.endedAt,
        r.psize,
      ),
    );

/**
 * Save a finished session (a minute or more). Returns its link id at once; the write finishes in
 * the background (`wait` is the object's waitUntil).
 */
export function saveSession(
  env: Env,
  wait: (p: Promise<unknown>) => void,
  o: {
    uid: string;
    ign?: string | null;
    sum: ExpSummary;
    rec: ExpRecord;
    place: string;
  },
): string {
  const id = randomId(10);
  const now = Date.now();
  const s = o.sum;
  const map = mainOf(o.rec.mp ?? [], o.rec.mn.length) || null;
  const runs = mapRuns(o.rec, s.fromLv);
  wait(
    (async () => {
      const ign =
        o.ign ??
        (
          await env.DB.prepare('SELECT ign FROM users WHERE id = ?')
            .bind(o.uid)
            .first<{ign: string | null}>()
        )?.ign ??
        null;
      await env.DB.batch([
        env.DB.prepare(
          'INSERT INTO exp_sessions (user_id, started_at, ended_at, act_ms, g, gained_pct, lv_from, lv_to, deaths, place, slug, ign, avg, best, rec, map_id, runs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).bind(
          o.uid,
          s.since ?? now - s.ms,
          now,
          s.act ?? s.ms,
          s.g ?? 0,
          s.gainedPct,
          s.fromLv,
          s.toLv,
          s.deaths ?? 0,
          o.place,
          id,
          ign,
          s.avg,
          s.best,
          JSON.stringify(o.rec),
          map,
          runs.length,
        ),
        ...runInserts(env, {slug: id, uid: o.uid, ign, endedAt: now}, runs),
        env.DB.prepare(
          'DELETE FROM exp_sessions WHERE user_id = ? AND ended_at < ?',
        ).bind(o.uid, now - SESSION_KEEP_MS),
        env.DB.prepare(
          'DELETE FROM exp_runs WHERE user_id = ? AND ended_at < ?',
        ).bind(o.uid, now - SESSION_KEEP_MS),
      ]);
      // Partied in the game (by its own bars or the others'): build or grow its party logs.
      await updatePartyLogs(env, id).catch(logErr('party logs'));
    })().catch(logErr('session save')),
  );
  return id;
}

/** Older sessions saved before per-map runs: work theirs out (a batch at a time, until none are left). */
let runsDone = false;
async function ensureRuns(env: Env) {
  if (runsDone) return;
  const r = await env.DB.prepare(
    'SELECT slug, user_id AS uid, ign, lv_from AS fromLv, ended_at AS endedAt, rec FROM exp_sessions WHERE runs IS NULL AND slug IS NOT NULL LIMIT 200',
  ).all<{
    slug: string;
    uid: string;
    ign: string | null;
    fromLv: number;
    endedAt: number;
    rec: string | null;
  }>();
  const list = r.results ?? [];
  if (!list.length) {
    runsDone = true;
    return;
  }
  const stmts = [];
  for (const s of list) {
    let runs: MapRun[] = [];
    try {
      runs = s.rec ? mapRuns(JSON.parse(s.rec) as ExpRecord, s.fromLv) : [];
    } catch {
      /* a broken record: no runs */
    }
    stmts.push(
      env.DB.prepare('DELETE FROM exp_runs WHERE slug = ?').bind(s.slug),
      ...runInserts(env, s, runs),
      env.DB.prepare('UPDATE exp_sessions SET runs = ? WHERE slug = ?').bind(
        runs.length,
        s.slug,
      ),
    );
  }
  await env.DB.batch(stmts);
  if (list.length < 200) runsDone = true;
}

/**
 * Everyone's best 10 minutes on a map (the parse pool), in the same party size (1 solo, 2 for 2–3,
 * 4 for 4–6); with `lv`, only players in the same 5 levels.
 */
async function pool(
  env: Env,
  map: string,
  lv: number | null,
  but?: string,
  psize = 1,
): Promise<number[]> {
  const b = lv === null ? null : lvBucket(lv);
  const r = await env.DB.prepare(
    `SELECT best FROM exp_runs WHERE map_id = ? AND best IS NOT NULL AND COALESCE(psize, 1) = ?${b === null ? '' : ' AND lv >= ? AND lv < ?'} AND slug != ? ORDER BY ended_at DESC LIMIT 5000`,
  )
    .bind(
      ...(b === null
        ? [map, psize, but ?? '']
        : [map, psize, b, b + 5, but ?? '']),
    )
    .all<{best: number}>();
  return (r.results ?? []).map(x => x.best);
}

/** The parse pools for a map near a level (kept for the overlay's live parse). */
export async function mapBench(env: Env, map: string, lv: number) {
  if (!mapById(map)) return null;
  await ensureRuns(env);
  const [all, near] = await Promise.all([
    pool(env, map, null),
    pool(env, map, lv),
  ]);
  return {
    map,
    lv: lvBucket(lv),
    pool: all.sort((a, b) => a - b),
    lvPool: near.sort((a, b) => a - b),
  };
}

/** Why a map in a session has no parse: no map at all, never 10 minutes in a row, or too few others there yet. */
export type NoParse = 'map' | 'short' | 'few';
export interface RunParse {
  p: number | null;
  n: number;
  lvP: number | null;
  lvN: number;
  lv: number;
  /** Compared within this party size (1 solo, 2 for 2–3, 4 for 4–6). */ size?: number;
}

/** Each map of a session with its parse (against everyone there, and against players near its level). */
async function runsWithParses(env: Env, runs: MapRun[], slug: string) {
  return Promise.all(
    runs
      .filter(r => mapById(r.map))
      .map(async r => {
        const m = mapById(r.map)!;
        const base = {...r, name: m.name, street: m.street};
        if (r.best === null)
          return {
            ...base,
            parse: null as RunParse | null,
            why: 'short' as NoParse | null,
          };
        const [all, near] = await Promise.all([
          pool(env, r.map, null, slug, r.psize),
          pool(env, r.map, r.lv, slug, r.psize),
        ]);
        const p = parseOf(r.best, all);
        return {
          ...base,
          parse: {
            p,
            n: all.length,
            lvP: parseOf(r.best, near),
            lvN: near.length,
            lv: lvBucket(r.lv),
            size: r.psize,
          } as RunParse | null,
          why: (p === null ? 'few' : null) as NoParse | null,
        };
      }),
  );
}

/** A session's report, for anyone with the link. `mine`: the viewer saved it (and may set its map). */
export async function sessionReport(
  env: Env,
  slug: string,
  viewer?: string | null,
) {
  const r = await env.DB.prepare(
    'SELECT user_id AS uid, ign, started_at AS startedAt, ended_at AS endedAt, act_ms AS act, g, gained_pct AS gainedPct, lv_from AS fromLv, lv_to AS toLv, deaths, place, avg, best, rec, map_id AS map FROM exp_sessions WHERE slug = ?',
  )
    .bind(slug)
    .first<{
      uid: string;
      ign: string | null;
      startedAt: number;
      endedAt: number;
      act: number;
      g: number;
      gainedPct: number;
      fromLv: number;
      toLv: number;
      deaths: number;
      place: string;
      avg: number | null;
      best: number | null;
      rec: string | null;
      map: string | null;
    }>();
  if (!r) return null;
  await ensureRuns(env);
  const {uid, ...rest} = r;
  const rec = r.rec
    ? (JSON.parse(r.rec) as ExpRecord)
    : {mn: [], sm: [], pl: []};
  const maps = await runsWithParses(env, mapRuns(rec, r.fromLv), slug);
  // The header's parse: the map with the most minutes.
  const main = maps[0] ?? null;
  const parties = await partyLinks(env, slug).catch(() => []);
  return {
    ...rest,
    rec,
    maps,
    parties,
    mine: !!viewer && viewer === uid,
    map: main?.map ?? r.map,
    mapName: main?.name ?? mapById(r.map)?.name ?? null,
    parse: main?.parse ?? null,
    why: main ? main.why : ('map' as NoParse),
  };
}

/** The owner names the map of a finished session (forgot to pick it): the whole session was there. */
export async function setSessionMap(
  env: Env,
  slug: string,
  uid: string,
  map: string,
) {
  if (!mapById(map)) return 'bad_map';
  const r = await env.DB.prepare(
    'SELECT rec, ign, lv_from AS fromLv, ended_at AS endedAt FROM exp_sessions WHERE slug = ? AND user_id = ?',
  )
    .bind(slug, uid)
    .first<{
      rec: string | null;
      ign: string | null;
      fromLv: number;
      endedAt: number;
    }>();
  if (!r) return 'not_found';
  const rec = r.rec
    ? (JSON.parse(r.rec) as ExpRecord)
    : {mn: [], sm: [], pl: []};
  rec.mp = [[0, map]];
  const runs = mapRuns(rec, r.fromLv);
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE exp_sessions SET map_id = ?, rec = ?, runs = ? WHERE slug = ? AND user_id = ?',
    ).bind(map, JSON.stringify(rec), runs.length, slug, uid),
    env.DB.prepare('DELETE FROM exp_runs WHERE slug = ?').bind(slug),
    ...runInserts(env, {slug, uid, ign: r.ign, endedAt: r.endedAt}, runs),
  ]);
  return null;
}

interface Row {
  slug: string;
  ign: string | null;
  best: number;
  avg: number;
  mins: number;
  g: number;
  lv: number;
  at: number;
  uid: string;
}

/**
 * A map's page: rankings (each player's best 10 minutes there) and statistics. All levels unless
 * `lv` picks a 5-level range; parses are against the same set.
 */
/** `days`: only runs that ended in the last so many days (0: all time). `me`: an IGN to find in the ranking. */
export async function mapPage(
  env: Env,
  map: string,
  lv: number | null,
  size = 1,
  days = 0,
  me = '',
) {
  const m = mapById(map);
  if (!m) return null;
  await ensureRuns(env);
  const psize = size >= 4 ? 4 : size >= 2 ? 2 : 1;
  const since = days > 0 ? Date.now() - days * 86_400_000 : 0;
  const all = await env.DB.prepare(
    'SELECT slug, ign, best, avg, mins, g, lv, ended_at AS at, user_id AS uid FROM exp_runs WHERE map_id = ? AND best IS NOT NULL AND COALESCE(psize, 1) = ? AND ended_at >= ? ORDER BY best DESC LIMIT 5000',
  )
    .bind(map, psize, since)
    .all<Row>();
  const rows = all.results ?? [];
  const q = (xs: number[], f: number) =>
    xs[Math.min(xs.length - 1, Math.floor(f * xs.length))];
  const stat = (b: number | null, xs: Row[]) => {
    const v = xs.map(x => x.best).sort((a, c) => a - c);
    return {
      lv: b,
      n: v.length,
      players: new Set(xs.map(x => x.uid)).size,
      median: q(v, 0.5),
      p75: q(v, 0.75),
      best: v[v.length - 1],
      hist: hist(v),
    };
  };
  const byB = new Map<number, Row[]>();
  for (const r of rows) {
    const b = lvBucket(r.lv);
    byB.set(b, [...(byB.get(b) ?? []), r]);
  }
  const buckets = [...byB.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([b, xs]) => stat(b, xs));
  const pick = lv === null ? null : lvBucket(lv);
  const inSet = pick === null ? rows : (byB.get(pick) ?? []);
  const pl = inSet.map(x => x.best);
  const seen = new Set<string>();
  const each = inSet.filter(r =>
    seen.has(r.uid) ? false : (seen.add(r.uid), true),
  );
  const view = (r: Row) => ({
    id: r.slug,
    ign: r.ign,
    best: r.best,
    avg: r.avg,
    mins: r.mins,
    g: r.g,
    lv: r.lv,
    at: r.at,
    parse: parseOf(r.best, without(pl, r.best)),
  });
  const top = each.slice(0, 100).map(view);
  // Where a player stands (their best here), for "You" above the table.
  const at = me
    ? each.findIndex(r => (r.ign ?? '').toLowerCase() === me.toLowerCase())
    : -1;
  const you = at >= 0 ? {...view(each[at]), rank: at + 1} : null;
  return {
    map: m,
    lv: pick,
    size: psize,
    days,
    sessions: rows.length,
    players: each.length,
    overall: rows.length ? stat(null, rows) : null,
    buckets,
    top,
    you,
  };
}

/** The pool without one run (itself). */
function without(pl: number[], v: number) {
  const i = pl.indexOf(v);
  return i < 0 ? pl : [...pl.slice(0, i), ...pl.slice(i + 1)];
}

/** Ten bars from the slowest to the fastest. */
function hist(v: number[]) {
  if (!v.length) return {lo: 0, hi: 0, n: [] as number[]};
  const lo = v[0],
    hi = v[v.length - 1],
    w = (hi - lo) / 10 || 1;
  const n = Array.from({length: 10}, () => 0);
  for (const x of v) n[Math.min(9, Math.floor((x - lo) / w))]++;
  return {lo, hi, n};
}

/** A player's page: their sessions, newest first, each with a parse for each of its maps. */
export async function playerPage(env: Env, ign: string) {
  await ensureRuns(env);
  const r = await env.DB.prepare(
    'SELECT slug AS id, started_at AS at, act_ms AS act, g, gained_pct AS gainedPct, lv_from AS fromLv, lv_to AS toLv, avg, place, map_id AS map FROM exp_sessions WHERE ign = ? COLLATE NOCASE AND slug IS NOT NULL ORDER BY ended_at DESC LIMIT 100',
  )
    .bind(ign)
    .all<{
      id: string;
      at: number;
      act: number;
      g: number;
      gainedPct: number;
      fromLv: number;
      toLv: number;
      avg: number | null;
      place: string;
      map: string | null;
    }>();
  const list = r.results ?? [];
  if (!list.length) return null;
  const name =
    (
      await env.DB.prepare(
        'SELECT ign FROM exp_sessions WHERE ign = ? COLLATE NOCASE ORDER BY ended_at DESC LIMIT 1',
      )
        .bind(ign)
        .first<{ign: string}>()
    )?.ign ?? ign;
  const runRows = await env.DB.prepare(
    `SELECT slug, map_id AS map, mins, best, COALESCE(psize, 1) AS psize FROM exp_runs WHERE slug IN (${list.map(() => '?').join(',')}) ORDER BY mins DESC`,
  )
    .bind(...list.map(s => s.id))
    .all<{
      slug: string;
      map: string;
      mins: number;
      best: number | null;
      psize: number;
    }>();
  const bySlug = new Map<
    string,
    Array<{map: string; mins: number; best: number | null; psize: number}>
  >();
  for (const x of runRows.results ?? [])
    bySlug.set(x.slug, [...(bySlug.get(x.slug) ?? []), x]);
  // One pool per map (everyone's best 10 minutes there).
  const pools = new Map<string, number[]>();
  const sessions = [];
  for (const s of list) {
    const maps = [];
    for (const x of bySlug.get(s.id) ?? []) {
      const m = mapById(x.map);
      if (!m) continue;
      let parse: number | null = null;
      let why: NoParse | null = null;
      if (x.best === null) why = 'short';
      else {
        const k = `${x.map}:${x.psize}`;
        if (!pools.has(k))
          pools.set(k, await pool(env, x.map, null, undefined, x.psize));
        parse = parseOf(x.best, without(pools.get(k)!, x.best));
        if (parse === null) why = 'few';
      }
      maps.push({
        map: x.map,
        name: m.name,
        mins: x.mins,
        best: x.best,
        parse,
        why,
        size: x.psize,
      });
    }
    const main = maps[0];
    sessions.push({
      ...s,
      maps,
      map: main?.map ?? s.map,
      mapName: main?.name ?? mapById(s.map)?.name ?? null,
      parse: main?.parse ?? null,
      why: main ? main.why : ('map' as NoParse),
    });
  }
  return {ign: name, sessions};
}

/** Maps with sessions, most first, for the maps page. */
/**
 * Every map people trained on (10 minutes or more in a row), like a raid tier's boss list: players,
 * the median and fastest best 10 minutes, who's fastest, and the levels they trained at there.
 * `size`: party size (1 solo, 2 for 2–3, 4 for 4–6). `days`: only the last so many days (0: all time).
 */
export async function mapIndex(env: Env, size = 1, days = 0) {
  await ensureRuns(env);
  const psize = size >= 4 ? 4 : size >= 2 ? 2 : 1;
  const since = days > 0 ? Date.now() - days * 86_400_000 : 0;
  const r = await env.DB.prepare(
    'SELECT map_id AS map, user_id AS uid, ign, lv, best, ended_at AS at FROM exp_runs WHERE best IS NOT NULL AND COALESCE(psize, 1) = ? AND ended_at >= ? ORDER BY best DESC LIMIT 20000',
  )
    .bind(psize, since)
    .all<{
      map: string;
      uid: string;
      ign: string | null;
      lv: number;
      best: number;
      at: number;
    }>();
  // Each player's best on each map.
  const by = new Map<
    string,
    Map<string, {ign: string | null; lv: number; best: number; at: number}>
  >();
  for (const x of r.results ?? []) {
    if (!mapById(x.map)) continue;
    const m = by.get(x.map) ?? new Map();
    by.set(x.map, m);
    if (!m.has(x.uid)) m.set(x.uid, x);
  }
  const maps = [...by.entries()]
    .map(([id, ps]) => {
      const v = [...ps.values()];
      const bests = v.map(x => x.best).sort((a, b) => a - b);
      const lvs = v.map(x => x.lv).sort((a, b) => a - b);
      const top = v.reduce((a, b) => (b.best > a.best ? b : a));
      const g = mapById(id)!;
      return {
        map: id,
        name: g.name,
        street: g.street,
        region: g.region,
        players: v.length,
        median: bests[Math.floor(bests.length / 2)],
        best: top.best,
        top: top.ign,
        lvMin: lvs[0],
        lvMax: lvs[lvs.length - 1],
        lvMid: lvs[Math.floor(lvs.length / 2)],
        last: Math.max(...v.map(x => x.at)),
      };
    })
    .sort((a, b) => b.players - a.players);
  return {size: psize, days, maps};
}

/** Players whose IGN starts with `q`, for the site's search box. */
export async function findPlayers(env: Env, q: string) {
  if (q.length < 2) return [];
  const r = await env.DB.prepare(
    "SELECT ign, MAX(lv_to) AS lv, COUNT(*) AS n FROM exp_sessions WHERE slug IS NOT NULL AND ign LIKE ? ESCAPE '\\' COLLATE NOCASE GROUP BY ign COLLATE NOCASE ORDER BY n DESC LIMIT 6",
  )
    .bind(`${q.replace(/[\\%_]/g, c => `\\${c}`)}%`)
    .all<{ign: string; lv: number; n: number}>();
  return r.results ?? [];
}
