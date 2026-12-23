// A player's page (/p/<ign>): their saved sessions with parses, and their best on each map.

import { useEffect, useState } from 'preact/hooks';
import { api } from '../lib/api';
import { fmtExp, fmtMin } from '../ui/exp';
import { NO_PARSE_WHY, ParseNum } from '../ui/maps';
import { go } from './router';

interface S { id: string; at: number; act: number; g: number; gainedPct: number; fromLv: number; toLv: number; avg: number | null; place: string; map: string | null; mapName: string | null; parse: number | null; why: 'map' | 'short' | 'few' | null }

export function PlayerPage({ ign }: { ign: string }) {
  const [d, setD] = useState<{ ign: string; sessions: S[] } | null | undefined>(undefined);
  useEffect(() => { api<{ ign: string; sessions: S[] }>(`/api/players/${encodeURIComponent(ign)}`).then(setD, () => setD(null)); }, [ign]);
  useEffect(() => { document.title = `${d?.ign ?? ign} · party.quest`; }, [d]);
  if (d === undefined) return <div class="page page--site"><p class="muted">Loading…</p></div>;
  if (d === null) return <div class="page page--site"><h1 class="ph__h1">{ign}</h1><p class="ph__lead">No saved sessions yet.</p></div>;
  const s = d.sessions;
  const lv = s[0].toLv;
  const parsed = s.filter((x) => x.parse !== null);
  const avgParse = parsed.length ? Math.round(parsed.reduce((a, x) => a + x.parse!, 0) / parsed.length) : null;
  const total = s.reduce((a, x) => a + x.g, 0);
  const mins = s.reduce((a, x) => a + x.act, 0) / 60_000;
  // Best session on each map.
  const best = new Map<string, S>();
  for (const x of s) if (x.map && x.avg && (!best.has(x.map) || best.get(x.map)!.avg! < x.avg)) best.set(x.map, x);
  return (
    <div class="page page--site pl">
      <div class="rp__head">
        <div class="rp__crumb">party.quest › Players</div>
        <div class="rp__row">
          <div class="rp__titles"><h1 class="rp__h1">{d.ign}</h1><div class="rp__meta">{`Lv ${lv} · ${s.length} saved session${s.length === 1 ? '' : 's'}`}</div></div>
          {avgParse !== null && <div class="rp__parse"><ParseNum p={avgParse} /><span>average parse<br />{`${parsed.length} of ${s.length} session${s.length === 1 ? '' : 's'} have one`}</span></div>}
        </div>
      </div>
      <div class="rp__tiles mp__tiles">
        <div class="rp__k"><i>EXP gained</i><b>{`+${fmtExp(total)}`}</b><s>in saved sessions</s></div>
        <div class="rp__k"><i>Time</i><b>{fmtMin(Math.round(mins))}</b><s>training, pauses left out</s></div>
        <div class="rp__k"><i>Average</i><b>{mins >= 1 ? fmtExp((total / mins) * 60) : '—'}</b><s>EXP/hr overall</s></div>
        <div class="rp__k"><i>Maps</i><b>{best.size}</b><s>with a parse</s></div>
      </div>
      {best.size > 0 && (
        <div class="rp__box">
          <h2 class="rp__h2">Best on each map</h2>
          <table class="lb lb--plain"><thead><tr><th>Parse</th><th>Map</th><th class="n">EXP/hr</th><th class="n hide">Level</th><th class="n hide">Date</th></tr></thead>
            <tbody>{[...best.values()].sort((a, b) => (b.parse ?? -1) - (a.parse ?? -1)).map((x) => (
              <tr key={x.id} onClick={() => go(`/s/${x.id}`)}><td>{x.parse !== null ? <ParseNum p={x.parse} /> : <span class="muted">–</span>}</td><td><a href={`/m/${x.map}`} onClick={(e) => e.stopPropagation()}>{x.mapName}</a></td><td class="n">{fmtExp(x.avg!)}</td><td class="n hide">{x.fromLv}</td><td class="n hide">{new Date(x.at).toLocaleDateString([], { month: 'short', day: 'numeric' })}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <div class="rp__box">
        <h2 class="rp__h2">Sessions</h2>
        <table class="lb lb--plain"><thead><tr><th>Parse</th><th>When</th><th>Where</th><th class="n">EXP/hr</th><th class="n hide">EXP</th><th class="n hide">Time</th><th class="n">Level</th></tr></thead>
          <tbody>{s.map((x) => (
            <tr key={x.id} onClick={() => go(`/s/${x.id}`)}>
              <td>{x.parse !== null ? <ParseNum p={x.parse} /> : <span class="muted">–</span>}</td>
              <td><a href={`/s/${x.id}`} onClick={(e) => e.stopPropagation()}>{new Date(x.at).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}</a></td>
              <td>{x.mapName ?? (x.place || 'On your own')}{x.parse === null && x.why && <span class="pl__why">{` · no parse: ${NO_PARSE_WHY[x.why]}`}</span>}</td>
              <td class="n">{x.avg ? fmtExp(x.avg) : '—'}</td>
              <td class="n hide">{`+${fmtExp(x.g)}`}</td>
              <td class="n hide">{fmtMin(Math.max(1, Math.round(x.act / 60_000)))}</td>
              <td class="n">{x.fromLv === x.toLv ? x.toLv : `${x.fromLv}→${x.toLv}`}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}
