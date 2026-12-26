// Training maps: the picker ("Training at", a room's map) and the parse chip (how a rate ranks on a map).

import {MAPS, REGIONS, mapById, parseTier} from '@tq/protocol';
/** Maps grouped as "Region · Street", regions in the order players meet them. */
const GROUPS = (() => {
  const byRegion = new Map<string, Array<{id: string; name: string}>>();
  for (const r of REGIONS)
    for (const m of MAPS)
      if (m.region === r) {
        const k = `${m.region} · ${m.street}`;
        byRegion.set(k, [...(byRegion.get(k) ?? []), {id: m.id, name: m.name}]);
      }
  return [...byRegion.entries()].map(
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
  class: className,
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
      class={className ?? 'select'}
      aria-label={label ?? 'Map'}
      value={value}
      onChange={e => onChange((e.target as HTMLSelectElement).value)}
      onBlur={onBlur}
      ref={
        focus
          ? element => {
              if (element && document.activeElement !== element)
                element.focus();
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

/** A parse number in its colour. */
export function ParseNumber({
  p,
  title,
  class: className,
}: {
  p: number;
  title?: string;
  class?: string;
}) {
  return (
    <b
      class={`parse parse-${parseTier(p)}${className ? ` ${className}` : ''}`}
      title={title}
    >
      {p}
    </b>
  );
}

export const NO_PARSE_WHY: Record<'map' | 'short' | 'few', string> = {
  map: 'no map found',
  short: 'never 10 minutes in a row on one map',
  few: 'fewer than 5 others on this map yet',
};
