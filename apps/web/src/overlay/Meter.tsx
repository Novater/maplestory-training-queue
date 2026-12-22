import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import type { ExpView } from '@tq/protocol';
import { api } from '../lib/api';
import { expRows, toast } from '../lib/store';
import { BarGraph, fmtExp, fmtMin, fmtRate, pctText } from '../ui/exp';

// The party EXP meter, after WoW's damage meters: ranked bars, modes, segments, copy for chat.

export type MeterMode = 'rate' | 'gain' | 'ttl' | 'deaths';
export type MeterSeg = '15m' | 'ses' | 'today';
const load = <T extends string>(k: string, ok: readonly T[], d: T): T => { try { const v = localStorage.getItem(k) as T | null; return v && ok.includes(v) ? v : d; } catch { return d; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
export const meterMode = signal<MeterMode>(load('tq.meter.mode', ['rate', 'gain', 'ttl', 'deaths'] as const, 'rate'));
export const meterSeg = signal<MeterSeg>(load('tq.meter.seg', ['15m', 'ses', 'today'] as const, 'ses'));
export const setMode = (m: MeterMode) => { meterMode.value = m; save('tq.meter.mode', m); };
export const setSeg = (g: MeterSeg) => { meterSeg.value = g; save('tq.meter.seg', g); };
const MODES: Array<[MeterMode, string]> = [['rate', 'EXP/hr'], ['gain', 'EXP gained'], ['ttl', 'Time to level'], ['deaths', 'Deaths']];
const SEGS: Array<[MeterSeg, string]> = [['15m', '15m'], ['ses', 'Session'], ['today', 'Today']];

/** Each person's colour on the meter: yours is pink, the rest from a fixed set by name. */
const HUES = ['#e6b400', '#5aa0d8', '#8fbf4a', '#b07ad8', '#e8894a', '#4fb3a6', '#d86a6a', '#7f93c9'];
export const personColour = (ign: string, you?: boolean) => {
  if (you) return '#e0679f';
  let h = 0;
  for (const c of ign) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
};

/** Today's finished sessions per person in this room (keyed by entry id), refreshed while shown. */
const today = signal<{ qid: string; at: number; rows: Record<string, { g: number; act: number; d: number; n: number }> } | null>(null);
export function useToday(qid: string, on: boolean) {
  useEffect(() => {
    if (!on) return;
    let dead = false;
    const get = () => {
      const mid = new Date(); mid.setHours(0, 0, 0, 0);
      api<{ today: Record<string, { g: number; act: number; d: number; n: number }> }>(`/api/queues/${qid}/today?since=${mid.getTime()}`)
        .then((r) => { if (!dead) today.value = { qid, at: Date.now(), rows: r.today }; }, () => {});
    };
    if (!today.value || today.value.qid !== qid || Date.now() - today.value.at > 60_000) get();
    const t = setInterval(get, 60_000);
    return () => { dead = true; clearInterval(t); };
  }, [qid, on]);
}

export interface MeterPerson { eid: string; ign: string; host?: boolean; you?: boolean }
export interface MeterRow extends MeterPerson { r?: ExpView; sharing: boolean; key: number; fill: number; v: string; rate: string; pc: string; chat: string }

/** The numbers for one person in a segment. */
function segOf(r: ExpView | undefined, eid: string, seg: MeterSeg) {
  const s = r?.ses;
  if (!r || !s) return null;
  if (seg === '15m') return { g: s.g15, rate: s.r15, d: s.d15 };
  if (seg === 'ses') return { g: s.g, rate: s.avg ?? r.rate, d: s.d };
  const t = today.value?.rows[eid];
  const act = (t?.act ?? 0) + (s.avg ? (s.g / s.avg) * 3_600_000 : 0);
  const g = (t?.g ?? 0) + s.g;
  return { g, rate: act >= 60_000 ? Math.round((g / act) * 3_600_000) : s.avg ?? r.rate, d: (t?.d ?? 0) + s.d };
}

/** Ranked rows for the meter (and the collapsed bar). People not sharing go last. */
export function meterRows(people: MeterPerson[], mode = meterMode.value, seg = meterSeg.value): MeterRow[] {
  const rows = expRows.value;
  const xs = people.map((p) => {
    const r = rows[p.eid] ?? undefined;
    const n = segOf(r, p.eid, seg);
    return { p, r, n };
  });
  const totalG = xs.reduce((a, x) => a + (x.n?.g ?? 0), 0);
  const share = (g: number) => (totalG > 0 ? `${Math.round((g / totalG) * 100)}%` : '');
  let out: MeterRow[] = xs.map(({ p, r, n }) => {
    const base = { ...p, r, sharing: !!n, key: -1, fill: 0, v: '—', rate: r ? '' : 'not sharing', pc: '', chat: '' };
    if (!n || !r) return base;
    if (mode === 'rate') return { ...base, key: n.rate ?? 0, v: `+${fmtExp(n.g)}`, rate: n.rate === null ? '…' : `${fmtExp(n.rate)}/hr`, pc: share(n.g), chat: n.rate === null ? '…' : fmtExp(n.rate) };
    if (mode === 'gain') return { ...base, key: n.g, v: `+${fmtExp(n.g)}`, rate: seg === 'ses' && r.ses ? `+${r.ses.gainedPct.toFixed(1)}%` : n.rate === null ? '…' : `${fmtExp(n.rate)}/hr`, pc: share(n.g), chat: `+${fmtExp(n.g)}` };
    if (mode === 'ttl') return { ...base, key: r.eta === null ? -1 : 1e9 - r.eta, fill: r.pct / 10000, v: r.eta === null ? '—' : fmtMin(r.eta), rate: `Lv ${r.lv}`, pc: `${Math.floor(r.pct / 100)}%`, chat: r.eta === null ? '—' : fmtMin(r.eta) };
    return { ...base, key: n.d, v: `${n.d} ✕`, rate: seg === 'ses' && r.ses?.dl ? `−${r.ses.dl.toFixed(1)}%` : '', chat: `${n.d}✕` };
  });
  out = out.sort((a, b) => Number(b.sharing) - Number(a.sharing) || b.key - a.key);
  if (mode !== 'ttl') {
    const top = Math.max(...out.map((x) => x.key), 0);
    out = out.map((x) => ({ ...x, fill: x.sharing && top > 0 ? Math.max(0, x.key) / top : 0 }));
  }
  return out;
}

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back */ }
  try {
    const t = document.createElement('textarea');
    t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  } catch { return false; }
}

/** One short line for game chat (it sends one line and cuts long ones). */
export function chatLine(rows: MeterRow[], who: 'top3' | 'all' | 'me', place: string): string {
  const mode = meterMode.value, seg = meterSeg.value;
  const ml = MODES.find(([k]) => k === mode)![1];
  const me = rows.find((r) => r.you);
  if (who === 'me' && me?.r) {
    const r = me.r;
    return `${me.ign}: ${r.rate === null ? '' : `${fmtExp(r.rate)}/hr · `}${r.eta ? `Lv ${r.lv + 1} in ${fmtMin(r.eta)}` : `Lv ${r.lv} ${pctText(r.pct)}`}${r.ses ? ` · +${fmtExp(r.ses.g)} this session` : ''}`;
  }
  const sl = mode === 'ttl' ? '' : seg === '15m' ? ' last 15m' : seg === 'today' ? ' today' : '';
  const head = `[Maya's House] ${place}${sl} ${ml}:`;
  const list = rows.filter((r) => r.sharing).slice(0, who === 'top3' ? 3 : 99);
  let line = head;
  list.forEach((r, i) => {
    const bit = ` ${i + 1}. ${r.ign} ${r.chat}`;
    if ((line + bit).length <= 100 || i === 0) line += bit;
  });
  return line;
}

function CopyForChat({ rows, place, onClose }: { rows: MeterRow[]; place: string; onClose: () => void }) {
  const [who, setWho] = useState<'top3' | 'all' | 'me'>('top3');
  const line = chatLine(rows, who, place);
  return (
    <div class="mt-pop" role="dialog" aria-label="Copy for game chat">
      <b>Copy the meter for game chat</b>
      <span class="mt-pop__opts" role="radiogroup">
        {([['top3', 'Top 3'], ['all', 'Everyone'], ['me', 'Just me']] as const).filter(([k]) => k !== 'me' || rows.some((r) => r.you && r.sharing)).map(([k, l]) => (
          <label key={k} class="mt-opt"><input type="radio" name="mt-who" checked={who === k} onChange={() => setWho(k)} />{l}</label>
        ))}
      </span>
      <div class="mt-chat">{line}</div>
      <span class="brow">
        <button class="b b--acc" type="button" onClick={async () => { const ok = await copyText(line); onClose(); toast(ok ? 'Copied. In game: Enter, Ctrl+V, Enter.' : 'Couldn’t copy: select the text and copy it'); }}>Copy</button>
        <button class="b b--out" type="button" onClick={onClose}>Cancel</button>
      </span>
    </div>
  );
}

/** A player's card: their per-minute bars and session numbers (the meter's "breakdown"). */
function PlayerCard({ row }: { row: MeterRow }) {
  const r = row.r;
  if (!r) return <div class="mt-card"><span class="small muted">{`${row.ign} isn’t sharing EXP.`}</span></div>;
  const g = row.you ? r.me : r.graph;
  return (
    <div class="mt-card">
      <span class="mt-card__top"><span class="lvb" style={{ background: personColour(row.ign, row.you) }}>{`Lv ${r.lv}`}</span><b>{pctText(r.pct)}</b><span>{r.rate === null ? 'measuring…' : fmtRate(r.rate)}</span>{r.eta ? <span class="mt-card__ttl">{`Lv ${r.lv + 1} in ${fmtMin(r.eta)}`}</span> : null}</span>
      {g ? <BarGraph m={{ ...g, avg: r.ses?.avg ?? null }} h={44} /> : null}
      {r.ses && <span class="mt-card__foot"><span>{`+${fmtExp(r.ses.g)} this session`}</span>{r.ses.avg ? <span>{`avg ${fmtExp(r.ses.avg)}/hr`}</span> : null}{r.ses.d ? <span>{`${r.ses.d} ✕`}</span> : null}</span>}
    </div>
  );
}

/**
 * The room's people as a meter: ranked bars against the top person, then the numbers. Tap a
 * name for their card; `menu` adds the host's ⋯ for someone.
 */
export function Meter({ qid, place, people, menu, under, away }: { qid: string; place: string; people: MeterPerson[]; menu?: (eid: string) => preact.ComponentChildren; under?: (eid: string) => preact.ComponentChildren; away?: string[] }) {
  const mode = meterMode.value, seg = meterSeg.value;
  useToday(qid, seg === 'today' && mode !== 'ttl');
  const rows = meterRows(people, mode, seg);
  const [open, setOpen] = useState<string | null>(null);
  const [copy, setCopy] = useState(false);
  const party = rows.reduce((a, r) => a + (r.sharing ? Number(segOf(r.r, r.eid, seg)?.g ?? 0) : 0), 0);
  let rank = 0;
  return (
    <div class="mt">
      <div class="mt-bar">
        {mode !== 'ttl' && (
          <span class="mt-tabs" role="group" aria-label="Time range">
            {SEGS.map(([k, l]) => <button key={k} type="button" class={seg === k ? 'on' : ''} aria-pressed={seg === k} onClick={() => setSeg(k)}>{l}</button>)}
          </span>
        )}
        <select class="mt-mode" aria-label="What the meter ranks" value={mode} onChange={(e) => setMode((e.target as HTMLSelectElement).value as MeterMode)}>
          {MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <button class="mt-copy" type="button" title="Copy the meter as one line for game chat" aria-expanded={copy} onClick={() => setCopy(!copy)}>⧉ Copy</button>
      </div>
      {copy && <CopyForChat rows={rows} place={place} onClose={() => setCopy(false)} />}
      {rows.map((x) => {
        if (x.sharing) rank++;
        return (
          <div key={x.eid}>
            <div class={`mt-row${x.you ? ' mt-row--me' : ''}${x.sharing ? '' : ' mt-row--off'}`}>
              <span class="mt-fill" style={{ width: `${Math.round(x.fill * 100)}%`, background: personColour(x.ign, x.you) }} aria-hidden="true" />
              <span class="mt-rk">{x.sharing ? rank : ''}</span>
              <button class="mt-nm" type="button" aria-expanded={open === x.eid} title={`${x.ign}: tap for their card`} onClick={() => setOpen(open === x.eid ? null : x.eid)}>
                {x.host && <span class="mt-host" aria-label="Host">★</span>}{x.ign}{x.you ? ' (you)' : ''}
              </button>
              <span class="mt-v">{x.v}</span>
              <span class="mt-r">{x.rate}</span>
              <span class="mt-pc">{x.pc}</span>
              {menu?.(x.eid)}
            </div>
            {under?.(x.eid)}
            {open === x.eid && <PlayerCard row={x} />}
          </div>
        );
      })}
      <div class="mt-foot">
        <span>{mode === 'ttl' ? 'Soonest first · bar = % into the level' : mode === 'deaths' ? 'Deaths, and EXP % lost' : `${SEGS.find(([k]) => k === seg)![1]}${party ? ` · party +${fmtExp(party)}` : ''}`}</span>
        {away?.length ? <span>{`Away · ${away.join(', ')} (not counted)`}</span> : null}
      </div>
    </div>
  );
}
