// Map corrections the server learns from: see migrations/0021_map_fixes.sql.

import {mapById, readKey} from '@tq/protocol';
import type {Env} from './env';

/** Players who must make the same fix before it becomes a rule. */
const FIX_PLAYERS = 2;

/** Every learned rule (read key → map id), for overlays to download. */
export async function mapRules(env: Env): Promise<Record<string, string>> {
  const r = await env.DB.prepare('SELECT read_key, map_id FROM map_rules').all<{
    read_key: string;
    map_id: string;
  }>();
  return Object.fromEntries(
    (r.results ?? [])
      .filter(x => mapById(x.map_id))
      .map(x => [x.read_key, x.map_id]),
  );
}

/** A player corrected a read. Returns true when it just became a rule. */
export async function addMapFix(
  env: Env,
  userId: string,
  text: string,
  guess: string,
  mapId: string,
): Promise<boolean> {
  const key = readKey(text);
  if (!key || !mapById(mapId) || mapId === guess) return false;
  await env.DB.prepare(
    'INSERT OR REPLACE INTO map_fixes (read_key, read_text, guess, map_id, user_id, at) VALUES (?, ?, ?, ?, ?, ?)',
  )
    .bind(
      key,
      text.slice(0, 200),
      guess.slice(0, 80),
      mapId,
      userId,
      Date.now(),
    )
    .run();
  // An admin's rule stays; otherwise the most agreed fix wins once enough players agree.
  const rule = await env.DB.prepare(
    'SELECT how FROM map_rules WHERE read_key = ?',
  )
    .bind(key)
    .first<{how: string}>();
  if (rule?.how === 'admin') return false;
  const top = await env.DB.prepare(
    'SELECT map_id, COUNT(DISTINCT user_id) AS n FROM map_fixes WHERE read_key = ? GROUP BY map_id ORDER BY n DESC LIMIT 1',
  )
    .bind(key)
    .first<{map_id: string; n: number}>();
  if (!top || top.n < FIX_PLAYERS) return false;
  await env.DB.prepare(
    'INSERT OR REPLACE INTO map_rules (read_key, map_id, how, at) VALUES (?, ?, ?, ?)',
  )
    .bind(key, top.map_id, 'players', Date.now())
    .run();
  return true;
}

/** For the admin page: every corrected read, with how many players picked each map and the rule if any. */
export async function mapFixList(env: Env) {
  const result = await env.DB.prepare(
    `SELECT f.read_key AS key, MAX(f.read_text) AS text, MAX(f.guess) AS guess, f.map_id AS map, COUNT(DISTINCT f.user_id) AS n, MAX(f.at) AS at,
      r.map_id AS rule, r.how AS how
    FROM map_fixes f LEFT JOIN map_rules r ON r.read_key = f.read_key GROUP BY f.read_key, f.map_id ORDER BY MAX(f.at) DESC LIMIT 200`,
  ).all<{
    key: string;
    text: string;
    guess: string;
    map: string;
    n: number;
    at: number;
    rule: string | null;
    how: string | null;
  }>();
  return (result.results ?? []).map(x => ({
    ...x,
    mapName: mapById(x.map)?.name ?? x.map,
    guessName: x.guess ? (mapById(x.guess)?.name ?? x.guess) : '',
  }));
}

/** Admin: make a rule from one player's fix, or take a rule away. */
export async function setMapRule(env: Env, key: string, mapId: string | null) {
  if (mapId === null) {
    await env.DB.prepare('DELETE FROM map_rules WHERE read_key = ?')
      .bind(key)
      .run();
    return true;
  }
  if (!mapById(mapId)) return false;
  await env.DB.prepare(
    'INSERT OR REPLACE INTO map_rules (read_key, map_id, how, at) VALUES (?, ?, ?, ?)',
  )
    .bind(key, mapId, 'admin', Date.now())
    .run();
  return true;
}
