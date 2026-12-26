// Party logs on the server: built from saved sessions whenever one is saved (see
// packages/protocol/src/party.ts for the rules), kept with a link id, and served for the party
// log page (partyquest.gg/party/<id>).

import {
  type ExpRecord,
  type PartySession,
  lvBucket,
  mapById,
  mapRuns,
  parseOf,
  partyGroups,
  partyLogs,
  sizeBucket,
  expMinute,
} from '@tq/protocol';
import type {Env} from './env';
import {randomId} from './env';

interface Row {
  slug: string;
  ign: string | null;
  start: number;
  end: number;
  rec: string | null;
}
const toSession = (r: Row): PartySession | null => {
  if (!r.rec || !r.ign) return null;
  try {
    return {
      slug: r.slug,
      ign: r.ign,
      start: r.start,
      rec: JSON.parse(r.rec) as ExpRecord,
    };
  } catch {
    return null;
  }
};

/**
 * A session was saved: (re)build the party logs it's part of, with the other sessions that overlap
 * it in time and saw a party. Logs keep their link id when they grow (someone saved later).
 */
export async function updatePartyLogs(env: Env, slug: string) {
  const me = await env.DB.prepare(
    'SELECT slug, ign, started_at AS start, ended_at AS "end", rec FROM exp_sessions WHERE slug = ?',
  )
    .bind(slug)
    .first<Row>();
  // A session with no party bars of its own (Display HP off) still joins when the others' bars show it.
  if (!me?.rec) return;
  const others = await env.DB.prepare(
    'SELECT slug, ign, started_at AS start, ended_at AS "end", rec FROM exp_sessions WHERE ended_at > ? AND started_at < ? AND slug != ? AND rec LIKE \'%"py"%\' LIMIT 60',
  )
    .bind(me.start, me.end, slug)
    .all<Row>();
  const ss = [me, ...(others.results ?? [])]
    .map(toSession)
    .filter((x): x is PartySession => !!x);
  const M = expMinute();
  for (const log of partyLogs(ss).filter(l => l.slugs.includes(slug))) {
    // The same log as one already saved (it shares a session and overlaps in time): keep its id.
    const prev = await env.DB.prepare(
      `SELECT p.id FROM party_logs p JOIN party_log_sessions s ON s.log_id = p.id WHERE s.slug IN (${log.slugs.map(() => '?').join(',')}) AND p.ended_at >= ? AND p.started_at <= ? LIMIT 1`,
    )
      .bind(...log.slugs, log.from * M, (log.to + 1) * M)
      .first<{id: string}>();
    const id = prev?.id ?? randomId(10);
    const groups = partyGroups(ss, log);
    // Players with no bars of their own (Display HP off): their runs on the maps they grouped on
    // were in a party, so they compare with parties that size, not solo players.
    const size = sizeBucket(log.slugs.length + log.others.length);
    const blind = ss.filter(
      x => log.slugs.includes(x.slug) && !x.rec.py?.some(([, v]) => v),
    );
    const fixRuns = blind.flatMap(x =>
      [
        ...new Set(groups.filter(g => g.who.includes(x.slug)).map(g => g.map)),
      ].map(m =>
        env.DB.prepare(
          'UPDATE exp_runs SET psize = ? WHERE slug = ? AND map_id = ? AND COALESCE(psize, 1) = 1',
        ).bind(size, x.slug, m),
      ),
    );
    await env.DB.batch([
      ...fixRuns,
      env.DB.prepare(
        'INSERT OR REPLACE INTO party_logs (id, started_at, ended_at, lead, slugs, others, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).bind(
        id,
        log.from * M,
        (log.to + 1) * M,
        log.lead,
        JSON.stringify(log.slugs),
        JSON.stringify(log.others),
        Date.now(),
      ),
      env.DB.prepare('DELETE FROM party_log_sessions WHERE log_id = ?').bind(
        id,
      ),
      ...log.slugs.map(s =>
        env.DB.prepare(
          'INSERT INTO party_log_sessions (log_id, slug) VALUES (?, ?)',
        ).bind(id, s),
      ),
      env.DB.prepare('DELETE FROM party_groups WHERE log_id = ?').bind(id),
      ...groups.map(g =>
        env.DB.prepare(
          'INSERT INTO party_groups (log_id, map_id, size, mins, best, ended_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).bind(id, g.map, g.who.length, g.mins, g.best, (log.to + 1) * M),
      ),
    ]);
  }
}

/** The party logs a session is part of (for its report). */
export async function partyLinks(env: Env, slug: string) {
  const r = await env.DB.prepare(
    'SELECT p.id, p.started_at AS "from", p.ended_at AS "to", p.slugs, p.lead FROM party_logs p JOIN party_log_sessions s ON s.log_id = p.id WHERE s.slug = ? ORDER BY p.started_at',
  )
    .bind(slug)
    .all<{
      id: string;
      from: number;
      to: number;
      slugs: string;
      lead: string | null;
    }>();
  return (r.results ?? []).map(x => ({
    id: x.id,
    from: x.from,
    to: x.to,
    lead: x.lead,
    n: (JSON.parse(x.slugs) as string[]).length,
  }));
}

/** A party log's page: its players (each with their session's numbers) and groups with their parses. */
export async function partyPage(env: Env, id: string) {
  const log = await env.DB.prepare(
    'SELECT id, started_at AS "from", ended_at AS "to", lead, slugs, others FROM party_logs WHERE id = ?',
  )
    .bind(id)
    .first<{
      id: string;
      from: number;
      to: number;
      lead: string | null;
      slugs: string;
      others: string;
    }>();
  if (!log) return null;
  const slugs = JSON.parse(log.slugs) as string[];
  const rows = await env.DB.prepare(
    `SELECT slug, ign, started_at AS start, ended_at AS "end", rec, lv_from AS fromLv, lv_to AS toLv, deaths FROM exp_sessions WHERE slug IN (${slugs.map(() => '?').join(',')})`,
  )
    .bind(...slugs)
    .all<Row & {fromLv: number; toLv: number; deaths: number}>();
  const byslug = new Map((rows.results ?? []).map(r => [r.slug, r]));
  const ss = slugs
    .map(s => byslug.get(s))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map(r => ({
      ...toSession(r)!,
      fromLv: r.fromLv,
      toLv: r.toLv,
      deaths: r.deaths,
    }))
    .filter(s => s.rec);
  const M = expMinute();
  const span = {
    slugs,
    from: Math.floor(log.from / M),
    to: Math.floor(log.to / M) - 1,
  };
  // Groups, each with its parse against groups of the same size on that map (other logs).
  const groups = await Promise.all(
    partyGroups(ss, span).map(async g => {
      let parse: number | null = null,
        n = 0;
      if (g.best !== null) {
        const b = sizeBucket(g.who.length);
        const pool = await env.DB.prepare(
          `SELECT best FROM party_groups WHERE map_id = ? AND best IS NOT NULL AND log_id != ? AND size ${b === 4 ? '>= 4' : 'BETWEEN 2 AND 3'} LIMIT 5000`,
        )
          .bind(g.map, id)
          .all<{best: number}>();
        const pl = (pool.results ?? []).map(x => x.best);
        n = pl.length;
        parse = parseOf(g.best, pl);
      }
      return {...g, name: mapById(g.map)?.name ?? g.map, parse, n};
    }),
  );
  // Players: each one's numbers within the log's time, and their best parse that night (from their report).
  const players = await Promise.all(
    ss.map(async s => {
      const i0 = Math.max(0, span.from - Math.floor(s.start / M)),
        i1 = Math.min(s.rec.mn.length, span.to + 1 - Math.floor(s.start / M));
      const mn = s.rec.mn.slice(i0, i1);
      const g = mn.reduce<number>((a, v) => a + (v ?? 0), 0);
      const runs = mapRuns(s.rec, s.fromLv).filter(
        r => r.best !== null && mapById(r.map),
      );
      let best: {
        p: number | null;
        map: string;
        size: number;
        best: number;
      } | null = null;
      for (const r of runs) {
        const pl = await env.DB.prepare(
          'SELECT best FROM exp_runs WHERE map_id = ? AND best IS NOT NULL AND COALESCE(psize, 1) = ? AND slug != ? LIMIT 5000',
        )
          .bind(r.map, r.psize, s.slug)
          .all<{best: number}>();
        const p = parseOf(
          r.best!,
          (pl.results ?? []).map(x => x.best),
        );
        if (!best || (p ?? -1) > (best.p ?? -1))
          best = {p, map: r.map, size: r.psize, best: r.best!};
      }
      return {
        slug: s.slug,
        ign: s.ign,
        start: s.start,
        lv: s.fromLv,
        toLv: s.toLv,
        deaths: s.deaths,
        g: Math.round(g),
        mins: mn.filter(v => v !== null && v !== undefined).length,
        best: best
          ? {
              ...best,
              name: mapById(best.map)?.name ?? best.map,
              lvB: lvBucket(s.fromLv),
            }
          : null,
      };
    }),
  );
  return {
    id: log.id,
    from: log.from,
    to: log.to,
    minute: M,
    lead: log.lead,
    others: JSON.parse(log.others) as string[],
    sessions: ss.map(s => ({
      slug: s.slug,
      ign: s.ign,
      start: s.start,
      rec: s.rec,
    })),
    groups,
    players,
  };
}
