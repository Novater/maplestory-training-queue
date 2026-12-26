// A session's report: partyquest.gg/s/<id>. Anyone with the link can open it, signed in or not.
// Laid out like a Warcraft Logs report: a timeline of the maps you trained on, a table with each
// map's parse (its best 10 minutes against everyone's there), and an EXP/hr graph. Clicking a map
// shows just that map.

import {type ExpRecord, mapById, parseTier} from '@tq/protocol';
import {useEffect, useMemo, useState} from 'preact/hooks';
import {api} from '../lib/api';
import {toast} from '../lib/store';
import {copyText, reportLink} from '../lib/copy';
import {fmtFull as fmtExp} from '../ui/exp';
import {MapSelect, NO_PARSE_WHY} from '../ui/maps';

interface RunParse {
  p: number | null;
  n: number;
  lvP: number | null;
  lvN: number;
  lv: number;
}
interface MapRow {
  map: string;
  name: string;
  street: string;
  parts: Array<[number, number]>;
  mins: number;
  g: number;
  avg: number;
  best: number | null;
  bestAt: number | null;
  lv: number;
  parse: RunParse | null;
  why: 'map' | 'short' | 'few' | null;
}
export interface Report {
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
  rec: ExpRecord;
  map: string | null;
  mapName: string | null;
  mine?: boolean;
  why: 'map' | 'short' | 'few' | null;
  parse: RunParse | null;
  maps?: MapRow[];
  parties?: Array<{
    id: string;
    from: number;
    to: number;
    lead: string | null;
    n: number;
  }>;
}

/** Map colours, in order of time spent (never purple or red). */
const COLS = [
  '#4fb3bf',
  '#e0a85a',
  '#7d9cff',
  '#8fbf6a',
  '#c98a6b',
  '#d6c35a',
  '#5fc9a0',
  '#9fb0c4',
];
const durationLabel = (m: number) => {
  const h = Math.floor(m / 60),
    x = m % 60;
  return h ? `${h} h${x ? ` ${x} min` : ''}` : `${x} min`;
};
const clock = (i: number) =>
  `${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`;

/** The session's stretches in order: [from, to, map id or '' for town / no map]. */
function stretchesOf(
  record: ExpRecord,
  minuteCount: number,
): Array<[number, number, string]> {
  const mapSpans = record.mp?.length
    ? record.mp
    : [[0, ''] as [number, string]];
  return mapSpans
    .map(
      ([a, m], i) =>
        [
          a,
          Math.min(
            minuteCount,
            i + 1 < mapSpans.length ? mapSpans[i + 1][0] : minuteCount,
          ),
          m,
        ] as [number, number, string],
    )
    .filter(([a, b]) => b > a);
}

export function ReportPage({id}: {id: string}) {
  const [report, setReport] = useState<Report | null | undefined>(undefined);
  const load = () =>
    api<Report>(`/api/s/${id}`).then(setReport, () => setReport(null));
  useEffect(() => {
    void load();
  }, [id]);
  useEffect(() => {
    if (report)
      document.title = `${report.ign ?? 'A'}’s session · partyquest.gg`;
  }, [report]);
  if (report === undefined)
    return (
      <div class="page page-site">
        <p class="muted">Loading the report…</p>
      </div>
    );
  if (report === null)
    return (
      <div class="page page-site report">
        <h1 class="phone-h1">Report not found</h1>
        <p class="phone-lead">
          This link doesn’t match a saved session. It may have been mistyped, or
          it’s more than a year old.
        </p>
      </div>
    );
  return <ReportBody r={report} id={id} reload={load} />;
}

function ReportBody({
  r,
  id,
  reload,
}: {
  r: Report;
  id: string;
  reload: () => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  // The last minute is cut short when the session ends: left off.
  const minuteCount = Math.max(
    1,
    r.rec.mn.length > 1 ? r.rec.mn.length - 1 : r.rec.mn.length,
  );
  const minuteRates = r.rec.mn.slice(0, minuteCount);
  const maps = r.maps ?? [];
  const col = useMemo(
    () => new Map(maps.map((m, i) => [m.map, COLS[i % COLS.length]])),
    [r],
  );
  const stretches = useMemo(() => stretchesOf(r.rec, minuteCount), [r]);
  const offMin = stretches
    .filter(([, , m]) => !m)
    .reduce((s, [a, b]) => s + b - a, 0);
  const offVisits = stretches.filter(([, , m]) => !m).length;
  const selectedMap = selected
    ? (maps.find(m => m.map === selected) ?? null)
    : null;
  const toggle = (m: string) => setSelected(selected === m ? null : m);

  const date = new Date(r.startedAt).toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
  });
  const time = new Date(r.startedAt).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
  const level =
    r.fromLv === r.toLv ? `Lv ${r.toLv}` : `Lv ${r.fromLv} → ${r.toLv}`;
  const mins = Math.max(1, Math.round(r.act / 60_000));
  const copy = async () =>
    toast(
      (await copyText(reportLink(id)))
        ? 'Link copied: paste it anywhere'
        : `Couldn’t copy. The link is ${reportLink(id)}`,
    );
  const pickMap = (m: string) => {
    if (m)
      void api(`/api/s/${id}/map`, {method: 'POST', json: {map: m}}).then(
        () => {
          toast('Map added');
          reload();
        },
        () => toast('Couldn’t set the map'),
      );
  };

  // Tiles: the whole session, or just the picked map.
  const trainMin = maps.reduce((s, m) => s + m.mins, 0);
  const trainG = maps.reduce((s, m) => s + m.g, 0);
  const bestAll = maps.reduce<MapRow | null>(
    (b, m) => (m.best !== null && (!b || m.best > b.best!) ? m : b),
    null,
  );
  const tiles = selectedMap
    ? [
        ['EXP gained', `+${fmtExp(selectedMap.g)}`, 'on this map'],
        ['Average', fmtExp(selectedMap.avg), 'EXP/hr on this map'],
        [
          'Best 10 minutes',
          selectedMap.best !== null ? fmtExp(selectedMap.best) : '—',
          selectedMap.bestAt !== null
            ? `EXP/hr, from ${durationLabel(selectedMap.bestAt)}`
            : 'never 10 minutes in a row',
        ],
        [
          'Time',
          durationLabel(selectedMap.mins),
          selectedMap.parts.length > 1
            ? `on this map, ${selectedMap.parts.length} visits`
            : 'on this map',
        ],
      ]
    : [
        [
          'EXP gained',
          `+${fmtExp(r.g)}`,
          `+${r.gainedPct.toFixed(1)}% of a level${r.toLv > r.fromLv ? ` · ${level}` : ''}`,
        ],
        [
          'Average',
          trainMin
            ? fmtExp((trainG / trainMin) * 60)
            : r.avg
              ? fmtExp(r.avg)
              : '—',
          offMin && trainMin ? 'EXP/hr on training maps' : 'EXP/hr',
        ],
        [
          'Best 10 minutes',
          bestAll ? fmtExp(bestAll.best!) : '—',
          bestAll
            ? `EXP/hr, at ${bestAll.name}`
            : 'never 10 minutes in a row on one map',
        ],
        [
          'Time',
          durationLabel(mins),
          offMin
            ? `${durationLabel(Math.max(0, mins - offMin))} training · ${durationLabel(offMin)} elsewhere`
            : r.deaths
              ? `${r.deaths} death${r.deaths === 1 ? '' : 's'}`
              : 'No deaths',
        ],
      ];

  return (
    <div class="page page-site report">
      <div class="report-crumb">
        <a href="/">partyquest.gg</a> ›{' '}
        {r.ign ? (
          <a href={`/p/${encodeURIComponent(r.ign)}`}>{r.ign}</a>
        ) : (
          'Player'
        )}{' '}
        › Sessions
      </div>
      <div class="report-head">
        <div>
          <h1 class="report-h1">
            {r.ign ? `${r.ign}’s session` : 'Session report'}
          </h1>
          <div class="report-meta">{`${date}, ${time} · ${durationLabel(mins)} · ${level}${maps.length ? ` · ${maps.length} map${maps.length === 1 ? '' : 's'}` : ''}`}</div>
        </div>
        <div class="report-actions">
          {(r.parties ?? []).map(p => (
            <a
              key={p.id}
              class="report-button report-button-ghost"
              href={`/party/${p.id}`}
              title={`Trained in a party of ${p.n} on partyquest.gg`}
            >{`${p.lead ? `${p.lead}’s party` : 'Party log'} ↗`}</a>
          ))}
          <button class="report-button" type="button" onClick={copy}>
            Copy link
          </button>
        </div>
      </div>

      {!maps.length && (
        <div class="report-note">
          {r.mine ? (
            <>
              No map was found for this session, so it has no parse. Where were
              you training?
              <MapSelect
                class="report-pick"
                label="Pick this session’s map"
                none="Pick the map…"
                value=""
                onChange={pickMap}
              />
            </>
          ) : (
            'No map was found for this session, so it has no parse.'
          )}
        </div>
      )}

      {maps.length > 0 && (
        <div class="report-title-line">
          <span class="report-h2">Where you trained</span>
          <div class="report-strip">
            {stretches.map(([start, end, mapName]) => {
              const widthFraction = (end - start) / minuteCount;
              const name = mapName ? (mapById(mapName)?.name ?? mapName) : '';
              return (
                <div
                  key={start}
                  class={`report-block${mapName ? '' : ' report-block-off'}${selected && mapName !== selected ? ' report-block-dim' : ''}`}
                  style={{
                    flex: `${end - start} 0 0`,
                    ...(mapName ? {background: col.get(mapName)} : {}),
                  }}
                  title={`${name || 'Town or no map'} · ${clock(start)}–${clock(end)}`}
                  onClick={mapName ? () => toggle(mapName) : undefined}
                >
                  {widthFraction > 0.12 ? name : ''}
                </div>
              );
            })}
          </div>
          <div class="report-ticks">
            {ticks(minuteCount).map(t => (
              <span
                class="report-tick"
                key={t}
                style={{left: `${(t / minuteCount) * 100}%`}}
              >
                {t ? durationLabel(t) : time}
              </span>
            ))}
          </div>
        </div>
      )}

      <div class="report-scope">
        {selectedMap ? (
          <>
            Showing <b class="report-scope-name">{selectedMap.name}</b>
            {` · ${durationLabel(selectedMap.mins)}`}
            <button
              class="report-chip"
              type="button"
              onClick={() => setSelected(null)}
            >
              ✕ Whole session
            </button>
          </>
        ) : (
          <>
            Showing <b class="report-scope-name">the whole session</b>
            {maps.length > 1 ? ' · pick a map to see just that one' : ''}
          </>
        )}
      </div>
      <div class="report-tiles">
        {tiles.map(([i, b, s]) => (
          <div class="report-key" key={i}>
            <i class="report-key-label">{i}</i>
            <b class="report-key-value">{b}</b>
            <s class="report-key-note">{s}</s>
          </div>
        ))}
      </div>

      {maps.length > 0 && (
        <div class="report-table">
          <div class="report-row-header">
            <span>Parse</span>
            <span>Map</span>
            <span>Time on map</span>
            <span class="count">Best 10 min</span>
            <span class="count report-hide">Average</span>
          </div>
          {maps.map(mapRow => {
            const color = col.get(mapRow.map)!;
            const percentile = mapRow.parse?.p ?? null;
            return (
              <div
                key={mapRow.map}
                class={`report-row${selected === mapRow.map ? ' is-selected' : ''}`}
                onClick={() => toggle(mapRow.map)}
              >
                {percentile !== null ? (
                  <a
                    class={`report-parse parse-${parseTier(percentile)}`}
                    href={`/m/${mapRow.map}`}
                    onClick={e => e.stopPropagation()}
                    title={`Better than ${percentile}% of ${mapRow.parse!.n} on this map${mapRow.parse!.lvP !== null ? ` · Lv ${mapRow.parse!.lv}–${mapRow.parse!.lv + 4}: ${mapRow.parse!.lvP}` : ''}`}
                  >
                    {percentile}
                  </a>
                ) : (
                  <span
                    class="report-parse-number"
                    title={
                      mapRow.why ? `No parse: ${NO_PARSE_WHY[mapRow.why]}` : ''
                    }
                  >
                    –
                  </span>
                )}
                <span class="report-name">
                  <a
                    href={`/m/${mapRow.map}`}
                    style={{color: color}}
                    onClick={e => e.stopPropagation()}
                  >
                    {mapRow.name}
                  </a>
                  <small class="report-name-detail">
                    {mapRow.parts.length > 1
                      ? `${mapRow.street} · ${mapRow.parts.length} visits`
                      : mapRow.street}
                  </small>
                </span>
                <span class="report-amount">
                  <span class="report-bar">
                    {mapRow.parts.map(([a, b]) => (
                      <u
                        class="report-bar-segment"
                        key={a}
                        style={{
                          left: `${(a / minuteCount) * 100}%`,
                          width: `${((Math.min(b, minuteCount) - a) / minuteCount) * 100}%`,
                          background: color,
                        }}
                      />
                    ))}
                  </span>
                  <span class="report-value">
                    {durationLabel(mapRow.mins)}
                    <s class="report-value-share">{`${Math.round((mapRow.mins / minuteCount) * 100)}%`}</s>
                  </span>
                </span>
                <span class="count">
                  {mapRow.best !== null ? (
                    fmtExp(mapRow.best)
                  ) : (
                    <span class="report-dim">–</span>
                  )}
                </span>
                <span class="count report-hide">{fmtExp(mapRow.avg)}</span>
              </div>
            );
          })}
          {offMin > 0 && (
            <div class="report-row report-row-off">
              <span class="report-parse-number">–</span>
              <span class="report-name">
                Town or no map
                <small class="report-name-detail">
                  {offVisits > 1 ? `${offVisits} times` : ' '}
                </small>
              </span>
              <span class="report-amount">
                <span class="report-bar">
                  {stretches
                    .filter(([, , m]) => !m)
                    .map(([a, b]) => (
                      <u
                        key={a}
                        class="report-bar-segment report-bar-segment-no-map"
                        style={{
                          left: `${(a / minuteCount) * 100}%`,
                          width: `${((b - a) / minuteCount) * 100}%`,
                        }}
                      />
                    ))}
                </span>
                <span class="report-value">
                  {durationLabel(offMin)}
                  <s class="report-value-share">{`${Math.round((offMin / minuteCount) * 100)}%`}</s>
                </span>
              </span>
              <span class="count report-dim">–</span>
              <span class="count report-hide report-dim">–</span>
            </div>
          )}
        </div>
      )}

      <div class="report-graph">
        <div class="report-legend">
          <span>
            <i class="report-line" />
            EXP/hr
          </span>
          <span>
            <i class="report-line report-line-average" />
            Average
          </span>
          {maps.some(m => m.bestAt !== null) && (
            <span>
              <i class="report-line report-line-best" />
              Best 10 minutes
            </span>
          )}
          {r.rec.sm.some(([, k]) => k === 'l') && (
            <span class="report-mark-label">
              <b class="report-mark-label-icon report-mark-label-icon-level-up">
                ▲
              </b>{' '}
              level up
            </span>
          )}
          {r.deaths > 0 && (
            <span class="report-mark-label">
              <b class="report-mark-label-icon report-mark-label-icon-death">
                ✕
              </b>{' '}
              died
            </span>
          )}
        </div>
        <Graph
          mn={minuteRates}
          n={minuteCount}
          st={stretches}
          maps={maps}
          col={col}
          sel={selected}
          marks={r.rec.sm}
          avg={
            selectedMap
              ? selectedMap.avg
              : trainMin
                ? (trainG / trainMin) * 60
                : r.avg
          }
        />
      </div>

      <p class="report-foot">
        Tracked with the partyquest.gg overlay, which reads your map off the
        game’s minimap. Each map’s parse compares your best 10 minutes in a row
        there with everyone’s best 10 minutes on that map (100 is the fastest).
        Visits to the same map are added together; town time and maps under 10
        minutes in a row get no parse.
      </p>
    </div>
  );
}

function ticks(n: number) {
  const step = n <= 40 ? 10 : n <= 90 ? 15 : n <= 200 ? 30 : 60;
  const out: number[] = [0];
  for (let t = step; t < n - step * 0.4; t += step) out.push(t);
  return n > 0 ? [...out, n] : out;
}

const GRAPH_WIDTH = 1000,
  GRAPH_HEIGHT = 260,
  PAD_LEFT = 64,
  PAD_TOP = 14,
  PAD_BOTTOM = 26,
  PLOT_WIDTH = GRAPH_WIDTH - PAD_LEFT - 8,
  PLOT_HEIGHT = GRAPH_HEIGHT - PAD_TOP - PAD_BOTTOM;
function Graph({
  mn,
  n,
  st,
  maps,
  col,
  sel,
  marks,
  avg,
}: {
  mn: Array<number | null>;
  n: number;
  st: Array<[number, number, string]>;
  maps: MapRow[];
  col: Map<string, string>;
  sel: string | null;
  marks: Array<[number, 'd' | 'l']>;
  avg: number | null;
}) {
  const [tip, setTip] = useState<number | null>(null);
  const mapAt = (i: number) => st.find(([a, b]) => i >= a && i < b)?.[2] ?? '';
  // EXP/hr each minute, smoothed over 3 minutes (like Warcraft Logs' graph); town and gaps break the line.
  const rate = useMemo(
    () =>
      mn.map((minuteRate, i) => {
        if (minuteRate === null || !mapAt(i)) return null;
        let t = 0,
          k = 0;
        for (let j = i - 1; j <= i + 1; j++) {
          const x = mn[j];
          if (x === null || x === undefined || mapAt(j) !== mapAt(i)) continue;
          t += x * 60;
          k++;
        }
        return t / k;
      }),
    [mn, st],
  );
  const values = rate.filter((v): v is number => v !== null);
  if (!values.length)
    return <p class="muted small">Not enough minutes for a graph.</p>;
  const raw = Math.max(...values, avg ?? 0) * 1.12;
  const magnitude = 10 ** Math.floor(Math.log10(raw / 4));
  const step =
    [1, 2, 2.5, 5, 10].map(k => k * magnitude).find(s => raw / s <= 5) ??
    magnitude * 10;
  const ymax = Math.ceil(raw / step) * step;
  const xOf = (i: number) => PAD_LEFT + ((i + 0.5) / n) * PLOT_WIDTH,
    yOf = (v: number) => PAD_TOP + PLOT_HEIGHT - (v / ymax) * PLOT_HEIGHT;
  const clampY = (y: number) =>
    Math.max(PAD_TOP, Math.min(PAD_TOP + PLOT_HEIGHT, y));
  const path = (from: number, to: number) => {
    let pathData = '';
    let run: number[] = [];
    const out = () => {
      if (run.length === 1) {
        const x = xOf(run[0]),
          y = yOf(rate[run[0]]!);
        pathData += `M${(x - 4).toFixed(1)},${y.toFixed(1)} L${(x + 4).toFixed(1)},${y.toFixed(1)}`;
      }
      if (run.length >= 2) {
        const P = run.map(i => [xOf(i), yOf(rate[i]!)]);
        pathData += `M${P[0][0].toFixed(1)},${P[0][1].toFixed(1)}`;
        for (let k = 0; k < P.length - 1; k++) {
          const p0 = P[k - 1] ?? P[k],
            p1 = P[k],
            p2 = P[k + 1],
            p3 = P[k + 2] ?? p2;
          pathData += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)},${clampY(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)},${clampY(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
        }
      }
      run = [];
    };
    for (let i = from; i < to; i++) {
      if (rate[i] === null) out();
      else run.push(i);
    }
    out();
    return pathData;
  };
  const gridY: number[] = [];
  for (let value = 0; value <= ymax + 1; value += step) gridY.push(value);
  const tickIndexes = ticks(n);
  const shortNumber = (v: number) =>
    v >= 1e6
      ? `${(v / 1e6).toLocaleString()}M`
      : `${(v / 1e3).toLocaleString()}k`;
  return (
    <div class="report-graph-wrap" onMouseLeave={() => setTip(null)}>
      <svg
        viewBox={`0 0 ${GRAPH_WIDTH} ${GRAPH_HEIGHT}`}
        role="img"
        aria-label="EXP per hour through the session"
        onMouseMove={e => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const i = Math.floor(
            ((((e.clientX - r.left) / r.width) * GRAPH_WIDTH - PAD_LEFT) /
              PLOT_WIDTH) *
              n,
          );
          setTip(i >= 0 && i < n ? i : null);
        }}
      >
        <defs>
          <pattern
            id="rqhz"
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="3" height="6" fill="#262626" />
          </pattern>
        </defs>
        {st.map(([start, end, mapName]) => {
          const x = PAD_LEFT + (start / n) * PLOT_WIDTH,
            width = ((end - start) / n) * PLOT_WIDTH,
            isSelected = !sel || mapName === sel;
          if (!mapName)
            return (
              <rect
                key={start}
                x={x}
                y={PAD_TOP}
                width={width}
                height={PLOT_HEIGHT}
                fill="url(#rqhz)"
              />
            );
          const color = col.get(mapName) ?? '#9fb0c4';
          return (
            <g key={start}>
              <rect
                x={x}
                y={PAD_TOP}
                width={width}
                height={PLOT_HEIGHT}
                fill={color}
                opacity={isSelected ? 0.07 : 0.02}
              />
              <rect
                x={x}
                y={PAD_TOP}
                width={width}
                height={3}
                fill={color}
                opacity={isSelected ? 0.9 : 0.25}
              />
              {width > 90 && (
                <text
                  x={x + 5}
                  y={PAD_TOP + 16}
                  class="report-game-map"
                  style={{fill: color, opacity: isSelected ? 1 : 0.35}}
                >
                  {mapById(mapName)?.name ?? ''}
                </text>
              )}
            </g>
          );
        })}
        {maps.map(
          mapRow =>
            mapRow.bestAt !== null && (
              <rect
                key={`b${mapRow.map}`}
                x={PAD_LEFT + (mapRow.bestAt / n) * PLOT_WIDTH}
                y={PAD_TOP + 3}
                width={(10 / n) * PLOT_WIDTH}
                height={PLOT_HEIGHT - 3}
                fill="#1e2a6b"
                opacity={!sel || sel === mapRow.map ? 0.85 : 0.25}
              />
            ),
        )}
        {gridY.map(value => (
          <g key={value}>
            <line
              x1={PAD_LEFT}
              x2={GRAPH_WIDTH - 8}
              y1={yOf(value)}
              y2={yOf(value)}
              stroke="#2e2e2e"
            />
            <text x={PAD_LEFT - 6} y={yOf(value) + 4} text-anchor="end">
              {shortNumber(value)}
            </text>
          </g>
        ))}
        <text
          transform={`translate(14 ${PAD_TOP + PLOT_HEIGHT / 2}) rotate(-90)`}
          text-anchor="middle"
          class="report-graph-y-axis"
        >
          EXP per hour
        </text>
        {tickIndexes.map(t => (
          <text
            key={t}
            x={Math.min(PAD_LEFT + (t / n) * PLOT_WIDTH, GRAPH_WIDTH - 22)}
            y={GRAPH_HEIGHT - 6}
            text-anchor="middle"
          >
            {clock(t)}
          </text>
        ))}
        {st
          .filter(([, , m]) => m)
          .map(([start, end, mapName]) => (
            <path
              key={start}
              d={path(start, end)}
              fill="none"
              stroke="#7fb3ff"
              stroke-width={2}
              stroke-linejoin="round"
              opacity={!sel || mapName === sel ? 1 : 0.22}
            />
          ))}
        {avg ? (
          <line
            x1={PAD_LEFT}
            x2={GRAPH_WIDTH - 8}
            y1={yOf(avg)}
            y2={yOf(avg)}
            stroke="#d6d6d6"
            stroke-dasharray="4 3"
            opacity={0.7}
          />
        ) : null}
        {marks
          .filter(([i]) => i < n)
          .map(([i, kind], j) => (
            <text
              key={j}
              x={xOf(i)}
              y={PAD_TOP + PLOT_HEIGHT - 4}
              text-anchor="middle"
              class={
                kind === 'd'
                  ? 'report-map-mark report-map-mark-death'
                  : 'report-map-mark report-map-mark-level-up'
              }
            >
              {kind === 'd' ? '✕' : '▲'}
            </text>
          ))}
        {tip !== null && (
          <line
            x1={xOf(tip)}
            x2={xOf(tip)}
            y1={PAD_TOP}
            y2={PAD_TOP + PLOT_HEIGHT}
            stroke="#fff"
            opacity={0.4}
          />
        )}
      </svg>
      {tip !== null &&
        (() => {
          const mapName = mapAt(tip);
          const minuteRate = mn[tip];
          return (
            <div
              class="report-tip"
              style={{left: `${(xOf(tip) / GRAPH_WIDTH) * 100}%`}}
            >
              <b>{clock(tip)}</b>
              {' · '}
              <span style={{color: mapName ? col.get(mapName) : '#9aa3ae'}}>
                {mapName ? mapById(mapName)?.name : 'Town or no map'}
              </span>
              <br />
              <b>
                {minuteRate === null || minuteRate === undefined
                  ? 'not tracking'
                  : !mapName
                    ? 'not counted'
                    : `${fmtExp(minuteRate * 60)} EXP/hr`}
              </b>
            </div>
          );
        })()}
    </div>
  );
}
