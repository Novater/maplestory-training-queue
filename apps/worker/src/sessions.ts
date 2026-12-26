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
  levelBucket,
  mainOf,
  mapById,
  mapRuns,
  parseOf,
} from '@tq/protocol';
import type {Env} from './env';
import {randomId} from './env';
import {logError} from './log';
import {partyLinks, updatePartyLogs} from './party';

const SESSION_KEEP_MS = 365 * 86_400_000;

const runInserts = (
  env: Env,
  session: {slug: string; uid: string; ign: string | null; endedAt: number},
  runs: MapRun[],
) =>
  runs
    .filter(r => mapById(r.map))
    .map(run =>
      env.DB.prepare(
        'INSERT INTO exp_runs (slug, user_id, ign, map_id, lv, mins, g, avg, best, best_at, ended_at, psize) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        session.slug,
        session.uid,
        session.ign,
        run.map,
        run.lv,
        run.mins,
        run.g,
        run.avg,
        run.best,
        run.bestAt,
        session.endedAt,
        run.psize,
      ),
    );

/**
 * Save a finished session (a minute or more). Returns its link id at once; the write finishes in
 * the background (`wait` is the object's waitUntil).
 */
export function saveSession(
  env: Env,
  wait: (p: Promise<unknown>) => void,
  session: {
    uid: string;
    ign?: string | null;
    sum: ExpSummary;
    rec: ExpRecord;
    place: string;
  },
): string {
  const id = randomId(10);
  const now = Date.now();
  const summary = session.sum;
  const map = mainOf(session.rec.mp ?? [], session.rec.mn.length) || null;
  const runs = mapRuns(session.rec, summary.fromLv);
  wait(
    (async () => {
      const ign =
        session.ign ??
        (
          await env.DB.prepare('SELECT ign FROM users WHERE id = ?')
            .bind(session.uid)
            .first<{ign: string | null}>()
        )?.ign ??
        null;
      await env.DB.batch([
        env.DB.prepare(
          'INSERT INTO exp_sessions (user_id, started_at, ended_at, act_ms, g, gained_pct, lv_from, lv_to, deaths, place, slug, ign, avg, best, rec, map_id, runs) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        ).bind(
          session.uid,
          summary.since ?? now - summary.ms,
          now,
          summary.act ?? summary.ms,
          summary.g ?? 0,
          summary.gainedPct,
          summary.fromLv,
          summary.toLv,
          summary.deaths ?? 0,
          session.place,
          id,
          ign,
          summary.avg,
          summary.best,
          JSON.stringify(session.rec),
          map,
          runs.length,
        ),
        ...runInserts(
          env,
          {slug: id, uid: session.uid, ign, endedAt: now},
          runs,
        ),
        env.DB.prepare(
          'DELETE FROM exp_sessions WHERE user_id = ? AND ended_at < ?',
        ).bind(session.uid, now - SESSION_KEEP_MS),
        env.DB.prepare(
          'DELETE FROM exp_runs WHERE user_id = ? AND ended_at < ?',
        ).bind(session.uid, now - SESSION_KEEP_MS),
      ]);
      // Partied in the game (by its own bars or the others'): build or grow its party logs.
      await updatePartyLogs(env, id).catch(logError('party logs'));
    })().catch(logError('session save')),
  );
  return id;
}

/** Older sessions saved before per-map runs: work theirs out (a batch at a time, until none are left). */
let runsDone = false;
async function ensureRuns(env: Env) {
  if (runsDone) return;
  const result = await env.DB.prepare(
    'SELECT slug, user_id AS uid, ign, lv_from AS fromLv, ended_at AS endedAt, rec FROM exp_sessions WHERE runs IS NULL AND slug IS NOT NULL LIMIT 200',
  ).all<{
    slug: string;
    uid: string;
    ign: string | null;
    fromLv: number;
    endedAt: number;
    rec: string | null;
  }>();
  const list = result.results ?? [];
  if (!list.length) {
    runsDone = true;
    return;
  }
  const stmts = [];
  for (const row of list) {
    let runs: MapRun[] = [];
    try {
      runs = row.rec
        ? mapRuns(JSON.parse(row.rec) as ExpRecord, row.fromLv)
        : [];
    } catch {
      /* a broken record: no runs */
    }
    stmts.push(
      env.DB.prepare('DELETE FROM exp_runs WHERE slug = ?').bind(row.slug),
      ...runInserts(env, row, runs),
      env.DB.prepare('UPDATE exp_sessions SET runs = ? WHERE slug = ?').bind(
        runs.length,
        row.slug,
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
  level: number | null,
  but?: string,
  psize = 1,
): Promise<number[]> {
  const bucket = level === null ? null : levelBucket(level);
  const result = await env.DB.prepare(
    `SELECT best FROM exp_runs WHERE map_id = ? AND best IS NOT NULL AND COALESCE(psize, 1) = ?${bucket === null ? '' : ' AND lv >= ? AND lv < ?'} AND slug != ? ORDER BY ended_at DESC LIMIT 5000`,
  )
    .bind(
      ...(bucket === null
        ? [map, psize, but ?? '']
        : [map, psize, bucket, bucket + 5, but ?? '']),
    )
    .all<{best: number}>();
  return (result.results ?? []).map(x => x.best);
}

/** The parse pools for a map near a level (kept for the overlay's live parse). */
export async function mapBench(env: Env, map: string, level: number) {
  if (!mapById(map)) return null;
  await ensureRuns(env);
  const [all, near] = await Promise.all([
    pool(env, map, null),
    pool(env, map, level),
  ]);
  return {
    map,
    lv: levelBucket(level),
    pool: all.sort((a, b) => a - b),
    lvPool: near.sort((a, b) => a - b),
  };
}

/** Why a map in a session has no parse: no map at all, never 10 minutes in a row, or too few others there yet. */
type NoParse = 'map' | 'short' | 'few';
interface RunParse {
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
      .map(async run => {
        const gameMap = mapById(run.map)!;
        const base = {...run, name: gameMap.name, street: gameMap.street};
        if (run.best === null)
          return {
            ...base,
            parse: null as RunParse | null,
            why: 'short' as NoParse | null,
          };
        const [all, near] = await Promise.all([
          pool(env, run.map, null, slug, run.psize),
          pool(env, run.map, run.lv, slug, run.psize),
        ]);
        const percentile = parseOf(run.best, all);
        return {
          ...base,
          parse: {
            p: percentile,
            n: all.length,
            lvP: parseOf(run.best, near),
            lvN: near.length,
            lv: levelBucket(run.lv),
            size: run.psize,
          } as RunParse | null,
          why: (percentile === null ? 'few' : null) as NoParse | null,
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
  const result = await env.DB.prepare(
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
  if (!result) return null;
  await ensureRuns(env);
  const {uid, ...rest} = result;
  const record = result.rec
    ? (JSON.parse(result.rec) as ExpRecord)
    : {mn: [], sm: [], pl: []};
  const maps = await runsWithParses(env, mapRuns(record, result.fromLv), slug);
  // The header's parse: the map with the most minutes.
  const main = maps[0] ?? null;
  const parties = await partyLinks(env, slug).catch(() => []);
  return {
    ...rest,
    rec: record,
    maps,
    parties,
    mine: !!viewer && viewer === uid,
    map: main?.map ?? result.map,
    mapName: main?.name ?? mapById(result.map)?.name ?? null,
    parse: main?.parse ?? null,
    why: main ? main.why : ('map' as NoParse),
  };
}

/** The owner names the map of a finished session (forgot to pick it): the whole session was there. */
export async function setSessionMap(
  env: Env,
  slug: string,
  userId: string,
  map: string,
) {
  if (!mapById(map)) return 'bad_map';
  const result = await env.DB.prepare(
    'SELECT rec, ign, lv_from AS fromLv, ended_at AS endedAt FROM exp_sessions WHERE slug = ? AND user_id = ?',
  )
    .bind(slug, userId)
    .first<{
      rec: string | null;
      ign: string | null;
      fromLv: number;
      endedAt: number;
    }>();
  if (!result) return 'not_found';
  const record = result.rec
    ? (JSON.parse(result.rec) as ExpRecord)
    : {mn: [], sm: [], pl: []};
  record.mp = [[0, map]];
  const runs = mapRuns(record, result.fromLv);
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE exp_sessions SET map_id = ?, rec = ?, runs = ? WHERE slug = ? AND user_id = ?',
    ).bind(map, JSON.stringify(record), runs.length, slug, userId),
    env.DB.prepare('DELETE FROM exp_runs WHERE slug = ?').bind(slug),
    ...runInserts(
      env,
      {slug, uid: userId, ign: result.ign, endedAt: result.endedAt},
      runs,
    ),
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
  level: number | null,
  size = 1,
  days = 0,
  me = '',
) {
  const gameMap = mapById(map);
  if (!gameMap) return null;
  await ensureRuns(env);
  const psize = size >= 4 ? 4 : size >= 2 ? 2 : 1;
  const since = days > 0 ? Date.now() - days * 86_400_000 : 0;
  const all = await env.DB.prepare(
    'SELECT slug, ign, best, avg, mins, g, lv, ended_at AS at, user_id AS uid FROM exp_runs WHERE map_id = ? AND best IS NOT NULL AND COALESCE(psize, 1) = ? AND ended_at >= ? ORDER BY best DESC LIMIT 5000',
  )
    .bind(map, psize, since)
    .all<Row>();
  const rows = all.results ?? [];
  const quantile = (values: number[], f: number) =>
    values[Math.min(values.length - 1, Math.floor(f * values.length))];
  const stat = (bucket: number | null, bucketRows: Row[]) => {
    const bests = bucketRows.map(x => x.best).sort((a, c) => a - c);
    return {
      lv: bucket,
      n: bests.length,
      players: new Set(bucketRows.map(x => x.uid)).size,
      median: quantile(bests, 0.5),
      p75: quantile(bests, 0.75),
      best: bests[bests.length - 1],
      hist: hist(bests),
    };
  };
  const byBucket = new Map<number, Row[]>();
  for (const row of rows) {
    const b = levelBucket(row.lv);
    byBucket.set(b, [...(byBucket.get(b) ?? []), row]);
  }
  const buckets = [...byBucket.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([b, bucketRows]) => stat(b, bucketRows));
  const pick = level === null ? null : levelBucket(level);
  const inSet = pick === null ? rows : (byBucket.get(pick) ?? []);
  const bests = inSet.map(x => x.best);
  const seen = new Set<string>();
  const each = inSet.filter(r =>
    seen.has(r.uid) ? false : (seen.add(r.uid), true),
  );
  const view = (row: Row) => ({
    id: row.slug,
    ign: row.ign,
    best: row.best,
    avg: row.avg,
    mins: row.mins,
    g: row.g,
    lv: row.lv,
    at: row.at,
    parse: parseOf(row.best, without(bests, row.best)),
  });
  const top = each.slice(0, 100).map(view);
  // Where a player stands (their best here), for "You" above the table.
  const myIndex = me
    ? each.findIndex(r => (r.ign ?? '').toLowerCase() === me.toLowerCase())
    : -1;
  const you = myIndex >= 0 ? {...view(each[myIndex]), rank: myIndex + 1} : null;
  return {
    map: gameMap,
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
function without(values: number[], v: number) {
  const i = values.indexOf(v);
  return i < 0 ? values : [...values.slice(0, i), ...values.slice(i + 1)];
}

/** Ten bars from the slowest to the fastest. */
function hist(v: number[]) {
  if (!v.length) return {lo: 0, hi: 0, n: [] as number[]};
  const lowest = v[0],
    highest = v[v.length - 1],
    w = (highest - lowest) / 10 || 1;
  const n = Array.from({length: 10}, () => 0);
  for (const x of v) n[Math.min(9, Math.floor((x - lowest) / w))]++;
  return {lo: lowest, hi: highest, n};
}

/** A player's page: their sessions, newest first, each with a parse for each of its maps. */
export async function playerPage(env: Env, ign: string) {
  await ensureRuns(env);
  const result = await env.DB.prepare(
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
  const list = result.results ?? [];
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
  for (const row of list) {
    const maps = [];
    for (const x of bySlug.get(row.id) ?? []) {
      const gameMap = mapById(x.map);
      if (!gameMap) continue;
      let parse: number | null = null;
      let reason: NoParse | null = null;
      if (x.best === null) reason = 'short';
      else {
        const k = `${x.map}:${x.psize}`;
        if (!pools.has(k))
          pools.set(k, await pool(env, x.map, null, undefined, x.psize));
        parse = parseOf(x.best, without(pools.get(k)!, x.best));
        if (parse === null) reason = 'few';
      }
      maps.push({
        map: x.map,
        name: gameMap.name,
        mins: x.mins,
        best: x.best,
        parse,
        why: reason,
        size: x.psize,
      });
    }
    const main = maps[0];
    sessions.push({
      ...row,
      maps,
      map: main?.map ?? row.map,
      mapName: main?.name ?? mapById(row.map)?.name ?? null,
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
  const result = await env.DB.prepare(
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
  const byMap = new Map<
    string,
    Map<string, {ign: string | null; lv: number; best: number; at: number}>
  >();
  for (const x of result.results ?? []) {
    if (!mapById(x.map)) continue;
    const m = byMap.get(x.map) ?? new Map();
    byMap.set(x.map, m);
    if (!m.has(x.uid)) m.set(x.uid, x);
  }
  const maps = [...byMap.entries()]
    .map(([id, players]) => {
      const list = [...players.values()];
      const bests = list.map(x => x.best).sort((a, b) => a - b);
      const levels = list.map(x => x.lv).sort((a, b) => a - b);
      const top = list.reduce((a, b) => (b.best > a.best ? b : a));
      const gameMap = mapById(id)!;
      return {
        map: id,
        name: gameMap.name,
        street: gameMap.street,
        region: gameMap.region,
        players: list.length,
        median: bests[Math.floor(bests.length / 2)],
        best: top.best,
        top: top.ign,
        lvMin: levels[0],
        lvMax: levels[levels.length - 1],
        lvMid: levels[Math.floor(levels.length / 2)],
        last: Math.max(...list.map(x => x.at)),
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
