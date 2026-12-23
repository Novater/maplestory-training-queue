// Training maps: the picker ("Training at", a room's map) and the parse chip (how a rate ranks on a map).

import { MAPS, REGIONS, lvBucket, mapById, parseOf, parseTier } from '@tq/protocol';
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { api } from '../lib/api';

/** Maps grouped as "Region · Street", regions in the order players meet them. */
const GROUPS = (() => {
  const g = new Map<string, Array<{ id: string; name: string }>>();
  for (const r of REGIONS) for (const m of MAPS) if (m.region === r) {
    const k = `${m.region} · ${m.street}`;
    g.set(k, [...(g.get(k) ?? []), { id: m.id, name: m.name }]);
  }
  return [...g.entries()].map(([k, ms]) => [k, ms.sort((a, b) => a.name.localeCompare(b.name))] as const);
})();

/** A map dropdown. `none` is the label for no map. */
export function MapSelect({ value, onChange, label, none = 'Not set', id, class: cls }: { value: string; onChange: (id: string) => void; label?: string; none?: string; id?: string; class?: string }) {
  return (
    <select id={id} class={cls ?? 'select'} aria-label={label ?? 'Map'} value={value} onChange={(e) => onChange((e.target as HTMLSelectElement).value)}>
      <option value="">{none}</option>
      {GROUPS.map(([k, ms]) => <optgroup key={k} label={k}>{ms.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</optgroup>)}
    </select>
  );
}

export const mapName = (id: string | null | undefined) => mapById(id)?.name ?? '';

// ---------- parses ----------

interface Bench { map: string; lv: number; pool: number[] }
const benches = signal<Record<string, { at: number; b: Bench | null }>>({});
const BENCH_MS = 5 * 60_000;

/** Everyone's sessions on a map near this level (refreshed every 5 minutes), or null. */
export function useBench(map: string, lv: number | null | undefined): Bench | null {
  const k = map && lv ? `${map}|${lvBucket(lv)}` : '';
  const [, bump] = useState(0);
  useEffect(() => {
    if (!k) return;
    const have = benches.value[k];
    if (have && Date.now() - have.at < BENCH_MS) return;
    benches.value = { ...benches.value, [k]: { at: Date.now(), b: have?.b ?? null } };
    api<Bench>(`/api/maps/${map}/bench?lv=${lv}`).then(
      (b) => { benches.value = { ...benches.value, [k]: { at: Date.now(), b } }; bump((x) => x + 1); },
      () => undefined,
    );
  }, [k]);
  return k ? benches.value[k]?.b ?? null : null;
}

export const PARSE_COLORS: Record<ReturnType<typeof parseTier>, string> = {
  gold: '#e5cc80', pink: '#e268a8', orange: '#ff8000', purple: '#a335ee', blue: '#0070dd', green: '#1eff00', grey: '#9d9d9d',
};

/** A parse number in its colour. */
export function ParseNum({ p, title, class: cls }: { p: number; title?: string; class?: string }) {
  return <b class={`pq pq--${parseTier(p)}${cls ? ` ${cls}` : ''}`} title={title}>{p}</b>;
}

/** The live parse beside a rate: how it ranks among sessions on this map near this level. */
export function LiveParse({ rate, map, lv }: { rate: number | null; map: string; lv: number | null | undefined }) {
  const b = useBench(map, lv);
  if (!b || rate === null || !lv) return null;
  const p = parseOf(rate, b.pool);
  if (p === null) return null;
  return <ParseNum p={p} class="pq--live" title={`Live parse: this EXP/hr against ${b.pool.length} sessions on ${mapName(map)} by Lv ${b.lv}–${b.lv + 4} players`} />;
}
