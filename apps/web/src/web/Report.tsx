// A session's report: party.quest/s/<id>. Anyone with the link can open it, signed in or not.

import type { ExpRecord } from '@tq/protocol';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { api } from '../lib/api';
import { toast } from '../lib/store';
import { copyText, reportLink } from '../lib/copy';
import { fmtExp, fmtMin, fmtRate } from '../ui/exp';
import { Button } from '../ui/kit';
import { MapSelect, NO_PARSE_WHY, ParseNum } from '../ui/maps';

export interface Report {
  ign: string | null; startedAt: number; endedAt: number; act: number; g: number; gainedPct: number;
  fromLv: number; toLv: number; deaths: number; place: string; avg: number | null; best: number | null; rec: ExpRecord;
  map: string | null; mapName: string | null; mine?: boolean; why: 'map' | 'short' | 'few' | null;
  parse: { p: number | null; n: number; lvP: number | null; lvN: number; lv: number } | null;
}


/** The whole minutes to chart: the last one is cut short when the session ends, so it's left off. */
function minutes(r: Report): Array<number | null> {
  const mn = r.rec.mn;
  return mn.length > 1 ? mn.slice(0, -1) : mn;
}

/** The best stretch of `w` minutes, as EXP/hr, and where it starts. */
export function bestStretch(mn: Array<number | null>, w = 10): { at: number; rate: number } | null {
  if (mn.length < w) return null;
  let sum = 0, best = -1, at = 0;
  for (let i = 0; i < mn.length; i++) {
    sum += mn[i] ?? 0;
    if (i >= w) sum -= mn[i - w] ?? 0;
    if (i >= w - 1 && sum > best) { best = sum; at = i - w + 1; }
  }
  return { at, rate: (best / w) * 60 };
}

/** Where the session was, in order: a room's name, or on your own. */
function stretches(r: Report, n: number) {
  const pl = (r.rec.pl.length ? r.rec.pl : [[0, r.place] as [number, string]])
    .filter(([, name], i, all) => i === 0 || all[i - 1][1] !== name); // a short visit folded away: one stretch
  return pl.map(([a, name], i) => {
    const b = Math.min(n, i + 1 < pl.length ? pl[i + 1][0] : n);
    const v = r.rec.mn.slice(a, b);
    const g = v.reduce<number>((s, x) => s + (x ?? 0), 0);
    const live = v.filter((x) => x !== null).length;
    return { name: name || 'On your own', a, b, rate: live ? (g / live) * 60 : null };
  }).filter((s) => s.b > s.a);
}

const mm = (m: number) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`);

export function ReportPage({ id }: { id: string }) {
  const [r, setR] = useState<Report | null | undefined>(undefined);
  const load = () => api<Report>(`/api/s/${id}`).then(setR, () => setR(null));
  useEffect(() => { void load(); }, [id]);
  useEffect(() => { if (r) document.title = `${r.ign ?? 'A'}’s session · party.quest`; }, [r]);
  if (r === undefined) return <div class="page page--site"><p class="muted">Loading the report…</p></div>;
  if (r === null) return (
    <div class="page page--site rp">
      <h1 class="ph__h1">Report not found</h1>
      <p class="ph__lead">This link doesn’t match a saved session. It may have been mistyped, or it’s more than a year old.</p>
    </div>
  );
  return <ReportBody r={r} id={id} reload={load} />;
}

function ReportBody({ r, id, reload }: { r: Report; id: string; reload: () => void }) {
  const mn = useMemo(() => minutes(r), [r]);
  const best10 = useMemo(() => bestStretch(mn), [mn]);
  const parts = useMemo(() => stretches(r, r.rec.mn.length), [r]);
  const mins = Math.max(1, Math.round(r.act / 60_000));
  const where = parts.length === 1 ? parts[0].name : `${parts.length} stops`;
  const date = new Date(r.startedAt).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  const time = new Date(r.startedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const lv = r.fromLv === r.toLv ? `Lv ${r.toLv}` : `Lv ${r.fromLv} → ${r.toLv}`;
  const levels = r.toLv - r.fromLv;
  const copy = async () => toast((await copyText(reportLink(id))) ? 'Link copied: paste it anywhere' : `Couldn’t copy. The link is ${reportLink(id)}`);
  const chat = async () => {
    const line = `${r.ign ?? 'My'} session: +${fmtExp(r.g)} EXP (+${r.gainedPct.toFixed(1)}%) in ${fmtMin(mins)}${r.avg ? ` · ${fmtRate(r.avg)}` : ''} · ${reportLink(id).replace(/^https?:\/\//, '')}`;
    toast((await copyText(line)) ? 'Copied for chat' : 'Couldn’t copy');
  };
  return (
    <div class="page page--site rp">
      <div class="rp__head">
        <div class="rp__crumb">party.quest › {r.ign ? <a href={`/p/${encodeURIComponent(r.ign)}`}>{r.ign}</a> : <b>Player</b>} › Sessions{r.map && r.mapName ? <> › <a href={`/m/${r.map}`}>{r.mapName}</a></> : null}</div>
        <div class="rp__row">
          <div class="rp__titles">
            <h1 class="rp__h1">{r.ign ? <>{r.ign}’s session{r.map && r.mapName ? <> at <a class="rp__map" href={`/m/${r.map}`}>{r.mapName}</a></> : parts.length === 1 && parts[0].name !== 'On your own' ? <> at <em>{parts[0].name}</em></> : null}</> : 'Session report'}</h1>
            <div class="rp__meta">{`${date}, ${time} · ${mm(mins)} · ${lv}${parts.length > 1 ? ` · ${where}` : ''}`}</div>
          </div>
          {r.parse?.p != null ? (
            <div class="rp__parse" title="How this session’s average ranks against every session on this map">
              <a href={`/m/${r.map}`}><ParseNum p={r.parse.p} /></a>
              <span><a href={`/m/${r.map}`}>parse on this map</a><br />{`${r.parse.n} other session${r.parse.n === 1 ? '' : 's'}`}{r.parse.lvP !== null && <>{' · '}<a href={`/m/${r.map}?lv=${r.parse.lv}`}>{`Lv ${r.parse.lv}–${r.parse.lv + 4}: `}<ParseNum p={r.parse.lvP} /></a></>}</span>
            </div>
          ) : r.why && (
            <div class="rp__parse rp__parse--none">
              <b class="pq pq--none">–</b>
              <span>{`No parse: ${NO_PARSE_WHY[r.why]}.`}{r.why === 'few' && r.parse ? ` ${r.parse.n} so far.` : ''}
                {r.why === 'map' && r.mine && <><br /><MapSelect class="rp__pick" label="Pick this session’s map" none="Pick the map now…" value="" onChange={(m) => { if (m) void api(`/api/s/${id}/map`, { method: 'POST', json: { map: m } }).then(() => { toast('Map added: this session counts now'); reload(); }, () => toast('Couldn’t set the map')); }} /></>}
              </span>
            </div>
          )}
          <div class="rp__acts">
            <Button icon="copy" onClick={copy}>Copy link</Button>
            <Button kind="outlined" onClick={chat}>Copy for chat</Button>
          </div>
        </div>
        {parts.length > 1 && (
          <div class="rp__parts">
            {parts.map((p) => (
              <div class="rp__part" key={p.a}>
                <span class="rp__pn">{p.name}</span>
                <span class="rp__pt">{`${mm(p.a)}–${mm(p.b)} · ${p.b - p.a} min`}</span>
                <span class="rp__pb"><i style={{ width: `${((p.b - p.a) / r.rec.mn.length) * 100}%` }} /></span>
                <span class="rp__pr">{p.rate ? fmtRate(p.rate) : '—'}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div class="rp__tiles">
        <div class="rp__k"><i>EXP gained</i><b>{`+${fmtExp(r.g)}`}</b><s>{`+${r.gainedPct.toFixed(1)}% of a level`}</s></div>
        <div class="rp__k"><i>Average</i><b>{r.avg ? fmtExp(r.avg) : '—'}</b><s>EXP/hr, pauses left out</s></div>
        <div class="rp__k"><i>Best 10 minutes</i><b>{best10 ? fmtExp(best10.rate) : r.best ? fmtExp(r.best) : '—'}</b><s>{best10 ? `EXP/hr, from ${mm(best10.at)}` : 'EXP/hr'}</s></div>
        <div class="rp__k"><i>Levels</i><b>{levels > 0 ? `+${levels}` : '0'}</b><s>{lv}</s></div>
        <div class="rp__k"><i>Time</i><b>{mm(mins)}</b><s>{r.deaths ? `${r.deaths} death${r.deaths === 1 ? '' : 's'}` : 'No deaths'}</s></div>
      </div>
      <div class="rp__box">
        <h2 class="rp__h2">EXP/hr, minute by minute</h2>
        <span class="rp__sub">Gold: above your average · grey: below · red: under half</span>
        <MinuteChart mn={mn} avg={r.avg} marks={r.rec.sm} cuts={parts.slice(1).map((p) => p.a)} />
      </div>
      <p class="rp__foot">{r.map ? 'Tracked with the party.quest overlay. The parse compares this session’s average EXP/hr with every session of 10 minutes or more on this map (100 is the fastest); the level one, only with players within the same 5 levels.' : 'Tracked with the party.quest overlay. Pick a map under “Training at” on your overlay to get a parse.'}</p>
    </div>
  );
}

const W = 1000, H = 220;
function MinuteChart({ mn, avg, marks, cuts }: { mn: Array<number | null>; avg: number | null; marks: Array<[number, 'd' | 'l']>; cuts: number[] }) {
  const rates = mn.map((x) => (x === null ? null : x * 60));
  const top = Math.max(1, ...rates.map((x) => x ?? 0), avg ?? 0) * 1.08;
  const n = Math.max(1, rates.length);
  const bw = W / n;
  const y = (v: number) => H - (v / top) * H;
  const [tip, setTip] = useState<number | null>(null);
  if (!rates.length) return <p class="muted small">Not enough minutes for a graph.</p>;
  const ticks = [...new Set(n <= 30 ? [0, Math.floor(n / 2), n] : [0, Math.round(n / 4), Math.round(n / 2), Math.round((3 * n) / 4), n])];
  return (
    <div class="rp__chart" onMouseLeave={() => setTip(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="EXP per hour for each minute of the session">
        {cuts.map((c) => <line key={`c${c}`} class="rp__cut" x1={c * bw} x2={c * bw} y1={0} y2={H} />)}
        {rates.map((v, i) => {
          if (v === null) return null;
          const c = avg && v >= avg ? 'up' : avg && v < avg / 2 ? 'low' : 'dn';
          const h = Math.max(2, H - y(v));
          return <rect key={i} class={`rp__bar rp__bar--${c}${tip === i ? ' on' : ''}`} x={i * bw + bw * 0.12} width={Math.max(1, bw * 0.76)} y={H - h} height={h} onMouseEnter={() => setTip(i)} />;
        })}
        {avg ? <line class="rp__avg" x1={0} x2={W} y1={y(avg)} y2={y(avg)} /> : null}
      </svg>
      <div class="rp__marks">
        {marks.filter(([i]) => i < n).map(([i, k], j) => <span key={j} class={`rp__mk rp__mk--${k}`} style={{ left: `${((i + 0.5) / n) * 100}%` }} title={k === 'd' ? `Died at ${mm(i)}` : `Level up at ${mm(i)}`}>{k === 'd' ? '✕' : '▲'}</span>)}
      </div>
      <div class="rp__ticks">{ticks.map((t) => <span key={t} style={{ left: `${(t / n) * 100}%` }}>{mm(t)}</span>)}</div>
      {tip !== null && rates[tip] !== null && (
        <div class="rp__tip" style={{ left: `${((tip + 0.5) / n) * 100}%` }}>{`${mm(tip)}: ${fmtRate(rates[tip]!)}`}</div>
      )}
      {avg ? <span class="rp__avgl" style={{ top: `${(y(avg) / H) * 100}%` }}>{`avg ${fmtExp(avg)}`}</span> : null}
    </div>
  );
}
