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
const bucketSql = 'lv_from >= ? AND lv_from < ?';

/** Everyone's average EXP/hr on a map for players in the same 5 levels (the parse pool). */
async function pool(env: Env, map: string, lv: number, but?: string): Promise<number[]> {
  const b = lvBucket(lv);
  const r = await env.DB.prepare(`SELECT avg FROM exp_sessions WHERE ${COUNTS} AND map_id = ? AND ${bucketSql} AND slug != ? ORDER BY ended_at DESC LIMIT 5000`)
    .bind(map, b, b + 5, but ?? '').all<{ avg: number }>();
  return (r.results ?? []).map((x) => x.avg);
}

/** The parse pool for the overlay's live parse. */
export async function mapBench(env: Env, map: string, lv: number) {
  if (!mapById(map)) return null;
  const p = await pool(env, map, lv);
  return { map, lv: lvBucket(lv), pool: p.sort((a, b) => a - b) };
}

/** A session's report, for anyone with the link. */
export async function sessionReport(env: Env, slug: string) {
  const r = await env.DB.prepare('SELECT ign, started_at AS startedAt, ended_at AS endedAt, act_ms AS act, g, gained_pct AS gainedPct, lv_from AS fromLv, lv_to AS toLv, deaths, place, avg, best, rec, map_id AS map FROM exp_sessions WHERE slug = ?')
    .bind(slug).first<{ ign: string | null; startedAt: number; endedAt: number; act: number; g: number; gainedPct: number; fromLv: number; toLv: number; deaths: number; place: string; avg: number | null; best: number | null; rec: string | null; map: string | null }>();
  if (!r) return null;
  let parse: { p: number | null; n: number; lv: number } | null = null;
  if (r.map && r.avg && r.act >= PARSE_MIN_MS) {
    const p = await pool(env, r.map, r.fromLv, slug);
    parse = { p: parseOf(r.avg, p), n: p.length, lv: lvBucket(r.fromLv) };
  }
  return { ...r, mapName: mapById(r.map)?.name ?? null, parse, rec: r.rec ? (JSON.parse(r.rec) as ExpRecord) : { mn: [], sm: [], pl: [] } };
}

interface Row { slug: string; ign: string | null; avg: number; act: number; g: number; lv: number; at: number; uid: string }

/** A map's page: rankings (each player's best session in the level range) and statistics. */
export async function mapPage(env: Env, map: string, lv: number | null) {
  const m = mapById(map);
  if (!m) return null;
  const all = await env.DB.prepare(`SELECT slug, ign, avg, act_ms AS act, g, lv_from AS lv, ended_at AS at, user_id AS uid FROM exp_sessions WHERE ${COUNTS} AND map_id = ? ORDER BY avg DESC LIMIT 5000`)
    .bind(map).all<Row>();
  const rows = all.results ?? [];
  const byB = new Map<number, Row[]>();
  for (const r of rows) { const b = lvBucket(r.lv); byB.set(b, [...(byB.get(b) ?? []), r]); }
  const q = (xs: number[], f: number) => xs[Math.min(xs.length - 1, Math.floor(f * xs.length))];
  const buckets = [...byB.entries()].sort((a, b) => a[0] - b[0]).map(([b, xs]) => {
    const v = xs.map((x) => x.avg).sort((a, c) => a - c);
    return { lv: b, n: v.length, players: new Set(xs.map((x) => x.uid)).size, median: q(v, 0.5), p75: q(v, 0.75), best: v[v.length - 1], hist: hist(v) };
  });
  // The level range shown: the one asked for, else the one with the most sessions.
  const pick = lv !== null ? lvBucket(lv) : [...buckets].sort((a, b) => b.n - a.n)[0]?.lv ?? null;
  const inB = pick === null ? [] : byB.get(pick) ?? [];
  const pool = inB.map((x) => x.avg);
  const seen = new Set<string>();
  const top = inB.filter((r) => (seen.has(r.uid) ? false : (seen.add(r.uid), true))).slice(0, 100)
    .map((r) => ({ id: r.slug, ign: r.ign, avg: r.avg, act: r.act, g: r.g, lv: r.lv, at: r.at, parse: parseOf(r.avg, without(pool, r.avg)) }));
  return { map: m, lv: pick, sessions: rows.length, buckets, top };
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
  // One pool per map and level range.
  const pools = new Map<string, number[]>();
  const sessions = [];
  for (const s of list) {
    let parse: number | null = null;
    if (s.map && s.avg && s.act >= PARSE_MIN_MS) {
      const k = `${s.map}|${lvBucket(s.fromLv)}`;
      if (!pools.has(k)) pools.set(k, await pool(env, s.map, s.fromLv));
      parse = parseOf(s.avg, without(pools.get(k)!, s.avg));
    }
    sessions.push({ ...s, mapName: mapById(s.map)?.name ?? null, parse });
  }
  return { ign: name, sessions };
}

/** Maps with sessions, most first, for the maps page. */
export async function mapIndex(env: Env) {
  const r = await env.DB.prepare(`SELECT map_id AS map, COUNT(*) AS n, COUNT(DISTINCT user_id) AS players, MAX(avg) AS best, MAX(ended_at) AS last FROM exp_sessions WHERE ${COUNTS} GROUP BY map_id ORDER BY n DESC LIMIT 200`)
    .all<{ map: string; n: number; players: number; best: number; last: number }>();
  return { maps: (r.results ?? []).filter((x) => mapById(x.map)).map((x) => ({ ...x, name: mapById(x.map)!.name, street: mapById(x.map)!.street })) };
}
