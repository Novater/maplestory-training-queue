// Which map you're on, read off the game's minimap every few seconds while your EXP is tracked.
//   - A new map only counts after 20 seconds on it (walking through a map doesn't count), except the
//     first one found, which counts at once.
//   - Towns, shops and the Free Market: "in town", not a training map.
//   - Minimap closed, covered, or its name panel hidden: we keep the last map and say what to do.
//   - Two maps with the same name: we ask which one.
//   - Picking a map by hand turns this off until you move to another map.
// Only the map's id is sent anywhere; the picture stays on this computer.

import { signal } from '@preact/signals';
import { matchMapRead, mapById } from '@tq/protocol';
import type { MapCut } from './mapFind';
import { readMapCut } from './expReader';
import { readCut } from './mapOcr';

export type MapSeen =
  | { st: 'off' }
  | { st: 'looking' }
  | { st: 'map'; id: string }
  | { st: 'town'; name: string }
  | { st: 'unsure'; ids: string[]; name: string }
  /** No minimap, or no name on it (closed, covered, folded away, name panel hidden). */
  | { st: 'hidden'; why: 'closed' | 'nopanel' | 'unread' }
  /** The text reader couldn't start (old browser, or blocked): pick by hand. */
  | { st: 'broken' };

/** What the minimap says right now (after the 20 s rule). */
export const mapSeen = signal<MapSeen>({ st: 'off' });
/** True while you've picked a map by hand: detection waits until you move to another map. */
export const mapManual = signal(false);

export let MAP_EVERY_MS = 4000;
export let MAP_SETTLE_MS = 20_000;
/** Tests only: localStorage "tq.test.mapClock" = "every,settle" in ms, so a test doesn't wait 20 s per map. */
function testClock() {
  try {
    const v = localStorage.getItem('tq.test.mapClock')?.split(',').map(Number);
    if (v?.length === 2 && v[0] > 0 && v[1] > 0) { MAP_EVERY_MS = v[0]; MAP_SETTLE_MS = v[1]; }
  } catch { /* no storage */ }
}

type Key = string; // 'map:<id>' | 'town:<name>' | 'unsure:<name>'
let committed: Key | null = null;
let pending: { key: Key; seen: MapSeen; since: number } | null = null;
let manualAt: Key | null = null;
let hint: MapCut['at'] | null = null;
let lastHash = '';
let lastSeen: MapSeen | null = null;
let misses = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let busy = false;
let onMap: (id: string | null) => void = () => undefined;
/** What the map reader did lately, for problem reports (stays on this computer unless a report is sent). */
export const mapDebug = { tries: 0, found: 0, reads: 0, lastText: '' as string | null, lastKind: '', lastAt: null as MapCut['at'] | null, lastSeen: '' };

const keyOf = (s: MapSeen): Key | null => s.st === 'map' ? `map:${s.id}` : s.st === 'town' ? `town:${s.name}` : s.st === 'unsure' ? `unsure:${s.name}` : null;

/**
 * The map to send with readings: a map id, '' for town (not a training map), or null when
 * we don't know (then the map you picked by hand, if any, is used).
 */
export function detectedMap(): string | null {
  if (mapManual.value || !committed) return null;
  // While the minimap is hidden or a twin is unsure, the last map we were sure of still counts.
  return committed.startsWith('map:') ? committed.slice(4) : committed.startsWith('town:') ? '' : null;
}

/** You picked a map by hand: stop detecting until the minimap shows another map. */
export function pickedByHand() {
  if (mapSeen.value.st === 'off') return;
  mapManual.value = true;
  manualAt = committed;
}

/** Turn detection back on ("auto" again). */
export function backToAuto() {
  mapManual.value = false;
  manualAt = null;
  const id = detectedMap();
  if (id !== null) onMap(id);
}

/** Feed one read (exported for tests): what was seen at time `now`. */
export function seeMap(seen: MapSeen, now: number) {
  const key = keyOf(seen);
  if (!key) {
    // Nothing readable: say so, but keep the map we had.
    if (seen.st === 'hidden' || seen.st === 'broken') mapSeen.value = seen;
    pending = null;
    return;
  }
  if (key === committed) { pending = null; mapSeen.value = seen; return; }
  // The first map found counts at once; after that, a new one has to stay 20 seconds.
  if (committed !== null && !committed.startsWith('unsure:')) {
    if (pending?.key !== key) { pending = { key, seen, since: now }; return; }
    if (now - pending.since < MAP_SETTLE_MS) return;
  }
  pending = null;
  committed = key;
  mapSeen.value = seen;
  // Moved to another map since you picked one by hand: detection takes over again.
  if (mapManual.value && key !== manualAt) { mapManual.value = false; manualAt = null; }
  if (!mapManual.value && seen.st !== 'unsure') onMap(seen.st === 'map' ? seen.id : '');
}

async function tick(video: HTMLVideoElement) {
  const cut = await readMapCut(video, hint);
  const now = Date.now();
  mapDebug.tries++;
  if (cut) { mapDebug.found++; mapDebug.lastKind = cut.kind; mapDebug.lastAt = cut.at; }
  if (!cut) {
    // Twice in a row: the minimap is closed or covered (one miss can be a loading screen).
    if (++misses >= 2) { hint = null; seeMap({ st: 'hidden', why: 'closed' }, now); }
    return;
  }
  misses = 0;
  hint = cut.at;
  let seen: MapSeen;
  if (cut.hash === lastHash && lastSeen) seen = lastSeen;
  else {
    const text = await readCut(cut);
    mapDebug.reads++;
    mapDebug.lastText = text;
    if (text === null) seen = { st: 'broken' };
    // The title bar of an open minimap just says "mini map": the folded one says "Street : Map".
    else if (cut.kind === 'title' && !text.includes(':')) seen = { st: 'hidden', why: 'nopanel' };
    else {
      const m = matchMapRead(text);
      seen = m.kind === 'map' ? { st: 'map', id: m.id }
        : m.kind === 'town' ? { st: 'town', name: m.name }
        : m.kind === 'unknown' ? { st: 'town', name: 'Not a training map' }
        : m.kind === 'unsure' ? { st: 'unsure', ids: m.ids, name: m.name }
        : { st: 'hidden', why: 'unread' };
    }
    lastHash = cut.hash;
    lastSeen = seen;
  }
  mapDebug.lastSeen = JSON.stringify(seen);
  seeMap(seen, now);
}

/** Start reading the minimap of the shared window. `apply` gets each map change (id, or '' in town). */
export function startMapWatch(getVideo: () => HTMLVideoElement | null, isPaused: () => boolean, apply: (id: string | null) => void) {
  stopMapWatch();
  testClock();
  onMap = apply;
  committed = null; pending = null; hint = null; lastHash = ''; lastSeen = null; misses = 0;
  mapManual.value = false; manualAt = null;
  mapSeen.value = { st: 'looking' };
  const run = () => {
    const v = getVideo();
    if (!v || busy || isPaused() || !v.videoWidth) return;
    busy = true;
    void tick(v).catch(() => undefined).finally(() => { busy = false; });
  };
  setTimeout(run, 800);
  timer = setInterval(run, MAP_EVERY_MS);
}

export function stopMapWatch() {
  if (timer) clearInterval(timer);
  timer = null;
  mapSeen.value = { st: 'off' };
}

/** A map's name for a seen state (for the overlay). */
export const seenName = (s: MapSeen) => s.st === 'map' ? mapById(s.id)?.name ?? '' : s.st === 'town' || s.st === 'unsure' ? s.name : '';
