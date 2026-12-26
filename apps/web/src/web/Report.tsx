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
export interface MapRow {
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
const dur = (m: number) => {
  const h = Math.floor(m / 60),
    x = m % 60;
  return h ? `${h} h${x ? ` ${x} min` : ''}` : `${x} min`;
};
const clock = (i: number) =>
  `${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`;

/** The session's stretches in order: [from, to, map id or '' for town / no map]. */
function stretchesOf(
  rec: ExpRecord,
  n: number,
): Array<[number, number, string]> {
  const mp = rec.mp?.length ? rec.mp : [[0, ''] as [number, string]];
  return mp
    .map(
      ([a, m], i) =>
        [a, Math.min(n, i + 1 < mp.length ? mp[i + 1][0] : n), m] as [
          number,
          number,
          string,
        ],
    )
    .filter(([a, b]) => b > a);
}

export function ReportPage({id}: {id: string}) {
  const [r, setR] = useState<Report | null | undefined>(undefined);
  const load = () => api<Report>(`/api/s/${id}`).then(setR, () => setR(null));
  useEffect(() => {
    void load();
  }, [id]);
  useEffect(() => {
    if (r) document.title = `${r.ign ?? 'A'}’s session · partyquest.gg`;
  }, [r]);
  if (r === undefined)
    return (
      <div class="page page--site">
        <p class="muted">Loading the report…</p>
      </div>
    );
  if (r === null)
    return (
      <div class="page page--site rq">
        <h1 class="ph__h1">Report not found</h1>
        <p class="ph__lead">
          This link doesn’t match a saved session. It may have been mistyped, or
          it’s more than a year old.
        </p>
      </div>
    );
  return <ReportBody r={r} id={id} reload={load} />;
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
  const [sel, setSel] = useState<string | null>(null);
  // The last minute is cut short when the session ends: left off.
  const n = Math.max(
    1,
    r.rec.mn.length > 1 ? r.rec.mn.length - 1 : r.rec.mn.length,
  );
  const mn = r.rec.mn.slice(0, n);
  const maps = r.maps ?? [];
  const col = useMemo(
    () => new Map(maps.map((m, i) => [m.map, COLS[i % COLS.length]])),
    [r],
  );
  const st = useMemo(() => stretchesOf(r.rec, n), [r]);
  const offMin = st.filter(([, , m]) => !m).reduce((s, [a, b]) => s + b - a, 0);
  const offVisits = st.filter(([, , m]) => !m).length;
  const cur = sel ? (maps.find(m => m.map === sel) ?? null) : null;
  const toggle = (m: string) => setSel(sel === m ? null : m);

  const date = new Date(r.startedAt).toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
  });
  const time = new Date(r.startedAt).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
  const lv =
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
  const tiles = cur
    ? [
        ['EXP gained', `+${fmtExp(cur.g)}`, 'on this map'],
        ['Average', fmtExp(cur.avg), 'EXP/hr on this map'],
        [
          'Best 10 minutes',
          cur.best !== null ? fmtExp(cur.best) : '—',
          cur.bestAt !== null
            ? `EXP/hr, from ${dur(cur.bestAt)}`
            : 'never 10 minutes in a row',
        ],
        [
          'Time',
          dur(cur.mins),
          cur.parts.length > 1
            ? `on this map, ${cur.parts.length} visits`
            : 'on this map',
        ],
      ]
    : [
        [
          'EXP gained',
          `+${fmtExp(r.g)}`,
          `+${r.gainedPct.toFixed(1)}% of a level${r.toLv > r.fromLv ? ` · ${lv}` : ''}`,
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
          dur(mins),
          offMin
            ? `${dur(Math.max(0, mins - offMin))} training · ${dur(offMin)} elsewhere`
            : r.deaths
              ? `${r.deaths} death${r.deaths === 1 ? '' : 's'}`
              : 'No deaths',
        ],
      ];

  return (
    <div class="page page--site rq">
      <div class="rq__crumb">
        <a href="/">partyquest.gg</a> ›{' '}
        {r.ign ? (
          <a href={`/p/${encodeURIComponent(r.ign)}`}>{r.ign}</a>
        ) : (
          'Player'
        )}{' '}
        › Sessions
      </div>
      <div class="rq__head">
        <div>
          <h1 class="rq__h1">
            {r.ign ? `${r.ign}’s session` : 'Session report'}
          </h1>
          <div class="rq__meta">{`${date}, ${time} · ${dur(mins)} · ${lv}${maps.length ? ` · ${maps.length} map${maps.length === 1 ? '' : 's'}` : ''}`}</div>
        </div>
        <div class="rq__acts">
          {(r.parties ?? []).map(p => (
            <a
              key={p.id}
              class="rq__btn rq__btn--ghost"
              href={`/party/${p.id}`}
              title={`Trained in a party of ${p.n} on partyquest.gg`}
            >{`${p.lead ? `${p.lead}’s party` : 'Party log'} ↗`}</a>
          ))}
          <button class="rq__btn" type="button" onClick={copy}>
            Copy link
          </button>
        </div>
      </div>

      {!maps.length && (
        <div class="rq__note">
          {r.mine ? (
            <>
              No map was found for this session, so it has no parse. Where were
              you training?
              <MapSelect
                class="rq__pick"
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
        <div class="rq__tl">
          <span class="rq__h2">Where you trained</span>
          <div class="rq__strip">
            {st.map(([a, b, m]) => {
              const w = (b - a) / n;
              const name = m ? (mapById(m)?.name ?? m) : '';
              return (
                <div
                  key={a}
                  class={`rq__blk${m ? '' : ' rq__blk--off'}${sel && m !== sel ? ' rq__blk--dim' : ''}`}
                  style={{
                    flex: `${b - a} 0 0`,
                    ...(m ? {background: col.get(m)} : {}),
                  }}
                  title={`${name || 'Town or no map'} · ${clock(a)}–${clock(b)}`}
                  onClick={m ? () => toggle(m) : undefined}
                >
                  {w > 0.12 ? name : ''}
                </div>
              );
            })}
          </div>
          <div class="rq__ticks">
            {ticks(n).map(t => (
              <span key={t} style={{left: `${(t / n) * 100}%`}}>
                {t ? dur(t) : time}
              </span>
            ))}
          </div>
        </div>
      )}

      <div class="rq__scope">
        {cur ? (
          <>
            Showing <b>{cur.name}</b>
            {` · ${dur(cur.mins)}`}
            <button class="rq__chip" type="button" onClick={() => setSel(null)}>
              ✕ Whole session
            </button>
          </>
        ) : (
          <>
            Showing <b>the whole session</b>
            {maps.length > 1 ? ' · pick a map to see just that one' : ''}
          </>
        )}
      </div>
      <div class="rq__tiles">
        {tiles.map(([i, b, s]) => (
          <div class="rq__k" key={i}>
            <i>{i}</i>
            <b>{b}</b>
            <s>{s}</s>
          </div>
        ))}
      </div>

      {maps.length > 0 && (
        <div class="rq__table">
          <div class="rq__rh">
            <span>Parse</span>
            <span>Map</span>
            <span>Time on map</span>
            <span class="n">Best 10 min</span>
            <span class="n rq__hide">Average</span>
          </div>
          {maps.map(m => {
            const c = col.get(m.map)!;
            const p = m.parse?.p ?? null;
            return (
              <div
                key={m.map}
                class={`rq__r${sel === m.map ? ' on' : ''}`}
                onClick={() => toggle(m.map)}
              >
                {p !== null ? (
                  <a
                    class={`rq__pq pq--${parseTier(p)}`}
                    href={`/m/${m.map}`}
                    onClick={e => e.stopPropagation()}
                    title={`Better than ${p}% of ${m.parse!.n} on this map${m.parse!.lvP !== null ? ` · Lv ${m.parse!.lv}–${m.parse!.lv + 4}: ${m.parse!.lvP}` : ''}`}
                  >
                    {p}
                  </a>
                ) : (
                  <span
                    class="rq__pqn"
                    title={m.why ? `No parse: ${NO_PARSE_WHY[m.why]}` : ''}
                  >
                    –
                  </span>
                )}
                <span class="rq__nm">
                  <a
                    href={`/m/${m.map}`}
                    style={{color: c}}
                    onClick={e => e.stopPropagation()}
                  >
                    {m.name}
                  </a>
                  <small>
                    {m.parts.length > 1
                      ? `${m.street} · ${m.parts.length} visits`
                      : m.street}
                  </small>
                </span>
                <span class="rq__amt">
                  <span class="rq__bar">
                    {m.parts.map(([a, b]) => (
                      <u
                        key={a}
                        style={{
                          left: `${(a / n) * 100}%`,
                          width: `${((Math.min(b, n) - a) / n) * 100}%`,
                          background: c,
                        }}
                      />
                    ))}
                  </span>
                  <span class="rq__v">
                    {dur(m.mins)}
                    <s>{`${Math.round((m.mins / n) * 100)}%`}</s>
                  </span>
                </span>
                <span class="n">
                  {m.best !== null ? (
                    fmtExp(m.best)
                  ) : (
                    <span class="rq__dim">–</span>
                  )}
                </span>
                <span class="n rq__hide">{fmtExp(m.avg)}</span>
              </div>
            );
          })}
          {offMin > 0 && (
            <div class="rq__r rq__r--off">
              <span class="rq__pqn">–</span>
              <span class="rq__nm">
                Town or no map
                <small>{offVisits > 1 ? `${offVisits} times` : ' '}</small>
              </span>
              <span class="rq__amt">
                <span class="rq__bar">
                  {st
                    .filter(([, , m]) => !m)
                    .map(([a, b]) => (
                      <u
                        key={a}
                        class="off"
                        style={{
                          left: `${(a / n) * 100}%`,
                          width: `${((b - a) / n) * 100}%`,
                        }}
                      />
                    ))}
                </span>
                <span class="rq__v">
                  {dur(offMin)}
                  <s>{`${Math.round((offMin / n) * 100)}%`}</s>
                </span>
              </span>
              <span class="n rq__dim">–</span>
              <span class="n rq__hide rq__dim">–</span>
            </div>
          )}
        </div>
      )}

      <div class="rq__graph">
        <div class="rq__legend">
          <span>
            <i class="rq__ln" />
            EXP/hr
          </span>
          <span>
            <i class="rq__ln rq__ln--avg" />
            Average
          </span>
          {maps.some(m => m.bestAt !== null) && (
            <span>
              <i class="rq__ln rq__ln--best" />
              Best 10 minutes
            </span>
          )}
          {r.rec.sm.some(([, k]) => k === 'l') && (
            <span class="rq__mkl">
              <b class="up">▲</b> level up
            </span>
          )}
          {r.deaths > 0 && (
            <span class="rq__mkl">
              <b class="dn">✕</b> died
            </span>
          )}
        </div>
        <Graph
          mn={mn}
          n={n}
          st={st}
          maps={maps}
          col={col}
          sel={sel}
          marks={r.rec.sm}
          avg={cur ? cur.avg : trainMin ? (trainG / trainMin) * 60 : r.avg}
        />
      </div>

      <p class="rq__foot">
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

const GW = 1000,
  GH = 260,
  L = 64,
  T = 14,
  B = 26,
  PW = GW - L - 8,
  PH = GH - T - B;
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
      mn.map((v, i) => {
        if (v === null || !mapAt(i)) return null;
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
  const vals = rate.filter((v): v is number => v !== null);
  if (!vals.length)
    return <p class="muted small">Not enough minutes for a graph.</p>;
  const raw = Math.max(...vals, avg ?? 0) * 1.12;
  const mag = 10 ** Math.floor(Math.log10(raw / 4));
  const step =
    [1, 2, 2.5, 5, 10].map(k => k * mag).find(s => raw / s <= 5) ?? mag * 10;
  const ymax = Math.ceil(raw / step) * step;
  const X = (i: number) => L + ((i + 0.5) / n) * PW,
    Y = (v: number) => T + PH - (v / ymax) * PH;
  const cl = (y: number) => Math.max(T, Math.min(T + PH, y));
  const path = (from: number, to: number) => {
    let d = '';
    let run: number[] = [];
    const out = () => {
      if (run.length === 1) {
        const x = X(run[0]),
          y = Y(rate[run[0]]!);
        d += `M${(x - 4).toFixed(1)},${y.toFixed(1)} L${(x + 4).toFixed(1)},${y.toFixed(1)}`;
      }
      if (run.length >= 2) {
        const P = run.map(i => [X(i), Y(rate[i]!)]);
        d += `M${P[0][0].toFixed(1)},${P[0][1].toFixed(1)}`;
        for (let k = 0; k < P.length - 1; k++) {
          const p0 = P[k - 1] ?? P[k],
            p1 = P[k],
            p2 = P[k + 1],
            p3 = P[k + 2] ?? p2;
          d += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)},${cl(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)},${cl(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
        }
      }
      run = [];
    };
    for (let i = from; i < to; i++) {
      if (rate[i] === null) out();
      else run.push(i);
    }
    out();
    return d;
  };
  const gridY: number[] = [];
  for (let v = 0; v <= ymax + 1; v += step) gridY.push(v);
  const tk = ticks(n);
  const k = (v: number) =>
    v >= 1e6
      ? `${(v / 1e6).toLocaleString()}M`
      : `${(v / 1e3).toLocaleString()}k`;
  return (
    <div class="rq__gw" onMouseLeave={() => setTip(null)}>
      <svg
        viewBox={`0 0 ${GW} ${GH}`}
        role="img"
        aria-label="EXP per hour through the session"
        onMouseMove={e => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const i = Math.floor(
            ((((e.clientX - r.left) / r.width) * GW - L) / PW) * n,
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
        {st.map(([a, b, m]) => {
          const x = L + (a / n) * PW,
            w = ((b - a) / n) * PW,
            on = !sel || m === sel;
          if (!m)
            return (
              <rect
                key={a}
                x={x}
                y={T}
                width={w}
                height={PH}
                fill="url(#rqhz)"
              />
            );
          const c = col.get(m) ?? '#9fb0c4';
          return (
            <g key={a}>
              <rect
                x={x}
                y={T}
                width={w}
                height={PH}
                fill={c}
                opacity={on ? 0.07 : 0.02}
              />
              <rect
                x={x}
                y={T}
                width={w}
                height={3}
                fill={c}
                opacity={on ? 0.9 : 0.25}
              />
              {w > 90 && (
                <text
                  x={x + 5}
                  y={T + 16}
                  class="rq__gmap"
                  style={{fill: c, opacity: on ? 1 : 0.35}}
                >
                  {mapById(m)?.name ?? ''}
                </text>
              )}
            </g>
          );
        })}
        {maps.map(
          m =>
            m.bestAt !== null && (
              <rect
                key={`b${m.map}`}
                x={L + (m.bestAt / n) * PW}
                y={T + 3}
                width={(10 / n) * PW}
                height={PH - 3}
                fill="#1e2a6b"
                opacity={!sel || sel === m.map ? 0.85 : 0.25}
              />
            ),
        )}
        {gridY.map(v => (
          <g key={v}>
            <line x1={L} x2={GW - 8} y1={Y(v)} y2={Y(v)} stroke="#2e2e2e" />
            <text x={L - 6} y={Y(v) + 4} text-anchor="end">
              {k(v)}
            </text>
          </g>
        ))}
        <text
          transform={`translate(14 ${T + PH / 2}) rotate(-90)`}
          text-anchor="middle"
          class="rq__gy"
        >
          EXP per hour
        </text>
        {tk.map(t => (
          <text
            key={t}
            x={Math.min(L + (t / n) * PW, GW - 22)}
            y={GH - 6}
            text-anchor="middle"
          >
            {clock(t)}
          </text>
        ))}
        {st
          .filter(([, , m]) => m)
          .map(([a, b, m]) => (
            <path
              key={a}
              d={path(a, b)}
              fill="none"
              stroke="#7fb3ff"
              stroke-width={2}
              stroke-linejoin="round"
              opacity={!sel || m === sel ? 1 : 0.22}
            />
          ))}
        {avg ? (
          <line
            x1={L}
            x2={GW - 8}
            y1={Y(avg)}
            y2={Y(avg)}
            stroke="#d6d6d6"
            stroke-dasharray="4 3"
            opacity={0.7}
          />
        ) : null}
        {marks
          .filter(([i]) => i < n)
          .map(([i, kk], j) => (
            <text
              key={j}
              x={X(i)}
              y={T + PH - 4}
              text-anchor="middle"
              class={kk === 'd' ? 'rq__gmk dn' : 'rq__gmk up'}
            >
              {kk === 'd' ? '✕' : '▲'}
            </text>
          ))}
        {tip !== null && (
          <line
            x1={X(tip)}
            x2={X(tip)}
            y1={T}
            y2={T + PH}
            stroke="#fff"
            opacity={0.4}
          />
        )}
      </svg>
      {tip !== null &&
        (() => {
          const m = mapAt(tip);
          const v = mn[tip];
          return (
            <div class="rq__tip" style={{left: `${(X(tip) / GW) * 100}%`}}>
              <b>{clock(tip)}</b>
              {' · '}
              <span style={{color: m ? col.get(m) : '#9aa3ae'}}>
                {m ? mapById(m)?.name : 'Town or no map'}
              </span>
              <br />
              <b>
                {v === null || v === undefined
                  ? 'not tracking'
                  : !m
                    ? 'not counted'
                    : `${fmtExp(v * 60)} EXP/hr`}
              </b>
            </div>
          );
        })()}
    </div>
  );
}
