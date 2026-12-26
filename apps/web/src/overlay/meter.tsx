import {playerLink} from '../lib/copy';
import {signal} from '@preact/signals';
import {useEffect, useRef, useState} from 'preact/hooks';
import type {ExpView} from '@tq/protocol';
import {expRows} from '../lib/store';
import {
  BarGraph,
  expStatus,
  fmtExp,
  fmtMin,
  fmtRate,
  percentText,
} from '../ui/exp';
import {Roll, useSlide} from '../ui/live';
import {mapName} from '../ui/maps';

// A room's people, each with their own EXP bar: how far into the level they are, with what
// they gained this session shown brighter from a tick where they started. Sorting is optional.

export type RoomSort = 'joined' | 'rate' | 'avg' | 'ttl' | 'gain';
const SORTS: Array<[RoomSort, string]> = [
  ['joined', 'Joined'],
  ['rate', 'EXP/hr now'],
  ['avg', 'Session average'],
  ['ttl', 'Next level soonest'],
  ['gain', 'EXP this session'],
];
const loadSort = (): RoomSort => {
  try {
    const v = localStorage.getItem('tq.room.sort') as RoomSort | null;
    return v && SORTS.some(([k]) => k === v) ? v : 'rate';
  } catch {
    return 'rate';
  }
};
const roomSort = signal<RoomSort>(loadSort());
const setSort = (v: RoomSort) => {
  roomSort.value = v;
  try {
    localStorage.setItem('tq.room.sort', v);
  } catch {
    /* private mode */
  }
};

/** Each person's colour (their card's level chip): yours is pink. */
const HUES = [
  '#c99a00',
  '#5aa0d8',
  '#7fae3a',
  '#b07ad8',
  '#e8894a',
  '#4fb3a6',
  '#d86a6a',
  '#7f93c9',
];
const personColour = (ign: string, isYou?: boolean) => {
  if (isYou) return '#e0679f';
  let h = 0;
  for (const c of ign) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
};

export interface RoomPerson {
  eid: string;
  ign: string;
  host?: boolean;
  you?: boolean;
}
export interface RoomRow extends RoomPerson {
  r?: ExpView;
  sharing: boolean;
  now: number;
  start: number;
  levelled: boolean;
}

/** The bar's numbers: % into the level now, and where this session started on it (0 after a level-up). */
function barOf(r: ExpView) {
  const now = r.pct / 100;
  const s = r.ses;
  // A server that doesn't say where the session started (an older version still running the
  // room) mustn't blank the bar: then the whole bar shows as before this session.
  const known = !!s && Number.isFinite(s.fromPct) && Number.isFinite(s.fromLv);
  const levelled = known && s!.fromLv < r.lv;
  const start = !known ? now : levelled ? 0 : Math.min(now, s!.fromPct / 100);
  return {now, start, levelled};
}

/** The room's rows: you first and then who joined first, unless another sort is picked. */
export function roomRows(
  people: RoomPerson[],
  sort = roomSort.value,
): RoomRow[] {
  const rows = expRows.value;
  const out = people.map(p => {
    const r = rows[p.eid] ?? undefined;
    return r
      ? {...p, r, sharing: true, ...barOf(r)}
      : {...p, sharing: false, now: 0, start: 0, levelled: false};
  });
  const youFirst = (a: RoomRow, b: RoomRow) =>
    Number(!!b.you) - Number(!!a.you);
  if (sort === 'joined') return out.sort(youFirst);
  const key = (row: RoomRow) =>
    !row.r
      ? -Infinity
      : sort === 'rate'
        ? (row.r.now ?? 0)
        : sort === 'avg'
          ? (row.r.ses?.avg ?? 0)
          : sort === 'gain'
            ? (row.r.ses?.g ?? 0)
            : row.r.eta === null
              ? -Infinity
              : -row.r.eta;
  return out.sort((a, b) => key(b) - key(a));
}

/**
 * The rows under a heading per map: yours first, then the busiest; town (or no map) and people not
 * sharing last. Each map keeps the chosen sort inside it.
 */
function byMap(
  rows: RoomRow[],
): Array<{key: string; name: string; rows: RoomRow[]}> {
  const groups = new Map<string, RoomRow[]>();
  for (const row of rows) {
    const k = !row.r ? '~off' : (row.r.map ?? '');
    groups.set(k, [...(groups.get(k) ?? []), row]);
  }
  const mine = rows.find(x => x.you)?.r?.map ?? null;
  const rank = (k: string) =>
    k === '~off' ? 3 : k === '' ? 2 : k === mine ? 0 : 1;
  return [...groups.entries()]
    .sort(
      ([a, rowsA], [b, rowsB]) =>
        rank(a) - rank(b) || rowsB.length - rowsA.length,
    )
    .map(([k, groupRows]) => ({
      key: k,
      name:
        k === '~off'
          ? 'Not sharing EXP'
          : k === ''
            ? 'Town or no map'
            : mapName(k) || k,
      rows: groupRows,
    }));
}

/** A level's EXP bar: dull gold up to where the session started, bright gold for what's been earned since. */
function LevelBar({
  start,
  now,
  label,
}: {
  start: number;
  now: number;
  label: string;
}) {
  return (
    <span
      class="level-bar"
      role="img"
      aria-label={`EXP ${label}${start < now ? `, from ${start.toFixed(1)}% this session` : ''}`}
    >
      <span class="level-bar-old" style={{width: `${start}%`}} />
      <span
        class="level-bar-new"
        style={{left: `${start}%`, width: `${Math.max(0, now - start)}%`}}
      />
      {start > 0 && start < now && (
        <span class="level-bar-tick" style={{left: `${start}%`}} />
      )}
      <span class="level-bar-percent">{label}</span>
    </span>
  );
}

function rateText(r: ExpView) {
  if (r.held) return 'paused';
  if (r.st !== 'live') return 'away';
  if (r.idle) return `idle ${r.idle}m`;
  return r.now == null ? '—' : fmtRate(r.now);
}

/** A player's card: their per-minute bars and session numbers, deaths included. */
function PlayerCard({row}: {row: RoomRow}) {
  const view = row.r;
  if (!view)
    return (
      <div class="meter-card">
        <span class="small muted">{`${row.ign} isn’t sharing EXP.`}</span>
      </div>
    );
  const graph = row.you ? view.me : view.graph;
  return (
    <div class="meter-card">
      <span class="meter-card-top">
        <span
          class="level-badge"
          style={{background: personColour(row.ign, row.you)}}
        >{`Lv ${view.lv}`}</span>
        <b>{percentText(view.pct)}</b>
        <span>{rateText(view)}</span>
        {view.eta ? (
          <span class="meter-card-time-to-level">{`Lv ${view.lv + 1} in ${fmtMin(view.eta)}`}</span>
        ) : null}
      </span>
      {graph ? (
        <BarGraph m={{...graph, avg: view.ses?.avg ?? null}} h={56} />
      ) : null}
      <a
        class="meter-card-page"
        href={playerLink(row.ign)}
        target="_blank"
        rel="noopener"
      >{`${row.ign}’s sessions and parses ↗`}</a>
      {view.ses && (
        <span class="meter-card-foot">
          <span>{`+${fmtExp(view.ses.g)} this session`}</span>
          {view.ses.avg ? (
            <span>{`avg ${fmtExp(view.ses.avg)}/hr`}</span>
          ) : null}
          <span>
            {view.ses.d
              ? `${view.ses.d} ✕ (−${view.ses.dl.toFixed(1)}%)`
              : 'no deaths'}
          </span>
        </span>
      )}
    </div>
  );
}

/** One person: name, level, EXP/hr; their EXP bar and time to level; what they got this session. */
/** Two good minutes in a row: last minute well over their session average, and the 3-minute rate too. */
const isHot = (r: ExpView) =>
  r.st === 'live' &&
  !r.idle &&
  !r.held &&
  !!r.now &&
  !!r.ses?.avg &&
  r.now > r.ses.avg * 1.25 &&
  (r.rate ?? 0) > r.ses.avg * 1.1;

/** Your row shimmers for a few seconds on a big moment: a level-up or a new peak. */
function useCheer(view: ExpView | null | undefined, levelUp: boolean) {
  const [cheering, setCheering] = useState(false);
  const best = useRef<number | null>(null);
  const peak = view?.me?.best ?? null;
  useEffect(() => {
    const previousBest = best.current;
    best.current = peak;
    if (!levelUp && !(previousBest && peak && peak > previousBest)) return;
    setCheering(true);
    const t = setTimeout(() => setCheering(false), 4000);
    return () => clearTimeout(t);
  }, [peak, levelUp]);
  return cheering;
}

function Row({
  x,
  open,
  onOpen,
  menu,
  passed,
  burst,
}: {
  x: RoomRow;
  open: boolean;
  onOpen: () => void;
  menu?: preact.ComponentChildren;
  passed?: boolean;
  burst?: boolean;
}) {
  const view = x.r;
  const status = view ? expStatus(view) : null;
  const cheer = useCheer(x.you ? view : null, !!burst && !!x.you);
  return (
    <div
      class={`person-row${x.you ? ' person-row-me' : ''}${cheer ? ' person-row-cheer' : ''}${view ? '' : ' person-row-off'}${view && isHot(view) ? ' person-row-hot' : ''}${burst ? ' person-row-burst' : ''}${passed ? ' person-row-pass' : ''}`}
    >
      <span class="person-row-top">
        <span
          class={`group-meter-dot group-meter-dot-${status?.k ?? 'off'}`}
          role="img"
          aria-label={status?.label ?? 'Not sharing EXP'}
        />
        {x.host && (
          <span class="meter-host" aria-label="Host">
            ★
          </span>
        )}
        <button
          class="person-row-name"
          type="button"
          aria-expanded={open}
          title={`${x.ign}: tap for their card`}
          onClick={onOpen}
        >
          {x.ign}
          {x.you ? ' (you)' : ''}
        </button>

        {view ? (
          <>
            <LevelBar
              start={x.start}
              now={x.now}
              label={percentText(view.pct)}
            />
            <span class="person-row-level">{`Lv ${view.lv}`}</span>
            <span
              class="person-row-time-to-level"
              title={`Time to Lv ${view.lv + 1} at their pace`}
            >
              {!view.held && view.eta ? (
                <>
                  <i>{`→ ${view.lv + 1} in`}</i>
                  {` ${fmtMin(view.eta)}`}
                </>
              ) : null}
            </span>
            <span class="person-row-rate">
              {view.held ||
              view.st !== 'live' ||
              view.idle ||
              view.now == null ? (
                rateText(view)
              ) : (
                <Roll v={view.now} fmt={fmtRate} tint />
              )}
            </span>
          </>
        ) : (
          <span class="person-row-off-text">not sharing EXP</span>
        )}
        {menu}
      </span>
    </div>
  );
}

/**
 * The room's people (who's here), each with their own EXP bar. The header switches between
 * details and names only. `menu`/`under` add the host's ⋯ for someone.
 */
export function RoomPeople({
  size,
  people,
  folded,
  onFold,
  chips,
  menu,
  under,
}: {
  size?: number | null;
  people: RoomPerson[];
  folded: boolean;
  onFold: () => void;
  chips: preact.ComponentChildren;
  menu?: (entryId: string) => preact.ComponentChildren;
  under?: (entryId: string) => preact.ComponentChildren;
}) {
  const rows = roomRows(people);
  const [open, setOpen] = useState<string | null>(null);
  const box = useSlide<HTMLDivElement>();
  // Moments: someone levels (a burst on their row), or overtakes you on EXP/hr ("passed you", 30 s).
  const previous = useRef<{lv: Record<string, number>; rank: string[]}>({
    lv: {},
    rank: [],
  });
  const effects = useRef<Record<string, {burst?: number; pass?: number}>>({});
  const now = Date.now();
  const rank = rows
    .filter(x => x.r?.st === 'live' && x.r.now != null)
    .sort((a, b) => b.r!.now! - a.r!.now!)
    .map(x => x.eid);
  const mine = rows.find(x => x.you)?.eid;
  const previousRank = previous.current.rank;
  if (mine && rank.join() !== previousRank.join())
    for (const entryId of rank) {
      if (
        entryId !== mine &&
        previousRank.includes(entryId) &&
        previousRank.includes(mine) &&
        previousRank.indexOf(entryId) > previousRank.indexOf(mine) &&
        rank.indexOf(entryId) < rank.indexOf(mine)
      )
        effects.current[entryId] = {
          ...effects.current[entryId],
          pass: now + 30_000,
        };
    }
  for (const row of rows) {
    const previousLevel = previous.current.lv[row.eid];
    if (row.r && previousLevel && row.r.lv > previousLevel)
      effects.current[row.eid] = {
        ...effects.current[row.eid],
        burst: now + 1300,
      };
  }
  previous.current = {
    rank,
    lv: Object.fromEntries(rows.filter(x => x.r).map(x => [x.eid, x.r!.lv])),
  };
  return (
    <div class="meter" ref={box}>
      <div class="meter-bar">
        <button
          class="here-fold meter-here"
          type="button"
          aria-expanded={!folded}
          title={folded ? 'Show everyone' : 'Names only'}
          onClick={onFold}
        >{`${people.length}${size ? `/${size}` : ''} here`}</button>
        <span class="segmented meter-view" role="radiogroup" aria-label="Show">
          <button
            type="button"
            role="radio"
            aria-checked={!folded}
            class={folded ? '' : 'on'}
            onClick={() => {
              if (folded) onFold();
            }}
          >
            Details
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={folded}
            class={folded ? 'on' : ''}
            onClick={() => {
              if (!folded) onFold();
            }}
          >
            Names only
          </button>
        </span>
        <select
          class="meter-mode"
          aria-label="Sort"
          value={roomSort.value}
          onChange={e =>
            setSort((e.target as HTMLSelectElement).value as RoomSort)
          }
        >
          {SORTS.map(([k, l]) => (
            <option key={k} value={k}>{`Sort: ${l}`}</option>
          ))}
        </select>
      </div>
      {folded
        ? chips
        : byMap(rows).flatMap(group => [
            <div
              key={`map:${group.key}`}
              data-k={`map:${group.key}`}
              class={`meter-map${group.key === '' || group.key === '~off' ? ' meter-map-soft' : ''}`}
            >
              <span class="meter-map-name">{group.name}</span>
              <span class="meter-map-count">{`${group.rows.length} here`}</span>
            </div>,
            ...group.rows.map(row => (
              <div key={row.eid} data-k={row.eid}>
                <Row
                  x={row}
                  open={open === row.eid}
                  onOpen={() => setOpen(open === row.eid ? null : row.eid)}
                  menu={menu?.(row.eid)}
                  passed={(effects.current[row.eid]?.pass ?? 0) > now}
                  burst={(effects.current[row.eid]?.burst ?? 0) > now}
                />
                {under?.(row.eid)}
                {open === row.eid && <PlayerCard row={row} />}
              </div>
            )),
          ])}
    </div>
  );
}
