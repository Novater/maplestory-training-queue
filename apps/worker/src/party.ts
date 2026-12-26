// Party logs on the server: built from saved sessions whenever one is saved (see
// packages/protocol/src/party.ts for the rules), kept with a link id, and served for the party
// log page (partyquest.gg/party/<id>).

import {
  type ExpRecord,
  type PartySession,
  levelBucket,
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
const toSession = (row: Row): PartySession | null => {
  if (!row.rec || !row.ign) return null;
  try {
    return {
      slug: row.slug,
      ign: row.ign,
      start: row.start,
      rec: JSON.parse(row.rec) as ExpRecord,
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
  const sessions = [me, ...(others.results ?? [])]
    .map(toSession)
    .filter((x): x is PartySession => !!x);
  const minuteMs = expMinute();
  for (const log of partyLogs(sessions).filter(l => l.slugs.includes(slug))) {
    // The same log as one already saved (it shares a session and overlaps in time): keep its id.
    const previous = await env.DB.prepare(
      `SELECT p.id FROM party_logs p JOIN party_log_sessions s ON s.log_id = p.id WHERE s.slug IN (${log.slugs.map(() => '?').join(',')}) AND p.ended_at >= ? AND p.started_at <= ? LIMIT 1`,
    )
      .bind(...log.slugs, log.from * minuteMs, (log.to + 1) * minuteMs)
      .first<{id: string}>();
    const id = previous?.id ?? randomId(10);
    const groups = partyGroups(sessions, log);
    // Players with no bars of their own (Display HP off): their runs on the maps they grouped on
    // were in a party, so they compare with parties that size, not solo players.
    const size = sizeBucket(log.slugs.length + log.others.length);
    const blind = sessions.filter(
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
        log.from * minuteMs,
        (log.to + 1) * minuteMs,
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
      ...groups.map(group =>
        env.DB.prepare(
          'INSERT INTO party_groups (log_id, map_id, size, mins, best, ended_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).bind(
          id,
          group.map,
          group.who.length,
          group.mins,
          group.best,
          (log.to + 1) * minuteMs,
        ),
      ),
    ]);
  }
}

/** The party logs a session is part of (for its report). */
export async function partyLinks(env: Env, slug: string) {
  const result = await env.DB.prepare(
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
  return (result.results ?? []).map(x => ({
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
  const sessions = slugs
    .map(s => byslug.get(s))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map(r => ({
      ...toSession(r)!,
      fromLv: r.fromLv,
      toLv: r.toLv,
      deaths: r.deaths,
    }))
    .filter(s => s.rec);
  const minuteMs = expMinute();
  const span = {
    slugs,
    from: Math.floor(log.from / minuteMs),
    to: Math.floor(log.to / minuteMs) - 1,
  };
  // Groups, each with its parse against groups of the same size on that map (other logs).
  const groups = await Promise.all(
    partyGroups(sessions, span).map(async group => {
      let parse: number | null = null,
        count = 0;
      if (group.best !== null) {
        const b = sizeBucket(group.who.length);
        const pool = await env.DB.prepare(
          `SELECT best FROM party_groups WHERE map_id = ? AND best IS NOT NULL AND log_id != ? AND size ${b === 4 ? '>= 4' : 'BETWEEN 2 AND 3'} LIMIT 5000`,
        )
          .bind(group.map, id)
          .all<{best: number}>();
        const bests = (pool.results ?? []).map(x => x.best);
        count = bests.length;
        parse = parseOf(group.best, bests);
      }
      return {
        ...group,
        name: mapById(group.map)?.name ?? group.map,
        parse,
        n: count,
      };
    }),
  );
  // Players: each one's numbers within the log's time, and their best parse that night (from their report).
  const players = await Promise.all(
    sessions.map(async session => {
      const firstIndex = Math.max(
          0,
          span.from - Math.floor(session.start / minuteMs),
        ),
        lastIndex = Math.min(
          session.rec.mn.length,
          span.to + 1 - Math.floor(session.start / minuteMs),
        );
      const minutes = session.rec.mn.slice(firstIndex, lastIndex);
      const gained = minutes.reduce<number>((a, v) => a + (v ?? 0), 0);
      const runs = mapRuns(session.rec, session.fromLv).filter(
        r => r.best !== null && mapById(r.map),
      );
      let best: {
        p: number | null;
        map: string;
        size: number;
        best: number;
      } | null = null;
      for (const run of runs) {
        const bests = await env.DB.prepare(
          'SELECT best FROM exp_runs WHERE map_id = ? AND best IS NOT NULL AND COALESCE(psize, 1) = ? AND slug != ? LIMIT 5000',
        )
          .bind(run.map, run.psize, session.slug)
          .all<{best: number}>();
        const p = parseOf(
          run.best!,
          (bests.results ?? []).map(x => x.best),
        );
        if (!best || (p ?? -1) > (best.p ?? -1))
          best = {p, map: run.map, size: run.psize, best: run.best!};
      }
      return {
        slug: session.slug,
        ign: session.ign,
        start: session.start,
        lv: session.fromLv,
        toLv: session.toLv,
        deaths: session.deaths,
        g: Math.round(gained),
        mins: minutes.filter(v => v !== null && v !== undefined).length,
        best: best
          ? {
              ...best,
              name: mapById(best.map)?.name ?? best.map,
              lvB: levelBucket(session.fromLv),
            }
          : null,
      };
    }),
  );
  return {
    id: log.id,
    from: log.from,
    to: log.to,
    minute: minuteMs,
    lead: log.lead,
    others: JSON.parse(log.others) as string[],
    sessions: sessions.map(s => ({
      slug: s.slug,
      ign: s.ign,
      start: s.start,
      rec: s.rec,
    })),
    groups,
    players,
  };
}
