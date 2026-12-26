// Training maps: the picker ("Training at", a room's map) and the parse chip (how a rate ranks on a map).

import {
  MAPS,
  PARSE_MIN_MS,
  PARSE_MIN_N,
  REGIONS,
  lvBucket,
  mapById,
  parseOf,
  parseTier,
} from '@tq/protocol';
import {signal} from '@preact/signals';
import {useEffect, useState} from 'preact/hooks';
import {api} from '../lib/api';

/** Maps grouped as "Region · Street", regions in the order players meet them. */
const GROUPS = (() => {
  const g = new Map<string, Array<{id: string; name: string}>>();
  for (const r of REGIONS)
    for (const m of MAPS)
      if (m.region === r) {
        const k = `${m.region} · ${m.street}`;
        g.set(k, [...(g.get(k) ?? []), {id: m.id, name: m.name}]);
      }
  return [...g.entries()].map(
    ([k, ms]) => [k, ms.sort((a, b) => a.name.localeCompare(b.name))] as const,
  );
})();

/** A map dropdown. `none` is the label for no map. */
export function MapSelect({
  value,
  onChange,
  label,
  none = 'Not set',
  id,
  class: cls,
  only,
  onBlur,
  focus,
}: {
  value: string;
  onChange: (id: string) => void;
  label?: string;
  none?: string;
  id?: string;
  class?: string;
  /** Just these maps (named with their street), e.g. two maps that share a name. */ only?: string[];
  onBlur?: () => void;
  /** Focus it when it appears. */ focus?: boolean;
}) {
  return (
    <select
      id={id}
      class={cls ?? 'select'}
      aria-label={label ?? 'Map'}
      value={value}
      onChange={e => onChange((e.target as HTMLSelectElement).value)}
      onBlur={onBlur}
      ref={
        focus
          ? el => {
              if (el && document.activeElement !== el) el.focus();
            }
          : undefined
      }
    >
      <option value="">{none}</option>
      {only
        ? only
            .map(i => mapById(i))
            .map(
              m =>
                m && (
                  <option
                    key={m.id}
                    value={m.id}
                  >{`${m.name} (${m.street})`}</option>
                ),
            )
        : GROUPS.map(([k, ms]) => (
            <optgroup key={k} label={k}>
              {ms.map(m => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </optgroup>
          ))}
    </select>
  );
}

export const mapName = (id: string | null | undefined) =>
  mapById(id)?.name ?? '';

// ---------- parses ----------

interface Bench {
  map: string;
  lv: number;
  pool: number[];
  lvPool?: number[];
}
const benches = signal<Record<string, {at: number; b: Bench | null}>>({});
const BENCH_MS = 5 * 60_000;

/** Everyone's sessions on a map near this level (refreshed every 5 minutes), or null. */
export function useBench(
  map: string,
  lv: number | null | undefined,
): Bench | null {
  const k = map && lv ? `${map}|${lvBucket(lv)}` : '';
  const [, bump] = useState(0);
  useEffect(() => {
    if (!k) return;
    const have = benches.value[k];
    if (have && Date.now() - have.at < BENCH_MS) return;
    benches.value = {
      ...benches.value,
      [k]: {at: Date.now(), b: have?.b ?? null},
    };
    api<Bench>(`/api/maps/${map}/bench?lv=${lv}`).then(
      b => {
        benches.value = {...benches.value, [k]: {at: Date.now(), b}};
        bump(x => x + 1);
      },
      () => undefined,
    );
  }, [k]);
  return k ? (benches.value[k]?.b ?? null) : null;
}

export const PARSE_COLORS: Record<ReturnType<typeof parseTier>, string> = {
  gold: '#e5cc80',
  pink: '#e268a8',
  orange: '#ff8000',
  purple: '#a335ee',
  blue: '#0070dd',
  green: '#1eff00',
  grey: '#9d9d9d',
};

/** A parse number in its colour. */
export function ParseNum({
  p,
  title,
  class: cls,
}: {
  p: number;
  title?: string;
  class?: string;
}) {
  return (
    <b class={`pq pq--${parseTier(p)}${cls ? ` ${cls}` : ''}`} title={title}>
      {p}
    </b>
  );
}

/** The live parse beside a rate: how it ranks among everyone's sessions on this map. */
export function LiveParse({
  rate,
  map,
  lv,
}: {
  rate: number | null;
  map: string;
  lv: number | null | undefined;
}) {
  const b = useBench(map, lv);
  if (!b || rate === null || !lv) return null;
  const p = parseOf(rate, b.pool);
  if (p === null) return null;
  const near = b.lvPool ? parseOf(rate, b.lvPool) : null;
  return (
    <ParseNum
      p={p}
      class="pq--live"
      title={`Live parse: this EXP/hr against ${b.pool.length} sessions on ${mapName(map)}${near !== null ? `. Against Lv ${b.lv}–${b.lv + 4} only: ${near}` : ''}`}
    />
  );
}

/** Where a session's parse stands: why there isn't one yet, or the parse of its average so far. */
export type ParseState =
  | {k: 'map'}
  | {k: 'short'; left: number; done: number}
  | {k: 'few'; n: number}
  | {k: 'ok'; p: number; lvP: number | null; lv: number};
export function useParseState(
  map: string,
  lv: number | null | undefined,
  avg: number | null | undefined,
  actMs: number,
): ParseState | null {
  const b = useBench(map, lv);
  if (!map) return {k: 'map'};
  if (actMs < PARSE_MIN_MS)
    return {
      k: 'short',
      left: Math.max(1, Math.ceil((PARSE_MIN_MS - actMs) / 60_000)),
      done: actMs / PARSE_MIN_MS,
    };
  if (!b) return null;
  if (b.pool.length < PARSE_MIN_N) return {k: 'few', n: b.pool.length};
  const p = avg ? parseOf(avg, b.pool) : null;
  return p === null
    ? null
    : {
        k: 'ok',
        p,
        lvP: b.lvPool && avg ? parseOf(avg, b.lvPool) : null,
        lv: b.lv,
      };
}
export const NO_PARSE_WHY: Record<'map' | 'short' | 'few', string> = {
  map: 'no map found',
  short: 'never 10 minutes in a row on one map',
  few: 'fewer than 5 others on this map yet',
};
