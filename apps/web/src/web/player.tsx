// A player's page (/p/<ign>): their saved sessions with parses, and their best on each map.

import {useEffect, useState} from 'preact/hooks';
import {api} from '../lib/api';
import {fmtFull, fmtMin} from '../ui/exp';
import {NO_PARSE_WHY, ParseNum} from '../ui/maps';
import {go} from './router';

interface M {
  map: string;
  name: string;
  mins: number;
  best: number | null;
  parse: number | null;
  why: 'map' | 'short' | 'few' | null;
}
interface S {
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
  mapName: string | null;
  parse: number | null;
  why: 'map' | 'short' | 'few' | null;
  maps?: M[];
}

export function PlayerPage({ign}: {ign: string}) {
  const [d, setD] = useState<{ign: string; sessions: S[]} | null | undefined>(
    undefined,
  );
  useEffect(() => {
    api<{ign: string; sessions: S[]}>(
      `/api/players/${encodeURIComponent(ign)}`,
    ).then(setD, () => setD(null));
  }, [ign]);
  useEffect(() => {
    document.title = `${d?.ign ?? ign} · partyquest.gg`;
  }, [d]);
  if (d === undefined)
    return (
      <div class="page page--site">
        <p class="muted">Loading…</p>
      </div>
    );
  if (d === null)
    return (
      <div class="page page--site">
        <h1 class="ph__h1">{ign}</h1>
        <p class="ph__lead">No saved sessions yet.</p>
      </div>
    );
  const s = d.sessions;
  const lv = s[0].toLv;
  // Best on each map (its best 10 minutes there), like Warcraft Logs' best per boss; the average of those.
  const best = new Map<string, M & {id: string; at: number; lv: number}>();
  for (const x of s)
    for (const m of x.maps ?? [])
      if (
        m.best !== null &&
        (!best.has(m.map) || best.get(m.map)!.best! < m.best)
      )
        best.set(m.map, {...m, id: x.id, at: x.at, lv: x.fromLv});
  const parsed = [...best.values()].filter(x => x.parse !== null);
  const avgParse = parsed.length
    ? Math.round(parsed.reduce((a, x) => a + x.parse!, 0) / parsed.length)
    : null;
  const total = s.reduce((a, x) => a + x.g, 0);
  const mins = s.reduce((a, x) => a + x.act, 0) / 60_000;
  return (
    <div class="page page--site pl">
      <div class="rp__head">
        <div class="rp__crumb">partyquest.gg › Players</div>
        <div class="rp__row">
          <div class="rp__titles">
            <h1 class="rp__h1">{d.ign}</h1>
            <div class="rp__meta">{`Lv ${lv} · ${s.length} saved session${s.length === 1 ? '' : 's'}`}</div>
          </div>
          {avgParse !== null && (
            <div class="rp__parse">
              <ParseNum p={avgParse} />
              <span>
                average of the best parse
                <br />
                {`on each map (${parsed.length} map${parsed.length === 1 ? '' : 's'})`}
              </span>
            </div>
          )}
        </div>
      </div>
      <div class="rp__tiles mp__tiles">
        <div class="rp__k">
          <i>EXP gained</i>
          <b>{`+${fmtFull(total)}`}</b>
          <s>in saved sessions</s>
        </div>
        <div class="rp__k">
          <i>Time</i>
          <b>{fmtMin(Math.round(mins))}</b>
          <s>training, pauses left out</s>
        </div>
        <div class="rp__k">
          <i>Average</i>
          <b>{mins >= 1 ? fmtFull((total / mins) * 60) : '—'}</b>
          <s>EXP/hr overall</s>
        </div>
        <div class="rp__k">
          <i>Maps</i>
          <b>{best.size}</b>
          <s>with a parse</s>
        </div>
      </div>
      {best.size > 0 && (
        <div class="rp__box">
          <h2 class="rp__h2">Best on each map</h2>
          <table class="lb lb--plain">
            <thead>
              <tr>
                <th>Parse</th>
                <th>Map</th>
                <th class="n">Best 10 min</th>
                <th class="n hide">Level</th>
                <th class="n hide">Date</th>
              </tr>
            </thead>
            <tbody>
              {[...best.values()]
                .sort((a, b) => (b.parse ?? -1) - (a.parse ?? -1))
                .map(x => (
                  <tr key={x.id} onClick={() => go(`/s/${x.id}`)}>
                    <td>
                      {x.parse !== null ? (
                        <ParseNum p={x.parse} />
                      ) : (
                        <span class="muted">–</span>
                      )}
                    </td>
                    <td>
                      <a
                        href={`/m/${x.map}`}
                        onClick={e => e.stopPropagation()}
                      >
                        {x.name}
                      </a>
                    </td>
                    <td class="n">{fmtFull(x.best!)}</td>
                    <td class="n hide">{x.lv}</td>
                    <td class="n hide">
                      {new Date(x.at).toLocaleDateString([], {
                        month: 'short',
                        day: 'numeric',
                      })}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
      <div class="rp__box">
        <h2 class="rp__h2">Sessions</h2>
        <table class="lb lb--plain">
          <thead>
            <tr>
              <th>Parse</th>
              <th>When</th>
              <th>Where</th>
              <th class="n">EXP/hr</th>
              <th class="n hide">EXP</th>
              <th class="n hide">Time</th>
              <th class="n hide">Level</th>
            </tr>
          </thead>
          <tbody>
            {s.map(x => (
              <tr key={x.id} onClick={() => go(`/s/${x.id}`)}>
                <td>
                  {x.parse !== null ? (
                    <ParseNum p={x.parse} />
                  ) : (
                    <span class="muted">–</span>
                  )}
                </td>
                <td>
                  <a href={`/s/${x.id}`} onClick={e => e.stopPropagation()}>
                    {new Date(x.at).toLocaleDateString([], {
                      month: 'short',
                      day: 'numeric',
                    })}
                  </a>
                </td>
                <td>
                  {x.maps?.length
                    ? x.maps.map((m, i) => (
                        <span key={m.map}>
                          {i ? ', ' : ''}
                          {m.name}
                          {x.maps!.length > 1 && m.parse !== null && (
                            <>
                              {' '}
                              <ParseNum p={m.parse} />
                            </>
                          )}
                        </span>
                      ))
                    : (x.mapName ?? (x.place || 'On your own'))}
                  {x.parse === null && x.why && (
                    <span class="pl__why">{` · no parse: ${NO_PARSE_WHY[x.why]}`}</span>
                  )}
                </td>
                <td class="n">{x.avg ? fmtFull(x.avg) : '—'}</td>
                <td class="n hide">{`+${fmtFull(x.g)}`}</td>
                <td class="n hide">
                  {fmtMin(Math.max(1, Math.round(x.act / 60_000)))}
                </td>
                <td class="n hide">
                  {x.fromLv === x.toLv ? x.toLv : `${x.fromLv}→${x.toLv}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
