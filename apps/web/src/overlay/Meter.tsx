import { copyText, playerLink } from '../lib/copy';
import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ExpView } from '@tq/protocol';
import { expRows, toast } from '../lib/store';
import { BarGraph, expStatus, fmtExp, fmtMin, fmtRate, pctText } from '../ui/exp';
import { Roll, useSlide } from '../ui/live';
import { mapName } from '../ui/maps';

// A room's people, each with their own EXP bar: how far into the level they are, with what
// they gained this session shown brighter from a tick where they started. Sorting is optional.

export type RoomSort = 'joined' | 'rate' | 'avg' | 'ttl' | 'gain';
const SORTS: Array<[RoomSort, string]> = [['joined', 'Joined'], ['rate', 'EXP/hr now'], ['avg', 'Session average'], ['ttl', 'Next level soonest'], ['gain', 'EXP this session']];
const loadSort = (): RoomSort => { try { const v = localStorage.getItem('tq.room.sort') as RoomSort | null; return v && SORTS.some(([k]) => k === v) ? v : 'rate'; } catch { return 'rate'; } };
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
  const key = (x: RoomRow) => !x.r ? -Infinity : sort === 'rate' ? x.r.now ?? 0 : sort === 'avg' ? x.r.ses?.avg ?? 0 : sort === 'gain' ? x.r.ses?.g ?? 0 : x.r.eta === null ? -Infinity : -x.r.eta;
  return out.sort((a, b) => key(b) - key(a));
}

/**
 * The rows under a heading per map: yours first, then the busiest; town (or no map) and people not
 * sharing last. Each map keeps the chosen sort inside it.
 */
export function byMap(rows: RoomRow[]): Array<{ key: string; name: string; rows: RoomRow[] }> {
  const groups = new Map<string, RoomRow[]>();
  for (const x of rows) {
    const k = !x.r ? '~off' : x.r.map ?? '';
    groups.set(k, [...(groups.get(k) ?? []), x]);
  }
  const mine = rows.find((x) => x.you)?.r?.map ?? null;
  const rank = (k: string) => (k === '~off' ? 3 : k === '' ? 2 : k === mine ? 0 : 1);
  return [...groups.entries()]
    .sort(([a, ra], [b, rb]) => rank(a) - rank(b) || rb.length - ra.length)
    .map(([k, rs]) => ({ key: k, name: k === '~off' ? 'Not sharing EXP' : k === '' ? 'Town or no map' : mapName(k) || k, rows: rs }));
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
  return r.now == null ? 'measuring…' : fmtRate(r.now);
}

/** One short line for game chat, ranked by EXP/hr whatever the sort (chat sends one line and cuts long ones). */
export function chatLine(rows: RoomRow[], who: 'top3' | 'all' | 'me', place: string): string {
  const me = rows.find((r) => r.you);
  if (who === 'me' && me?.r) {
    const r = me.r;
    return `${me.ign}: ${r.now == null ? '' : `${fmtExp(r.now)}/hr · `}${r.eta ? `Lv ${r.lv + 1} in ${fmtMin(r.eta)}` : `Lv ${r.lv} ${pctText(r.pct)}`}${r.ses ? ` · +${fmtExp(r.ses.g)} this session` : ''}`;
  }
  const list = rows.filter((r) => r.r && r.r.now != null).sort((a, b) => (b.r!.now ?? 0) - (a.r!.now ?? 0)).slice(0, who === 'top3' ? 3 : 99);
  let line = `[party.quest] ${place} EXP/hr:`;
  list.forEach((r, i) => {
    const bit = ` ${i + 1}. ${r.ign} ${fmtExp(r.r!.now!)}`;
    if ((line + bit).length <= 100 || i === 0) line += bit;
  });
  return line;
}

type Who = 'top3' | 'all' | 'me';
const WHO: readonly (readonly [Who, string])[] = [['top3', 'Top 3'], ['all', 'Everyone'], ['me', 'Just me']];
const loadWho = (): Who => { try { const v = localStorage.getItem('tq.room.copy') as Who | null; return v && WHO.some(([k]) => k === v) ? v : 'top3'; } catch { return 'top3'; } };
const copyWho = signal<Who>(loadWho());

/** One click copies a line for game chat; ▾ picks who's in it (that copies too, and is remembered). */
function CopyForChat({ rows, place }: { rows: RoomRow[]; place: string }) {
  const [menu, setMenu] = useState(false);
  const canMe = rows.some((r) => r.you && r.sharing);
  const who: Who = copyWho.value === 'me' && !canMe ? 'top3' : copyWho.value;
  const go = async (w: Who) => {
    setMenu(false);
    if (w !== copyWho.value) { copyWho.value = w; try { localStorage.setItem('tq.room.copy', w); } catch { /* private mode */ } }
    const line = chatLine(rows, w, place);
    const ok = await copyText(line);
    toast(ok ? 'Copied. In game: Enter, Ctrl+V, Enter.' : `Couldn’t copy. Type it in: ${line}`);
  };
  const label = WHO.find(([k]) => k === who)![1];
  return (
    <span class="mt-cp">
      <button class="mt-copy" type="button" title={chatLine(rows, who, place)} onClick={() => go(who)}>{`⧉ Copy ${who === 'top3' ? 'top 3' : label.toLowerCase()}`}</button>
      <button class="mt-copy mt-copy__more" type="button" aria-label="Choose what to copy" aria-expanded={menu} onClick={() => setMenu(!menu)}>▾</button>
      {menu && <span class="mt-cp__menu" role="menu">
        {WHO.filter(([k]) => k !== 'me' || canMe).map(([k, l]) => (
          <button key={k} type="button" role="menuitem" class={k === who ? 'on' : ''} onClick={() => go(k)}>{l}</button>
        ))}
      </span>}
    </span>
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
      {g ? <BarGraph m={{ ...g, avg: r.ses?.avg ?? null }} h={56} /> : null}
      {r.ses && <span class="mt-card__foot"><span>{`+${fmtExp(r.ses.g)} this session`}</span>{r.ses.avg ? <span>{`avg ${fmtExp(r.ses.avg)}/hr`}</span> : null}<span>{r.ses.d ? `${r.ses.d} ✕ (−${r.ses.dl.toFixed(1)}%)` : 'no deaths'}</span></span>}
    </div>
  );
}

/** One person: name, level, EXP/hr; their EXP bar and time to level; what they got this session. */
/** Two good minutes in a row: last minute well over their session average, and the 3-minute rate too. */
const isHot = (r: ExpView) => r.st === 'live' && !r.idle && !r.held && !!r.now && !!r.ses?.avg && r.now > r.ses.avg * 1.25 && (r.rate ?? 0) > r.ses.avg * 1.1;

/** Your row shimmers for a few seconds on a big moment: a level-up or a new peak. */
function useCheer(r: ExpView | null | undefined, levelUp: boolean) {
  const [on, setOn] = useState(false);
  const best = useRef<number | null>(null);
  const peak = r?.me?.best ?? null;
  useEffect(() => {
    const was = best.current;
    best.current = peak;
    if (!levelUp && !(was && peak && peak > was)) return;
    setOn(true);
    const t = setTimeout(() => setOn(false), 4000);
    return () => clearTimeout(t);
  }, [peak, levelUp]);
  return on;
}

function Row({ x, open, onOpen, menu, passed, burst }: { x: RoomRow; open: boolean; onOpen: () => void; menu?: preact.ComponentChildren; passed?: boolean; burst?: boolean }) {
  const r = x.r;
  const st = r ? expStatus(r) : null;
  const tag = !r ? null : r.idle && !r.held && r.st === 'live' ? <span class="lr__tag lr__tag--idle">Idle</span> : passed ? <span class="lr__tag lr__tag--pass">▲ passed you</span> : isHot(r) ? <span class="lr__tag lr__tag--hot">Hot</span> : null;
  const cheer = useCheer(x.you ? r : null, !!burst && !!x.you);
  return (
    <div class={`lr${x.you ? ' lr--me' : ''}${cheer ? ' lr--cheer' : ''}${r ? '' : ' lr--off'}${r && isHot(r) ? ' lr--hot' : ''}${burst ? ' lr--burst' : ''}`}>
      <span class="lr__top">
        <span class={`mg__dot mg__dot--${st?.k ?? 'off'}`} role="img" aria-label={st?.label ?? 'Not sharing EXP'} />
        {x.host && <span class="mt-host" aria-label="Host">★</span>}
        <button class="lr__nm" type="button" aria-expanded={open} title={`${x.ign}: tap for their card`} onClick={onOpen}>{x.ign}{x.you ? ' (you)' : ''}</button><a class="lr__pg" href={playerLink(x.ign)} target="_blank" rel="noopener" title={`${x.ign}’s sessions and parses`} aria-label={`${x.ign}’s page`} onClick={(e) => e.stopPropagation()}>↗</a>
        {tag}
        {r && <span class="lr__lv">{`Lv ${r.lv}`}</span>}
        {r && <span class="lr__rate">{r.held || r.st !== 'live' || r.idle || r.now == null ? rateText(r) : <Roll v={r.now} fmt={fmtRate} tint />}</span>}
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
export function RoomPeople({ place, size, people, folded, onFold, chips, menu, under }: { place: string; size?: number | null; people: RoomPerson[]; folded: boolean; onFold: () => void; chips: preact.ComponentChildren; menu?: (eid: string) => preact.ComponentChildren; under?: (eid: string) => preact.ComponentChildren }) {
  const rows = roomRows(people);
  const [open, setOpen] = useState<string | null>(null);
  const box = useSlide<HTMLDivElement>();
  // Moments: someone levels (a burst on their row), or overtakes you on EXP/hr ("passed you", 30 s).
  const was = useRef<{ lv: Record<string, number>; rank: string[] }>({ lv: {}, rank: [] });
  const fx = useRef<Record<string, { burst?: number; pass?: number }>>({});
  const t = Date.now();
  const rank = rows.filter((x) => x.r?.st === 'live' && x.r.now != null).sort((a, b) => b.r!.now! - a.r!.now!).map((x) => x.eid);
  const mine = rows.find((x) => x.you)?.eid;
  const pr = was.current.rank;
  if (mine && rank.join() !== pr.join()) for (const e of rank) {
    if (e !== mine && pr.includes(e) && pr.includes(mine) && pr.indexOf(e) > pr.indexOf(mine) && rank.indexOf(e) < rank.indexOf(mine)) fx.current[e] = { ...fx.current[e], pass: t + 30_000 };
  }
  for (const x of rows) {
    const lv0 = was.current.lv[x.eid];
    if (x.r && lv0 && x.r.lv > lv0) fx.current[x.eid] = { ...fx.current[x.eid], burst: t + 1300 };
  }
  was.current = { rank, lv: Object.fromEntries(rows.filter((x) => x.r).map((x) => [x.eid, x.r!.lv])) };
  return (
    <div class="mt" ref={box}>
      <div class="mt-bar">
        <button class="here-fold here-fold--in" type="button" aria-expanded={!folded} title={folded ? 'Show everyone' : 'Fold to names'} onClick={onFold}>
          <span class="away-sec__chev" aria-hidden="true">{folded ? '▸' : '▾'}</span>{`${people.length}${size ? `/${size}` : ''} here`}
        </button>
        <select class="mt-mode" aria-label="Sort" value={roomSort.value} onChange={(e) => setSort((e.target as HTMLSelectElement).value as RoomSort)}>
          {SORTS.map(([k, l]) => <option key={k} value={k}>{`Sort: ${l}`}</option>)}
        </select>
        <CopyForChat rows={rows} place={place} />
      </div>
      {folded ? chips : byMap(rows).flatMap((g) => [
        <div key={`map:${g.key}`} data-k={`map:${g.key}`} class={`mt-map${g.key === '' || g.key === '~off' ? ' mt-map--soft' : ''}`}><span class="mt-map__nm">{g.name}</span><span class="mt-map__n">{`${g.rows.length} here`}</span></div>,
        ...g.rows.map((x) => (
          <div key={x.eid} data-k={x.eid}>
            <Row x={x} open={open === x.eid} onOpen={() => setOpen(open === x.eid ? null : x.eid)} menu={menu?.(x.eid)} passed={(fx.current[x.eid]?.pass ?? 0) > t} burst={(fx.current[x.eid]?.burst ?? 0) > t} />
            {under?.(x.eid)}
            {open === x.eid && <PlayerCard row={x} />}
          </div>
        )),
      ])}
    </div>
  );
}
