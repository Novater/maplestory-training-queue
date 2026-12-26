// A player's page (/p/<ign>): their saved sessions with parses, and their best on each map.

import {useEffect, useState} from 'preact/hooks';
import {api} from '../lib/api';
import {fmtFull, fmtMin} from '../ui/exp';
import {NO_PARSE_WHY, ParseNumber} from '../ui/maps';
import {go} from './router';

interface MapStats {
  map: string;
  name: string;
  mins: number;
  best: number | null;
  parse: number | null;
  why: 'map' | 'short' | 'few' | null;
}
interface SessionInfo {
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
  maps?: MapStats[];
}

export function PlayerPage({ign}: {ign: string}) {
  const [data, setData] = useState<
    {ign: string; sessions: SessionInfo[]} | null | undefined
  >(undefined);
  useEffect(() => {
    api<{ign: string; sessions: SessionInfo[]}>(
      `/api/players/${encodeURIComponent(ign)}`,
    ).then(setData, () => setData(null));
  }, [ign]);
  useEffect(() => {
    document.title = `${data?.ign ?? ign} · partyquest.gg`;
  }, [data]);
  if (data === undefined)
    return (
      <div class="page page-site">
        <p class="muted">Loading…</p>
      </div>
    );
  if (data === null)
    return (
      <div class="page page-site">
        <h1 class="phone-h1">{ign}</h1>
        <p class="phone-lead">No saved sessions yet.</p>
      </div>
    );
  const sessions = data.sessions;
  const level = sessions[0].toLv;
  // Best on each map (its best 10 minutes there), like Warcraft Logs' best per boss; the average of those.
  const best = new Map<
    string,
    MapStats & {id: string; at: number; lv: number}
  >();
  for (const x of sessions)
    for (const mapStats of x.maps ?? [])
      if (
        mapStats.best !== null &&
        (!best.has(mapStats.map) ||
          best.get(mapStats.map)!.best! < mapStats.best)
      )
        best.set(mapStats.map, {...mapStats, id: x.id, at: x.at, lv: x.fromLv});
  const parsed = [...best.values()].filter(x => x.parse !== null);
  const averageParse = parsed.length
    ? Math.round(parsed.reduce((a, x) => a + x.parse!, 0) / parsed.length)
    : null;
  const total = sessions.reduce((a, x) => a + x.g, 0);
  const mins = sessions.reduce((a, x) => a + x.act, 0) / 60_000;
  return (
    <div class="page page-site player">
      <div class="player-page-head">
        <div class="player-page-crumb">partyquest.gg › Players</div>
        <div class="player-page-row">
          <div class="player-page-titles">
            <h1 class="player-page-h1">{data.ign}</h1>
            <div class="player-page-meta">{`Lv ${level} · ${sessions.length} saved session${sessions.length === 1 ? '' : 's'}`}</div>
          </div>
          {averageParse !== null && (
            <div class="player-page-parse">
              <ParseNumber p={averageParse} />
              <span>
                average of the best parse
                <br />
                {`on each map (${parsed.length} map${parsed.length === 1 ? '' : 's'})`}
              </span>
            </div>
          )}
        </div>
      </div>
      <div class="player-page-tiles map-page-tiles">
        <div class="player-page-key">
          <i class="player-page-key-label">EXP gained</i>
          <b class="player-page-key-value">{`+${fmtFull(total)}`}</b>
          <s class="player-page-key-note">in saved sessions</s>
        </div>
        <div class="player-page-key">
          <i class="player-page-key-label">Time</i>
          <b class="player-page-key-value">{fmtMin(Math.round(mins))}</b>
          <s class="player-page-key-note">training, pauses left out</s>
        </div>
        <div class="player-page-key">
          <i class="player-page-key-label">Average</i>
          <b class="player-page-key-value">
            {mins >= 1 ? fmtFull((total / mins) * 60) : '—'}
          </b>
          <s class="player-page-key-note">EXP/hr overall</s>
        </div>
        <div class="player-page-key">
          <i class="player-page-key-label">Maps</i>
          <b class="player-page-key-value">{best.size}</b>
          <s class="player-page-key-note">with a parse</s>
        </div>
      </div>
      {best.size > 0 && (
        <div class="player-page-box">
          <h2 class="player-page-h2">Best on each map</h2>
          <table class="leaderboard leaderboard-plain">
            <thead>
              <tr>
                <th>Parse</th>
                <th>Map</th>
                <th class="count">Best 10 min</th>
                <th class="count hide">Level</th>
                <th class="count hide">Date</th>
              </tr>
            </thead>
            <tbody>
              {[...best.values()]
                .sort((a, b) => (b.parse ?? -1) - (a.parse ?? -1))
                .map(x => (
                  <tr key={x.id} onClick={() => go(`/s/${x.id}`)}>
                    <td>
                      {x.parse !== null ? (
                        <ParseNumber p={x.parse} />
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
                    <td class="count">{fmtFull(x.best!)}</td>
                    <td class="count hide">{x.lv}</td>
                    <td class="count hide">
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
      <div class="player-page-box">
        <h2 class="player-page-h2">Sessions</h2>
        <table class="leaderboard leaderboard-plain">
          <thead>
            <tr>
              <th>Parse</th>
              <th>When</th>
              <th>Where</th>
              <th class="count">EXP/hr</th>
              <th class="count hide">EXP</th>
              <th class="count hide">Time</th>
              <th class="count hide">Level</th>
            </tr>
          </thead>
          <tbody>
            {sessions.map(x => (
              <tr key={x.id} onClick={() => go(`/s/${x.id}`)}>
                <td>
                  {x.parse !== null ? (
                    <ParseNumber p={x.parse} />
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
                    ? x.maps.map((mapStats, i) => (
                        <span key={mapStats.map}>
                          {i ? ', ' : ''}
                          {mapStats.name}
                          {x.maps!.length > 1 && mapStats.parse !== null && (
                            <>
                              {' '}
                              <ParseNumber p={mapStats.parse} />
                            </>
                          )}
                        </span>
                      ))
                    : (x.mapName ?? (x.place || 'On your own'))}
                  {x.parse === null && x.why && (
                    <span class="player-no-parse-reason">{` · no parse: ${NO_PARSE_WHY[x.why]}`}</span>
                  )}
                </td>
                <td class="count">{x.avg ? fmtFull(x.avg) : '—'}</td>
                <td class="count hide">{`+${fmtFull(x.g)}`}</td>
                <td class="count hide">
                  {fmtMin(Math.max(1, Math.round(x.act / 60_000)))}
                </td>
                <td class="count hide">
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
