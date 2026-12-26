// The top of your EXP panel: a speedometer for EXP/hr with the map's median and your average
// marked on it, the session timer, and your level bar with this session's part in gold.

import type {ComponentChildren} from 'preact';
import {useEffect} from 'preact/hooks';
import {signal} from '@preact/signals';
import {api} from '../lib/api';
import {serverNow} from '../lib/store';
import {useTick} from './kit';

/** A map needs at least this many players' runs before its median is shown. */
const MEDIAN_MIN_PLAYERS = 3;
/** How long fetched medians are used before asking again. */
const MEDIAN_REFRESH_MS = 30 * 60_000;

interface PlayedMap {
  map: string;
  median: number;
  players: number;
}

/** Medians by party size (1, 2 or 4, as on the maps page): map id → median of best 10 minutes. */
const medians = signal<
  Record<number, {at: number; byMap: Record<string, number>}>
>({});
const loading = new Set<number>();

const sizeBucket = (partySize: number) =>
  partySize >= 4 ? 4 : partySize >= 2 ? 2 : 1;

/**
 * The map's median: half the players' best 10 minutes there (in a party of this size) are
 * faster. Null until loaded, or when too few players have trained there.
 */
export function useMapMedian(mapId: string, partySize: number): number | null {
  const size = sizeBucket(partySize);
  const entry = medians.value[size];
  useEffect(() => {
    if (!mapId || loading.has(size)) return;
    if (entry && serverNow() - entry.at < MEDIAN_REFRESH_MS) return;
    loading.add(size);
    api<{maps: PlayedMap[]}>(`/api/maps/played?size=${size}&days=0`)
      .then(
        ({maps}) => {
          const byMap: Record<string, number> = {};
          for (const played of maps) {
            if (played.players >= MEDIAN_MIN_PLAYERS)
              byMap[played.map] = played.median;
          }
          medians.value = {...medians.value, [size]: {at: serverNow(), byMap}};
        },
        () => {},
      )
      .finally(() => loading.delete(size));
  }, [mapId, size, entry]);
  return (mapId && entry?.byMap[mapId]) || null;
}

/** Point on a circle; degrees go counter-clockwise from the right, as in maths. */
function pointOn(radius: number, degrees: number): [number, number] {
  const radians = (degrees * Math.PI) / 180;
  return [
    DIAL_CENTER_X + radius * Math.cos(radians),
    DIAL_CENTER_Y - radius * Math.sin(radians),
  ];
}

/** An arc of the dial from one angle to another, clockwise. */
function arcPath(fromDegrees: number, toDegrees: number): string {
  const [x1, y1] = pointOn(DIAL_RADIUS, fromDegrees);
  const [x2, y2] = pointOn(DIAL_RADIUS, toDegrees);
  return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${DIAL_RADIUS} ${DIAL_RADIUS} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

const DIAL_WIDTH = 176;
const DIAL_HEIGHT = 100;
const DIAL_CENTER_X = 88;
const DIAL_CENTER_Y = 88;
const DIAL_RADIUS = 68;
const DIAL_STROKE = 9;

/**
 * The speedometer: a half circle from 0 on the left. The grey arc fills to your EXP/hr over
 * the last minute and a dot marks it (green when faster than your average, red when slower).
 * Gold tick: the map's median. White tick: your session average. The number sits inside.
 */
export function SpeedDial({
  rate,
  average,
  median,
  tone,
  children,
}: {
  rate: number | null;
  average: number | null;
  median: number | null;
  tone: '' | 'up' | 'down' | 'even';
  children: ComponentChildren;
}) {
  const maximum = Math.max(
    (median ?? 0) * 1.7,
    (average ?? 0) * 1.6,
    (rate ?? 0) * 1.15,
    1,
  );
  const angleOf = (value: number) =>
    180 - (180 * Math.min(value, maximum)) / maximum;
  const tick = (value: number, className: string, outside: number) => {
    const [x1, y1] = pointOn(DIAL_RADIUS - DIAL_STROKE / 2 - 1, angleOf(value));
    const [x2, y2] = pointOn(
      DIAL_RADIUS + DIAL_STROKE / 2 + outside,
      angleOf(value),
    );
    return <line class={className} x1={x1} y1={y1} x2={x2} y2={y2} />;
  };
  const [markerX, markerY] = pointOn(DIAL_RADIUS, angleOf(rate ?? 0));
  const [labelX, labelY] = pointOn(
    DIAL_RADIUS + DIAL_STROKE / 2 + 11,
    angleOf(median ?? 0),
  );
  return (
    <span class="speed-dial">
      <svg
        class="speed-dial-graphic"
        width={DIAL_WIDTH}
        height={DIAL_HEIGHT}
        viewBox={`0 0 ${DIAL_WIDTH} ${DIAL_HEIGHT}`}
        aria-hidden="true"
      >
        <path class="speed-dial-track" d={arcPath(180, 0)} />
        {rate !== null && rate > 0 && (
          <path class="speed-dial-fill" d={arcPath(180, angleOf(rate))} />
        )}
        {median !== null && tick(median, 'speed-dial-median', 5)}
        {average !== null && tick(average, 'speed-dial-average', 2)}
        {rate !== null && (
          <circle
            class={`speed-dial-marker speed-dial-marker-${tone || 'even'}`}
            cx={markerX}
            cy={markerY}
            r={DIAL_STROKE / 2 + 3}
          />
        )}
        {median !== null && (
          <text class="speed-dial-median-label" x={labelX} y={labelY}>
            {`map ${formatThousands(median)}`}
          </text>
        )}
      </svg>
      <span class="speed-dial-value">{children}</span>
    </span>
  );
}

const formatThousands = (n: number) =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(1)}M`
    : `${Math.round(n / 1000)}k`;

/** h:mm:ss, ticking each second; stopped while paused. */
export function SessionTimer({since, held}: {since: number; held?: number}) {
  useTick(!held);
  const seconds = Math.max(
    0,
    Math.floor(((held ?? serverNow()) - since) / 1000),
  );
  const text = `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  return (
    <span
      class={`session-timer${held ? ' is-paused' : ''}`}
      title="Time in this session (since you started, or since Reset); paused time left out"
    >
      {text}
    </span>
  );
}

/**
 * Your level: the bar with this session's part in gold, the % into the level, and the same
 * gold part as a number (+3.9%). A level-up this session fills the gold part from 0.
 */
export function LevelProgress({
  badge,
  percent,
  gainedPercent,
  gainedExp,
  children,
}: {
  badge: ComponentChildren;
  percent: number;
  gainedPercent: number | null;
  /** EXP gained this session, formatted (+106k), for the gold number's tooltip. */
  gainedExp?: string;
  children?: ComponentChildren;
}) {
  const now = Math.min(100, Math.max(0, percent));
  const start = Math.max(0, now - (gainedPercent ?? 0));
  return (
    <span class="level-progress">
      {badge}
      <span class="level-progress-track" aria-hidden="true">
        <i class="level-progress-before" style={{width: `${start}%`}} />
        <i
          class="level-progress-session"
          style={{left: `${start}%`, width: `${now - start}%`}}
        />
      </span>
      <b class="level-progress-percent">{`${now.toFixed(2)}%`}</b>
      {gainedPercent !== null && (
        <b
          class="level-progress-gained"
          title={`Gained this session${gainedExp ? `: ${gainedExp} EXP` : ''} (the gold part of the bar)`}
        >{`+${gainedPercent.toFixed(1)}%`}</b>
      )}
      {children}
    </span>
  );
}
