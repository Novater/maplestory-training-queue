import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import type { ExpView } from '@tq/protocol';
import { expRows, toast } from '../lib/store';
import { BarGraph, expStatus, fmtExp, fmtMin, fmtRate, pctText } from '../ui/exp';

// A room's people, each with their own EXP bar: how far into the level they are, with what
// they gained this session shown brighter from a tick where they started. Sorting is optional.

export type RoomSort = 'joined' | 'rate' | 'ttl' | 'gain';
const SORTS: Array<[RoomSort, string]> = [['joined', 'Joined'], ['rate', 'EXP/hr'], ['ttl', 'Next level soonest'], ['gain', 'EXP this session']];
const loadSort = (): RoomSort => { try { const v = localStorage.getItem('tq.room.sort') as RoomSort | null; return v && SORTS.some(([k]) => k === v) ? v : 'joined'; } catch { return 'joined'; } };
export const roomSort = signal<RoomSort>(loadSort());
const setSort = (v: RoomSort) => { roomSort.value = v; try { localStorage.setItem('tq.room.sort', v); } catch { /* private mode */ } };

/** Each person's colour (their card's level chip): yours is pink. */
const HUES = ['#c99a00', '#5aa0d8', '#7fae3a', '#b07ad8', '#e8894a', '#4fb3a6', '#d86a6a', '#7f93c9'];
export const personColour = (ign: string, you?: boolean) => {
  if (you) return '#e0679f';
  let h = 0;
  for (const c of ign) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
};

export interface RoomPerson { eid: string; ign: string; host?: boolean; you?: boolean }
export interface RoomRow extends RoomPerson { r?: ExpView; sharing: boolean; now: number; start: number; levelled: boolean }

/** The bar's numbers: % into the level now, and where this session started on it (0 after a level-up). */
function barOf(r: ExpView) {
  const now = r.pct / 100;
  const s = r.ses;
  // A server that doesn't say where the session started (an older version still running the
  // room) mustn't blank the bar: then the whole bar shows as before this session.
  const known = !!s && Number.isFinite(s.fromPct) && Number.isFinite(s.fromLv);
  const levelled = known && s!.fromLv < r.lv;
  const start = !known ? now : levelled ? 0 : Math.min(now, s!.fromPct / 100);
  return { now, start, levelled };
}

/** The room's rows: you first and then who joined first, unless another sort is picked. */
export function roomRows(people: RoomPerson[], sort = roomSort.value): RoomRow[] {
  const rows = expRows.value;
  const out = people.map((p) => {
    const r = rows[p.eid] ?? undefined;
    return r ? { ...p, r, sharing: true, ...barOf(r) } : { ...p, sharing: false, now: 0, start: 0, levelled: false };
  });
  const youFirst = (a: RoomRow, b: RoomRow) => Number(!!b.you) - Number(!!a.you);
  if (sort === 'joined') return out.sort(youFirst);
  const key = (x: RoomRow) => !x.r ? -Infinity : sort === 'rate' ? x.r.rate ?? 0 : sort === 'gain' ? x.r.ses?.g ?? 0 : x.r.eta === null ? -Infinity : -x.r.eta;
  return out.sort((a, b) => key(b) - key(a));
}

/** A level's EXP bar: dull gold up to where the session started, bright gold for what's been earned since. */
export function LevelBar({ start, now, label }: { start: number; now: number; label: string }) {
  return (
    <span class="lvbar" role="img" aria-label={`EXP ${label}${start < now ? `, from ${start.toFixed(1)}% this session` : ''}`}>
      <span class="lvbar__old" style={{ width: `${start}%` }} />
      <span class="lvbar__new" style={{ left: `${start}%`, width: `${Math.max(0, now - start)}%` }} />
      {start > 0 && start < now && <span class="lvbar__tick" style={{ left: `${start}%` }} />}
      <span class="lvbar__pct">{label}</span>
    </span>
  );
}

function rateText(r: ExpView) {
  if (r.held) return 'paused';
  if (r.st !== 'live') return 'away';
  if (r.idle) return `idle ${r.idle}m`;
  return r.rate === null ? 'measuring…' : fmtRate(r.rate);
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

/** One short line for game chat, ranked by EXP/hr whatever the sort (chat sends one line and cuts long ones). */
export function chatLine(rows: RoomRow[], who: 'top3' | 'all' | 'me', place: string): string {
  const me = rows.find((r) => r.you);
  if (who === 'me' && me?.r) {
    const r = me.r;
    return `${me.ign}: ${r.rate === null ? '' : `${fmtExp(r.rate)}/hr · `}${r.eta ? `Lv ${r.lv + 1} in ${fmtMin(r.eta)}` : `Lv ${r.lv} ${pctText(r.pct)}`}${r.ses ? ` · +${fmtExp(r.ses.g)} this session` : ''}`;
  }
  const list = rows.filter((r) => r.r && r.r.rate !== null).sort((a, b) => (b.r!.rate ?? 0) - (a.r!.rate ?? 0)).slice(0, who === 'top3' ? 3 : 99);
  let line = `[Maya's House] ${place} EXP/hr:`;
  list.forEach((r, i) => {
    const bit = ` ${i + 1}. ${r.ign} ${fmtExp(r.r!.rate!)}`;
    if ((line + bit).length <= 100 || i === 0) line += bit;
  });
  return line;
}

function CopyForChat({ rows, place, onClose }: { rows: RoomRow[]; place: string; onClose: () => void }) {
  const [who, setWho] = useState<'top3' | 'all' | 'me'>('top3');
  const line = chatLine(rows, who, place);
  return (
    <div class="mt-pop" role="dialog" aria-label="Copy for game chat">
      <b>Copy for game chat</b>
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

/** A player's card: their per-minute bars and session numbers, deaths included. */
function PlayerCard({ row }: { row: RoomRow }) {
  const r = row.r;
  if (!r) return <div class="mt-card"><span class="small muted">{`${row.ign} isn’t sharing EXP.`}</span></div>;
  const g = row.you ? r.me : r.graph;
  return (
    <div class="mt-card">
      <span class="mt-card__top"><span class="lvb" style={{ background: personColour(row.ign, row.you) }}>{`Lv ${r.lv}`}</span><b>{pctText(r.pct)}</b><span>{rateText(r)}</span>{r.eta ? <span class="mt-card__ttl">{`Lv ${r.lv + 1} in ${fmtMin(r.eta)}`}</span> : null}</span>
      {g ? <BarGraph m={{ ...g, avg: r.ses?.avg ?? null }} h={44} /> : null}
      {r.ses && <span class="mt-card__foot"><span>{`+${fmtExp(r.ses.g)} this session`}</span>{r.ses.avg ? <span>{`avg ${fmtExp(r.ses.avg)}/hr`}</span> : null}<span>{r.ses.d ? `${r.ses.d} ✕ (−${r.ses.dl.toFixed(1)}%)` : 'no deaths'}</span></span>}
    </div>
  );
}

/** One person: name, level, EXP/hr; their EXP bar and time to level; what they got this session. */
function Row({ x, open, onOpen, menu }: { x: RoomRow; open: boolean; onOpen: () => void; menu?: preact.ComponentChildren }) {
  const r = x.r;
  const st = r ? expStatus(r) : null;
  return (
    <div class={`lr${x.you ? ' lr--me' : ''}${r ? '' : ' lr--off'}`}>
      <span class="lr__top">
        <span class={`mg__dot mg__dot--${st?.k ?? 'off'}`} role="img" aria-label={st?.label ?? 'Not sharing EXP'} />
        {x.host && <span class="mt-host" aria-label="Host">★</span>}
        <button class="lr__nm" type="button" aria-expanded={open} title={`${x.ign}: tap for their card`} onClick={onOpen}>{x.ign}{x.you ? ' (you)' : ''}</button>
        {r && <span class="lr__lv">{`Lv ${r.lv}`}</span>}
        {r && <span class="lr__rate">{rateText(r)}</span>}
        {menu}
      </span>
      {r ? <>
        <span class="lr__bot"><LevelBar start={x.start} now={x.now} label={pctText(r.pct)} /><span class="lr__ttl">{r.held ? '' : r.eta ? `Lv ${r.lv + 1} in ${fmtMin(r.eta)}` : ''}</span></span>
        {r.ses && <span class="lr__sub"><b>{`+${fmtExp(r.ses.g)}`}</b>{' this session'}{x.levelled ? ` · ★ Lv ${r.ses.fromLv} → ${r.lv}` : Number.isFinite(r.ses.fromPct) && r.ses.fromPct < r.pct ? ` · from ${(r.ses.fromPct / 100).toFixed(1)}%` : ''}</span>}
      </> : <span class="lr__sub">not sharing EXP</span>}
    </div>
  );
}

/**
 * The room's people (who's here), each with their own EXP bar. The header folds them to names,
 * sorts (optional) and copies a line for game chat. `menu`/`under` add the host's ⋯ for someone.
 */
export function RoomPeople({ place, people, folded, onFold, chips, menu, under }: { place: string; people: RoomPerson[]; folded: boolean; onFold: () => void; chips: preact.ComponentChildren; menu?: (eid: string) => preact.ComponentChildren; under?: (eid: string) => preact.ComponentChildren }) {
  const rows = roomRows(people);
  const [open, setOpen] = useState<string | null>(null);
  const [copy, setCopy] = useState(false);
  return (
    <div class="mt">
      <div class="mt-bar">
        <button class="here-fold here-fold--in" type="button" aria-expanded={!folded} title={folded ? 'Show everyone' : 'Fold to names'} onClick={onFold}>
          <span class="away-sec__chev" aria-hidden="true">{folded ? '▸' : '▾'}</span>{`${people.length} here`}
        </button>
        <select class="mt-mode" aria-label="Sort" value={roomSort.value} onChange={(e) => setSort((e.target as HTMLSelectElement).value as RoomSort)}>
          {SORTS.map(([k, l]) => <option key={k} value={k}>{`Sort: ${l}`}</option>)}
        </select>
        <button class="mt-copy" type="button" title="Copy a line for game chat" aria-expanded={copy} onClick={() => setCopy(!copy)}>⧉ Copy</button>
      </div>
      {copy && <CopyForChat rows={rows} place={place} onClose={() => setCopy(false)} />}
      {folded ? chips : rows.map((x) => (
        <div key={x.eid}>
          <Row x={x} open={open === x.eid} onOpen={() => setOpen(open === x.eid ? null : x.eid)} menu={menu?.(x.eid)} />
          {under?.(x.eid)}
          {open === x.eid && <PlayerCard row={x} />}
        </div>
      ))}
    </div>
  );
}
