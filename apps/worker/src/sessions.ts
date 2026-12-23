// Finished EXP sessions: saved with a short link id for their report (party.quest/s/<id>), from a
// room or from your own inbox. Kept a year, so shared links keep working. Also the parses
// (how a session ranks on its map), and the map and player pages built from them.

import { type ExpRecord, type ExpSummary, PARSE_MIN_MS, lvBucket, mainOf, mapById, parseOf } from '@tq/protocol';
import type { Env } from './env';
import { randomId } from './env';
import { logErr } from './log';

export const SESSION_KEEP_MS = 365 * 86_400_000;

/**
 * Save a finished session (a minute or more). Returns its link id at once; the write finishes in
 * the background (`wait` is the object's waitUntil).
 */
export function saveSession(env: Env, wait: (p: Promise<unknown>) => void, o: { uid: string; ign?: string | null; sum: ExpSummary; rec: ExpRecord; place: string }): string {
  const id = randomId(10);
  const now = Date.now();
  const s = o.sum;
  const map = mainOf(o.rec.mp ?? [], o.rec.mn.length) || null;
  wait((async () => {
    const ign = o.ign ?? (await env.DB.prepare('SELECT ign FROM users WHERE id = ?').bind(o.uid).first<{ ign: string | null }>())?.ign ?? null;
    await env.DB.batch([
      env.DB.prepare('INSERT INTO exp_sessions (user_id, started_at, ended_at, act_ms, g, gained_pct, lv_from, lv_to, deaths, place, slug, ign, avg, best, rec, map_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(o.uid, s.since ?? now - s.ms, now, s.act ?? s.ms, s.g ?? 0, s.gainedPct, s.fromLv, s.toLv, s.deaths ?? 0, o.place, id, ign, s.avg, s.best, JSON.stringify(o.rec), map),
      env.DB.prepare('DELETE FROM exp_sessions WHERE user_id = ? AND ended_at < ?').bind(o.uid, now - SESSION_KEEP_MS),
    ]);
  })().catch(logErr('session save')));
  return id;
}

/** Sessions that count for parses: on a map, 10 minutes or more, with an average. */
const COUNTS = `map_id IS NOT NULL AND act_ms >= ${PARSE_MIN_MS} AND avg IS NOT NULL AND slug IS NOT NULL`;

/** Everyone's average EXP/hr on a map (the parse pool); with `lv`, only players in the same 5 levels. */
async function pool(env: Env, map: string, lv: number | null, but?: string): Promise<number[]> {
  const b = lv === null ? null : lvBucket(lv);
  const r = await env.DB.prepare(`SELECT avg FROM exp_sessions WHERE ${COUNTS} AND map_id = ?${b === null ? '' : ' AND lv_from >= ? AND lv_from < ?'} AND slug != ? ORDER BY ended_at DESC LIMIT 5000`)
    .bind(...(b === null ? [map, but ?? ''] : [map, b, b + 5, but ?? ''])).all<{ avg: number }>();
  return (r.results ?? []).map((x) => x.avg);
}

/** The parse pools for the overlay's live parse: everyone on the map, and players near this level. */
export async function mapBench(env: Env, map: string, lv: number) {
  if (!mapById(map)) return null;
  const [all, near] = await Promise.all([pool(env, map, null), pool(env, map, lv)]);
  return { map, lv: lvBucket(lv), pool: all.sort((a, b) => a - b), lvPool: near.sort((a, b) => a - b) };
}

/** Why a session has no parse: no map, too short, or too few sessions on its map yet. */
export type NoParse = 'map' | 'short' | 'few';

/** A session's parses: against everyone on its map, and against players near its level. */
async function parsesOf(env: Env, s: { map: string | null; avg: number | null; act: number; fromLv: number }, slug: string) {
  if (!s.map || !mapById(s.map)) return { why: 'map' as NoParse, parse: null };
  if (!s.avg || s.act < PARSE_MIN_MS) return { why: 'short' as NoParse, parse: null };
  const [all, near] = await Promise.all([pool(env, s.map, null, slug), pool(env, s.map, s.fromLv, slug)]);
  const p = parseOf(s.avg, all);
  return { why: p === null ? ('few' as NoParse) : null, parse: { p, n: all.length, lvP: parseOf(s.avg, near), lvN: near.length, lv: lvBucket(s.fromLv) } };
}

/** A session's report, for anyone with the link. `mine`: the viewer saved it (and may set its map). */
export async function sessionReport(env: Env, slug: string, viewer?: string | null) {
  const r = await env.DB.prepare('SELECT user_id AS uid, ign, started_at AS startedAt, ended_at AS endedAt, act_ms AS act, g, gained_pct AS gainedPct, lv_from AS fromLv, lv_to AS toLv, deaths, place, avg, best, rec, map_id AS map FROM exp_sessions WHERE slug = ?')
    .bind(slug).first<{ uid: string; ign: string | null; startedAt: number; endedAt: number; act: number; g: number; gainedPct: number; fromLv: number; toLv: number; deaths: number; place: string; avg: number | null; best: number | null; rec: string | null; map: string | null }>();
  if (!r) return null;
  const { uid, ...rest } = r;
  const pr = await parsesOf(env, r, slug);
  return { ...rest, mine: !!viewer && viewer === uid, mapName: mapById(r.map)?.name ?? null, parse: pr.parse, why: pr.why, rec: r.rec ? (JSON.parse(r.rec) as ExpRecord) : { mn: [], sm: [], pl: [] } };
}

/** The owner names the map of a finished session (forgot to pick it). */
export async function setSessionMap(env: Env, slug: string, uid: string, map: string) {
  if (!mapById(map)) return 'bad_map';
  const r = await env.DB.prepare('SELECT rec FROM exp_sessions WHERE slug = ? AND user_id = ?').bind(slug, uid).first<{ rec: string | null }>();
  if (!r) return 'not_found';
  const rec = r.rec ? (JSON.parse(r.rec) as ExpRecord) : { mn: [], sm: [], pl: [] };
  rec.mp = [[0, map]];
  await env.DB.prepare('UPDATE exp_sessions SET map_id = ?, rec = ? WHERE slug = ? AND user_id = ?').bind(map, JSON.stringify(rec), slug, uid).run();
  return null;
}

interface Row { slug: string; ign: string | null; avg: number; act: number; g: number; lv: number; at: number; uid: string }

/**
 * A map's page: rankings (each player's best session) and statistics. All levels unless `lv` picks
 * a 5-level range; parses are against the same set.
 */
export async function mapPage(env: Env, map: string, lv: number | null) {
  const m = mapById(map);
  if (!m) return null;
  const all = await env.DB.prepare(`SELECT slug, ign, avg, act_ms AS act, g, lv_from AS lv, ended_at AS at, user_id AS uid FROM exp_sessions WHERE ${COUNTS} AND map_id = ? ORDER BY avg DESC LIMIT 5000`)
    .bind(map).all<Row>();
  const rows = all.results ?? [];
  const q = (xs: number[], f: number) => xs[Math.min(xs.length - 1, Math.floor(f * xs.length))];
  const stat = (b: number | null, xs: Row[]) => {
    const v = xs.map((x) => x.avg).sort((a, c) => a - c);
    return { lv: b, n: v.length, players: new Set(xs.map((x) => x.uid)).size, median: q(v, 0.5), p75: q(v, 0.75), best: v[v.length - 1], hist: hist(v) };
  };
  const byB = new Map<number, Row[]>();
  for (const r of rows) { const b = lvBucket(r.lv); byB.set(b, [...(byB.get(b) ?? []), r]); }
  const buckets = [...byB.entries()].sort((a, b) => a[0] - b[0]).map(([b, xs]) => stat(b, xs));
  const pick = lv === null ? null : lvBucket(lv);
  const inSet = pick === null ? rows : byB.get(pick) ?? [];
  const pool = inSet.map((x) => x.avg);
  const seen = new Set<string>();
  const top = inSet.filter((r) => (seen.has(r.uid) ? false : (seen.add(r.uid), true))).slice(0, 100)
    .map((r) => ({ id: r.slug, ign: r.ign, avg: r.avg, act: r.act, g: r.g, lv: r.lv, at: r.at, parse: parseOf(r.avg, without(pool, r.avg)) }));
  return { map: m, lv: pick, sessions: rows.length, overall: rows.length ? stat(null, rows) : null, buckets, top };
}

/** The pool without one session (itself). */
function without(pool: number[], v: number) {
  const i = pool.indexOf(v);
  return i < 0 ? pool : [...pool.slice(0, i), ...pool.slice(i + 1)];
}

/** Ten bars from the slowest to the fastest session. */
function hist(v: number[]) {
  if (!v.length) return { lo: 0, hi: 0, n: [] as number[] };
  const lo = v[0], hi = v[v.length - 1], w = (hi - lo) / 10 || 1;
  const n = Array.from({ length: 10 }, () => 0);
  for (const x of v) n[Math.min(9, Math.floor((x - lo) / w))]++;
  return { lo, hi, n };
}

/** A player's page: their sessions, newest first, each with its parse. */
export async function playerPage(env: Env, ign: string) {
  const r = await env.DB.prepare('SELECT slug AS id, started_at AS at, act_ms AS act, g, gained_pct AS gainedPct, lv_from AS fromLv, lv_to AS toLv, avg, place, map_id AS map FROM exp_sessions WHERE ign = ? COLLATE NOCASE AND slug IS NOT NULL ORDER BY ended_at DESC LIMIT 100')
    .bind(ign).all<{ id: string; at: number; act: number; g: number; gainedPct: number; fromLv: number; toLv: number; avg: number | null; place: string; map: string | null }>();
  const list = r.results ?? [];
  if (!list.length) return null;
  const name = (await env.DB.prepare('SELECT ign FROM exp_sessions WHERE ign = ? COLLATE NOCASE ORDER BY ended_at DESC LIMIT 1').bind(ign).first<{ ign: string }>())?.ign ?? ign;
  // One pool per map (everyone's sessions there).
  const pools = new Map<string, number[]>();
  const sessions = [];
  for (const s of list) {
    let parse: number | null = null;
    let why: NoParse | null = null;
    if (!s.map || !mapById(s.map)) why = 'map';
    else if (!s.avg || s.act < PARSE_MIN_MS) why = 'short';
    else {
      if (!pools.has(s.map)) pools.set(s.map, await pool(env, s.map, null));
      parse = parseOf(s.avg, without(pools.get(s.map)!, s.avg));
      if (parse === null) why = 'few';
    }
    sessions.push({ ...s, mapName: mapById(s.map)?.name ?? null, parse, why });
  }
  return { ign: name, sessions };
}

/** Maps with sessions, most first, for the maps page. */
export async function mapIndex(env: Env) {
  const r = await env.DB.prepare(`SELECT map_id AS map, COUNT(*) AS n, COUNT(DISTINCT user_id) AS players, MAX(avg) AS best, MAX(ended_at) AS last FROM exp_sessions WHERE ${COUNTS} GROUP BY map_id ORDER BY n DESC LIMIT 200`)
    .all<{ map: string; n: number; players: number; best: number; last: number }>();
  return { maps: (r.results ?? []).filter((x) => mapById(x.map)).map((x) => ({ ...x, name: mapById(x.map)!.name, street: mapById(x.map)!.street })) };
}
