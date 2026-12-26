// A party log: partyquest.gg/party/<id>. Players who trained in the same in-game party, laid out like
// a Warcraft Logs report with several players: the groups (party members on the same map, each
// with its parse), who was where, each player's numbers, and an EXP/hr graph. Clicking a group or
// a player filters the page.

import {type ExpRecord, mapById, parseTier} from '@tq/protocol';
import {useEffect, useMemo, useState} from 'preact/hooks';
import {api} from '../lib/api';
import {toast} from '../lib/store';
import {copyText} from '../lib/copy';
import {fmtFull} from '../ui/exp';

interface Group {
  who: string[];
  map: string;
  name: string;
  parts: Array<[number, number]>;
  mins: number;
  best: number | null;
  bestAt: number | null;
  parse: number | null;
  n: number;
}
interface Player {
  slug: string;
  ign: string;
  start: number;
  lv: number;
  toLv: number;
  deaths: number;
  g: number;
  mins: number;
  best: {
    p: number | null;
    map: string;
    name: string;
    size: number;
    best: number;
  } | null;
}
interface Log {
  id: string;
  from: number;
  to: number;
  minute: number;
  lead: string | null;
  others: string[];
  sessions: Array<{slug: string; ign: string; start: number; rec: ExpRecord}>;
  groups: Group[];
  players: Player[];
}

/** Player colours, like class colours (never purple or red). */
const PCOL = ['#69ccf0', '#f0ebe0', '#abd473', '#f58cba', '#fff569', '#ff9c3a'];
/** Map colours, in order of first appearance. */
const MCOL = [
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
const sizeName = (n: number) => (n >= 4 ? '4–6' : n >= 2 ? '2–3' : 'solo');

export function PartyPage({id}: {id: string}) {
  const [d, setD] = useState<Log | null | undefined>(undefined);
  useEffect(() => {
    void api<Log>(`/api/party/${id}`).then(setD, () => setD(null));
  }, [id]);
  useEffect(() => {
    if (d)
      document.title = `${d.lead ?? d.players[0]?.ign ?? 'A'}’s party · partyquest.gg`;
  }, [d]);
  if (d === undefined)
    return (
      <div class="page page--site">
        <p class="muted">Loading the party log…</p>
      </div>
    );
  if (d === null)
    return (
      <div class="page page--site rq">
        <h1 class="ph__h1">Party log not found</h1>
        <p class="ph__lead">This link doesn’t match a saved party log.</p>
      </div>
    );
  return <PartyBody d={d} id={id} />;
}

type Sel = {t: 'g'; v: number} | {t: 'p'; v: string} | null;

function PartyBody({d, id}: {d: Log; id: string}) {
  const [sel, setSel] = useState<Sel>(null);
  const M = d.minute;
  const m0 = Math.floor(d.from / M),
    n = Math.max(1, Math.floor(d.to / M) - m0);
  const ss = d.sessions;
  const col = useMemo(
    () => new Map(ss.map((s, i) => [s.slug, PCOL[i % PCOL.length]])),
    [d],
  );
  const nameOf = new Map(ss.map(s => [s.slug, s.ign]));
  /** A player's map and EXP at log minute k (wall minute m0 + k). */
  const at = (s: Log['sessions'][number], k: number) => {
    const i = m0 + k - Math.floor(s.start / M);
    if (i < 0 || i >= s.rec.mn.length) return null;
    let mp = '';
    for (const [a, x] of s.rec.mp ?? []) {
      if (a <= i) mp = x;
      else break;
    }
    return {map: mp, exp: s.rec.mn[i]};
  };
  const mcol = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of ss)
      for (const [, x] of s.rec.mp ?? [])
        if (x && !m.has(x)) m.set(x, MCOL[m.size % MCOL.length]);
    return m;
  }, [d]);
  const groups = d.groups.map((g, i) => ({
    ...g,
    tag: String.fromCharCode(65 + i),
  }));
  const groupAt = (slug: string, k: number) =>
    groups.find(
      g =>
        g.who.includes(slug) &&
        g.parts.some(([a, b]) => m0 + k >= a && m0 + k < b),
    );
  const inSel = (slug: string, k: number) =>
    !sel ||
    (sel.t === 'p' ? sel.v === slug : groupAt(slug, k) === groups[sel.v]);
  const toggle = (s: Sel) =>
    setSel(sel && s && sel.t === s.t && sel.v === s.v ? null : s);

  const total = d.players.reduce((a, p) => a + p.g, 0);
  const groupedMins = new Set<number>();
  groups.forEach(g =>
    g.parts.forEach(([a, b]) => {
      for (let m = a; m < b; m++) groupedMins.add(m);
    }),
  );
  const topGroup = groups.reduce<(typeof groups)[number] | null>(
    (b, g) => (g.parse !== null && (!b || g.parse > (b.parse ?? -1)) ? g : b),
    null,
  );
  const date = new Date(d.from).toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
  });
  const time = new Date(d.from).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
  const lead = d.lead ?? ss[0]?.ign;
  const link = `${location.origin}/party/${id}`;
  const copy = async () =>
    toast(
      (await copyText(link))
        ? 'Link copied: paste it anywhere'
        : `Couldn’t copy. The link is ${link}`,
    );
  const maxG = Math.max(1, ...d.players.map(p => p.g));
  const soloWho = ss
    .filter(s =>
      Array.from({length: n}, (_, k) => k).some(k => {
        const a = at(s, k);
        return a && a.map && !groupAt(s.slug, k);
      }),
    )
    .map(s => s.ign);

  return (
    <div class="page page--site rq">
      <div class="rq__crumb">
        <a href="/">partyquest.gg</a> › Party logs
      </div>
      <div class="rq__head">
        <div>
          <h1 class="rq__h1">{`${lead}’s party`}</h1>
          <div class="rq__meta">{`${date}, ${time} · ${dur(n)} · ${ss.length + d.others.length} in the party${d.others.length ? ` · ${ss.length} on partyquest.gg` : ''} · ${groups.length} group${groups.length === 1 ? '' : 's'}`}</div>
        </div>
        <button class="rq__btn" type="button" onClick={copy}>
          Copy link
        </button>
      </div>
      <div class="pq__roster">
        <span>In-game party:</span>
        {ss.map(s => (
          <a
            key={s.slug}
            class="pq__who"
            href={`/s/${s.slug}`}
            style={{color: col.get(s.slug)}}
            title={`${s.ign}’s own report`}
          >
            {s.ign}
          </a>
        ))}
        {d.others.map(o => (
          <span key={o} class="pq__who pq__who--off">
            {o}
            <small>not on partyquest.gg</small>
          </span>
        ))}
        <span class="pq__src">From the game’s party HP bars</span>
      </div>

      <div class="rq__tiles">
        <div class="rq__k">
          <i>Party EXP</i>
          <b>{`+${fmtFull(total)}`}</b>
          <s>{`${d.players.reduce((a, p) => a + (p.toLv - p.lv), 0)} level-ups · ${d.players.reduce((a, p) => a + p.deaths, 0)} deaths`}</s>
        </div>
        <div class="rq__k">
          <i>Best group</i>
          {topGroup ? (
            <b class={`pq--${parseTier(topGroup.parse!)}`}>{topGroup.parse}</b>
          ) : (
            <b>–</b>
          )}
          <s>
            {topGroup
              ? `${topGroup.who.length} together at ${topGroup.name}`
              : 'no group parse yet'}
          </s>
        </div>
        <div class="rq__k">
          <i>Grouped up</i>
          <b>{dur(groupedMins.size)}</b>
          <s>{`of ${dur(n)} · ${groups.length} group${groups.length === 1 ? '' : 's'}`}</s>
        </div>
        <div class="rq__k">
          <i>Players</i>
          <b>
            {ss.length}
            {d.others.length ? (
              <span class="pq__plus">{` +${d.others.length}`}</span>
            ) : null}
          </b>
          <s>
            {d.others.length
              ? `${d.others.join(', ')} not on partyquest.gg`
              : 'all on partyquest.gg'}
          </s>
        </div>
      </div>

      <div class="pq__h">
        <span class="rq__h2">Groups</span>
        <span class="muted small">
          Any stretch where 2 or more of the party trained on the same map
        </span>
      </div>
      <div class="rq__table pq__groups">
        <div class="rq__rh">
          <span>Parse</span>
          <span>Who</span>
          <span>When</span>
          <span class="n">Best 10 min</span>
          <span class="n rq__hide">Time</span>
        </div>
        {groups.map((g, i) => (
          <div
            key={i}
            class={`rq__r${sel?.t === 'g' && sel.v === i ? ' on' : ''}`}
            onClick={() => toggle({t: 'g', v: i})}
          >
            {g.parse !== null ? (
              <span
                class={`rq__pq pq--${parseTier(g.parse)}`}
                title={`Better than ${g.parse}% of ${g.n} groups of ${sizeName(g.who.length)} on this map`}
              >
                {g.parse}
              </span>
            ) : (
              <span
                class="rq__pqn"
                title={
                  g.best === null
                    ? 'Never 10 minutes in a row together'
                    : 'Fewer than 5 other groups this size here yet'
                }
              >
                –
              </span>
            )}
            <span class="rq__nm">
              <span class="pq__tag">{g.tag}</span>
              <span class="pq__names">
                <span class="pq__ppl">
                  {g.who.map((w, j) => (
                    <span key={w}>
                      {j ? <span class="pq__plus2"> + </span> : null}
                      <b style={{color: col.get(w)}}>{nameOf.get(w)}</b>
                    </span>
                  ))}
                </span>
                <small style={{color: mcol.get(g.map)}}>{g.name}</small>
              </span>
            </span>
            <span class="rq__amt">
              <span class="rq__bar">
                {g.parts.map(([a, b]) => (
                  <u
                    key={a}
                    style={{
                      left: `${((a - m0) / n) * 100}%`,
                      width: `${((b - a) / n) * 100}%`,
                      background: mcol.get(g.map),
                    }}
                  />
                ))}
              </span>
              <span class="rq__v">
                {g.parts.length > 1
                  ? `${g.parts.length} visits`
                  : `${clock(g.parts[0][0] - m0)}–${clock(g.parts[0][1] - m0)}`}
              </span>
            </span>
            <span class="n">
              {g.best !== null ? (
                fmtFull(g.best)
              ) : (
                <span class="rq__dim">–</span>
              )}
            </span>
            <span class="n rq__hide">{dur(g.mins)}</span>
          </div>
        ))}
        {!groups.length && (
          <div class="rq__r rq__r--off">
            <span class="rq__pqn">–</span>
            <span class="rq__nm">Never on the same map for 10 minutes</span>
            <span />
            <span />
            <span />
          </div>
        )}
        {soloWho.length > 0 && (
          <div class="rq__r rq__r--off">
            <span class="rq__pqn">–</span>
            <span class="rq__nm">
              Solo stretches<small>{soloWho.join(', ')}</small>
            </span>
            <span class="rq__amt">
              <span class="rq__v">each alone, counted on their own report</span>
            </span>
            <span />
            <span />
          </div>
        )}
      </div>

      <div class="rq__tl pq__who-where">
        <span class="rq__h2">Who was where</span>
        {ss.map(s => {
          const segs: Array<[number, number, string, string | undefined]> = [];
          for (let k = 0; k < n; k++) {
            const a = at(s, k);
            const mp = a === null ? null : a.map;
            const g = groupAt(s.slug, k)?.tag;
            const last = segs[segs.length - 1];
            if (mp === null) continue;
            if (last && last[1] === k && last[2] === mp && last[3] === g)
              last[1] = k + 1;
            else segs.push([k, k + 1, mp, g]);
          }
          return (
            <div
              key={s.slug}
              class="pq__lane-row"
              onClick={() => toggle({t: 'p', v: s.slug})}
            >
              <span class="pq__lane-n" style={{color: col.get(s.slug)}}>
                {s.ign}
              </span>
              <span class="pq__lane">
                {segs.map(([a, b, mp, g]) => (
                  <u
                    key={a}
                    class={`${mp ? '' : 'off'}${g ? '' : ' alone'}${sel && !inSel(s.slug, a) ? ' dim' : ''}`}
                    style={{
                      left: `${(a / n) * 100}%`,
                      width: `${((b - a) / n) * 100}%`,
                      ...(mp ? {background: mcol.get(mp)} : {}),
                    }}
                    title={`${mp ? (mapById(mp)?.name ?? mp) : 'Town or no map'}${g ? ` · group ${g}` : mp ? ' · alone' : ''}`}
                  >
                    {g && (b - a) / n > 0.06 ? <span>{g}</span> : null}
                  </u>
                ))}
              </span>
            </div>
          );
        })}
        {d.others.map(o => (
          <div key={o} class="pq__lane-row">
            <span class="pq__lane-n muted">{o}</span>
            <span class="pq__lane">
              <u
                class="ext"
                style={{left: 0, width: '100%'}}
                title="In the party, not on partyquest.gg (map unknown)"
              />
            </span>
          </div>
        ))}
        <div class="pq__legend">
          {[...mcol.entries()].map(([mp, c]) => (
            <span key={mp}>
              <i style={{background: c}} />
              {mapById(mp)?.name ?? mp}
            </span>
          ))}
          <span>
            <i class="alone" style={{background: '#7d9cff'}} />
            Paler: alone on that map
          </span>
          <span>
            <i class="off" />
            Town
          </span>
        </div>
      </div>

      <div class="pq__h">
        <span class="rq__h2">Players</span>
      </div>
      <div class="rq__table pq__players">
        <div class="rq__rh">
          <span>Parse</span>
          <span>Player</span>
          <span>EXP gained</span>
          <span class="n">Best 10 min</span>
          <span class="n rq__hide">Time</span>
        </div>
        {[...d.players]
          .sort((a, b) => b.g - a.g)
          .map(p => (
            <div
              key={p.slug}
              class={`rq__r${sel?.t === 'p' && sel.v === p.slug ? ' on' : ''}`}
              onClick={() => toggle({t: 'p', v: p.slug})}
            >
              {p.best?.p != null ? (
                <span
                  class={`rq__pq pq--${parseTier(p.best.p)}`}
                  title={`Their best parse that night: ${p.best.size === 1 ? 'solo' : `in a party of ${sizeName(p.best.size)}`} at ${p.best.name}`}
                >
                  {p.best.p}
                </span>
              ) : (
                <span class="rq__pqn">–</span>
              )}
              <span class="rq__nm">
                <a
                  href={`/s/${p.slug}`}
                  style={{color: col.get(p.slug)}}
                  onClick={e => e.stopPropagation()}
                  title={`${p.ign}’s own report`}
                >
                  {p.ign}
                </a>
                <small>{`Lv ${p.lv}${p.toLv > p.lv ? ` → ${p.toLv}` : ''}${p.deaths ? ` · ${p.deaths} death${p.deaths === 1 ? '' : 's'}` : ''}`}</small>
              </span>
              <span class="rq__amt">
                <span class="rq__bar">
                  <u
                    style={{
                      left: 0,
                      width: `${(p.g / maxG) * 100}%`,
                      background: col.get(p.slug),
                    }}
                  />
                </span>
                <span class="rq__v">
                  {`+${fmtFull(p.g)}`}
                  <s>{total ? `${((p.g / total) * 100).toFixed(0)}%` : ''}</s>
                </span>
              </span>
              <span class="n">
                {p.best ? fmtFull(p.best.best) : <span class="rq__dim">–</span>}
              </span>
              <span class="n rq__hide">{dur(p.mins)}</span>
            </div>
          ))}
        {d.others.map(o => (
          <div key={o} class="rq__r rq__r--off">
            <span class="rq__pqn">–</span>
            <span class="rq__nm">
              {o}
              <small>not on partyquest.gg</small>
            </span>
            <span class="rq__amt">
              <span class="rq__v">not tracked</span>
            </span>
            <span />
            <span />
          </div>
        ))}
      </div>

      <div class="rq__graph">
        <div class="rq__legend">
          {ss.map(s => (
            <span
              key={s.slug}
              style={{
                cursor: 'pointer',
                opacity:
                  !sel ||
                  (sel.t === 'p' && sel.v === s.slug) ||
                  (sel.t === 'g' && groups[sel.v].who.includes(s.slug))
                    ? 1
                    : 0.4,
              }}
              onClick={() => toggle({t: 'p', v: s.slug})}
            >
              <i class="rq__ln" style={{background: col.get(s.slug)}} />
              {s.ign}
            </span>
          ))}
          {sel?.t === 'g' ? (
            <>
              <span>
                <i
                  class="rq__ln"
                  style={{background: '#ffd400', height: '3px'}}
                />
                {`Group ${groups[sel.v].tag} combined`}
              </span>
              <span>
                <i class="rq__ln rq__ln--best" />
                Best 10 minutes
              </span>
            </>
          ) : (
            <span class="muted">Pick a group to see its combined line</span>
          )}
        </div>
        <PartyGraph
          n={n}
          m0={m0}
          ss={ss}
          col={col}
          at={at}
          sel={sel}
          groups={groups}
          perHr={3_600_000 / M}
        />
      </div>

      <p class="rq__foot">
        Who’s in the party comes from the game’s party HP bars: a player with
        Display HP off still counts when the others’ bars show them. A group is
        2 or more of the party on the same map for 10 minutes or more (the same
        people back on the same map are one group); its parse compares its
        combined best 10 minutes with other groups of that size there (2–3 or
        4–6). Each player’s parse is their best that night, compared with
        players in the same party size.
      </p>
    </div>
  );
}

const GW = 1000,
  GH = 260,
  L = 64,
  T = 14,
  B = 26,
  PW = GW - L - 8,
  PH = GH - T - B;
function PartyGraph({
  n,
  m0,
  ss,
  col,
  at,
  sel,
  groups,
  perHr,
}: {
  perHr: number;
  n: number;
  m0: number;
  ss: Log['sessions'];
  col: Map<string, string>;
  at: (
    s: Log['sessions'][number],
    k: number,
  ) => {map: string; exp: number | null} | null;
  sel: Sel;
  groups: Array<Group & {tag: string}>;
}) {
  const [tip, setTip] = useState<number | null>(null);
  const series = useMemo(
    () =>
      ss.map(s => {
        const raw = Array.from({length: n}, (_, k) => {
          const a = at(s, k);
          return a && a.map && a.exp !== null && a.exp !== undefined
            ? a.exp * perHr
            : null;
        });
        return raw.map((v, k) => {
          if (v === null) return null;
          let t = 0,
            c = 0;
          for (let j = k - 1; j <= k + 1; j++) {
            const x = raw[j];
            if (x === null || x === undefined) continue;
            t += x;
            c++;
          }
          return t / c;
        });
      }),
    [ss, n, perHr],
  );
  const g0 = sel?.t === 'g' ? groups[sel.v] : null;
  const gline = g0
    ? Array.from({length: n}, (_, k) =>
        g0.parts.some(([a, b]) => m0 + k >= a && m0 + k < b)
          ? g0.who.reduce((t, w) => {
              const i = ss.findIndex(s => s.slug === w);
              return t + (series[i]?.[k] ?? 0);
            }, 0)
          : null,
      )
    : null;
  const vals = [...series.flat(), ...(gline ?? [])].filter(
    (v): v is number => v !== null,
  );
  if (!vals.length)
    return <p class="muted small">Not enough minutes for a graph.</p>;
  const raw = Math.max(...vals) * 1.12;
  const mag = 10 ** Math.floor(Math.log10(raw / 4));
  const step =
    [1, 2, 2.5, 5, 10].map(k => k * mag).find(s => raw / s <= 5) ?? mag * 10;
  const ymax = Math.ceil(raw / step) * step;
  const X = (k: number) => L + ((k + 0.5) / n) * PW,
    Y = (v: number) => T + PH - (v / ymax) * PH;
  const path = (a: Array<number | null>) => {
    let d = '';
    let run: number[] = [];
    const out = () => {
      if (run.length >= 2)
        d += run
          .map(
            (k, j) =>
              `${j ? 'L' : 'M'}${X(k).toFixed(1)},${Y(a[k]!).toFixed(1)}`,
          )
          .join(' ');
      else if (run.length === 1)
        d += `M${(X(run[0]) - 4).toFixed(1)},${Y(a[run[0]]!).toFixed(1)} L${(X(run[0]) + 4).toFixed(1)},${Y(a[run[0]]!).toFixed(1)}`;
      run = [];
    };
    a.forEach((v, k) => {
      if (v === null) out();
      else run.push(k);
    });
    out();
    return d;
  };
  const grid: number[] = [];
  for (let v = 0; v <= ymax + 1; v += step) grid.push(v);
  const ticks = [
    0,
    ...Array.from({length: 4}, (_, i) => Math.round(((i + 1) * n) / 5)),
    n,
  ];
  const kf = (v: number) =>
    v >= 1e6
      ? `${(v / 1e6).toLocaleString()}M`
      : `${(v / 1e3).toLocaleString()}k`;
  return (
    <div class="rq__gw" onMouseLeave={() => setTip(null)}>
      <svg
        viewBox={`0 0 ${GW} ${GH}`}
        role="img"
        aria-label="EXP per hour for each player"
        onMouseMove={e => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const k = Math.floor(
            ((((e.clientX - r.left) / r.width) * GW - L) / PW) * n,
          );
          setTip(k >= 0 && k < n ? k : null);
        }}
      >
        {g0 && g0.bestAt !== null && (
          <rect
            x={L + ((g0.bestAt - m0) / n) * PW}
            y={T}
            width={(10 / n) * PW}
            height={PH}
            fill="#1e2a6b"
            opacity={0.85}
          />
        )}
        {grid.map(v => (
          <g key={v}>
            <line x1={L} x2={GW - 8} y1={Y(v)} y2={Y(v)} stroke="#2e2e2e" />
            <text x={L - 6} y={Y(v) + 4} text-anchor="end">
              {kf(v)}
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
        {ticks.map(t => (
          <text
            key={t}
            x={Math.min(L + (t / n) * PW, GW - 22)}
            y={GH - 6}
            text-anchor="middle"
          >
            {clock(t)}
          </text>
        ))}
        {ss.map((s, i) => {
          const on =
            !sel ||
            (sel.t === 'p' ? sel.v === s.slug : g0!.who.includes(s.slug));
          return (
            <path
              key={s.slug}
              d={path(series[i])}
              fill="none"
              stroke={col.get(s.slug)}
              stroke-width={sel?.t === 'p' && on ? 2.6 : 1.7}
              opacity={on ? 0.95 : 0.12}
              stroke-linejoin="round"
            />
          );
        })}
        {gline && (
          <path
            d={path(gline)}
            fill="none"
            stroke="#ffd400"
            stroke-width={2.6}
          />
        )}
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
      {tip !== null && (
        <div class="rq__tip" style={{left: `${(X(tip) / GW) * 100}%`}}>
          <b>{clock(tip)}</b>
          {ss.map(s => {
            const a = at(s, tip);
            return (
              <div key={s.slug}>
                <span style={{color: col.get(s.slug)}}>{s.ign}</span>{' '}
                {a === null ? (
                  <span class="muted">not tracking</span>
                ) : !a.map ? (
                  <span class="muted">town</span>
                ) : (
                  <>
                    {fmtFull((a.exp ?? 0) * perHr)}
                    <span class="muted">{` · ${mapById(a.map)?.name ?? ''}`}</span>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
