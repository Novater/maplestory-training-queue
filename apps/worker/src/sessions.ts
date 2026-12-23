// Finished EXP sessions: saved with a short link id for their report (party.quest/s/<id>), from a
// room or from your own inbox. Kept a year, so shared links keep working.

import type { ExpRecord, ExpSummary } from '@tq/protocol';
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
  wait((async () => {
    const ign = o.ign ?? (await env.DB.prepare('SELECT ign FROM users WHERE id = ?').bind(o.uid).first<{ ign: string | null }>())?.ign ?? null;
    await env.DB.batch([
      env.DB.prepare('INSERT INTO exp_sessions (user_id, started_at, ended_at, act_ms, g, gained_pct, lv_from, lv_to, deaths, place, slug, ign, avg, best, rec) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(o.uid, s.since ?? now - s.ms, now, s.act ?? s.ms, s.g ?? 0, s.gainedPct, s.fromLv, s.toLv, s.deaths ?? 0, o.place, id, ign, s.avg, s.best, JSON.stringify(o.rec)),
      env.DB.prepare('DELETE FROM exp_sessions WHERE user_id = ? AND ended_at < ?').bind(o.uid, now - SESSION_KEEP_MS),
    ]);
  })().catch(logErr('session save')));
  return id;
}

/** A session's report, for anyone with the link. */
export async function sessionReport(env: Env, slug: string) {
  const r = await env.DB.prepare('SELECT ign, started_at AS startedAt, ended_at AS endedAt, act_ms AS act, g, gained_pct AS gainedPct, lv_from AS fromLv, lv_to AS toLv, deaths, place, avg, best, rec FROM exp_sessions WHERE slug = ?')
    .bind(slug).first<Record<string, unknown> & { rec: string | null }>();
  if (!r) return null;
  return { ...r, rec: r.rec ? (JSON.parse(r.rec) as ExpRecord) : { mn: [], sm: [], pl: [] } };
}
