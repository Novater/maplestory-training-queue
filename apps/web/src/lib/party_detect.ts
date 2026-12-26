// Who's in your in-game party, read off the game's party HP bars (Display HP on) every few seconds
// while your EXP is tracked. Only the names are sent; the picture stays on this computer.
//   - A change in the party only counts once two reads agree (a misread name doesn't count).
//   - No party bars for a while: "no party" (solo, or Display HP off; the overlay asks if someone
//     from your room is online).

import {signal} from '@preact/signals';
import type {PartyCut} from './party_find';
import {readPartyCut} from './exp_reader';
import {readNames} from './map_ocr';

/** The party as last read: names (the first is not necessarily you) and the leader's row, or null when no bars show. */
export const partySeen = signal<{names: string[]; lead: number} | null>(null);
/** When the party bars were last seen (0: never this session). */
export const partySeenAt = signal(0);

let PARTY_EVERY_MS = 5000;
let timer: ReturnType<typeof setInterval> | null = null;
let busy = false;
let hint: PartyCut['at'] | null = null;
let lastHash = '';
let lastNames: string[] | null = null;
let pending: string | null = null;
let misses = 0;

/** The roster to send with readings ("*Leader|Name|…", '' for no party), or null before the first look. */
export function partyRoster(): string | null {
  if (timer === null) return null;
  const p = partySeen.value;
  return p ? p.names.map((n, i) => (i === p.lead ? `*${n}` : n)).join('|') : '';
}

async function tick(video: HTMLVideoElement) {
  const cut = await readPartyCut(video, hint);
  const miss = () => {
    // A few misses in a row (a fade between maps, a window in the way): no party.
    if (++misses >= 3) {
      hint = null;
      partySeen.value = null;
      pending = null;
    }
  };
  if (!cut) return miss();
  const hash = cut.rows.map(r => r.hash).join('/') + `:${cut.lead}`;
  let names = lastNames;
  if (hash !== lastHash || !names) {
    names = await readNames(cut.rows);
    lastHash = hash;
    lastNames = names;
  }
  // Bars with no names to read beside them aren't the party panel.
  if (!names) return miss();
  misses = 0;
  hint = cut.at;
  partySeenAt.value = Date.now();
  const key = names.join('|') + `:${cut.lead}`;
  const current = partySeen.value;
  if (current && current.names.join('|') + `:${current.lead}` === key) {
    pending = null;
    return;
  }
  // Two reads in a row that agree (the first party found counts at once).
  if (current && pending !== key) {
    pending = key;
    return;
  }
  pending = null;
  partySeen.value = {names, lead: cut.lead};
}

/** Start reading the party bars of the shared window. */
export function startPartyWatch(
  getVideo: () => HTMLVideoElement | null,
  isPaused: () => boolean,
) {
  stopPartyWatch();
  try {
    const v = Number(localStorage.getItem('tq.test.partyEvery')); // tests only
    if (v > 0) PARTY_EVERY_MS = v;
  } catch {
    /* no storage */
  }
  hint = null;
  lastHash = '';
  lastNames = null;
  pending = null;
  misses = 0;
  partySeen.value = null;
  partySeenAt.value = 0;
  const run = () => {
    const v = getVideo();
    if (!v || busy || isPaused() || !v.videoWidth) return;
    busy = true;
    void tick(v)
      .catch(() => undefined)
      .finally(() => {
        busy = false;
      });
  };
  setTimeout(run, 1500);
  timer = setInterval(run, PARTY_EVERY_MS);
}

export function stopPartyWatch() {
  if (timer) clearInterval(timer);
  timer = null;
  partySeen.value = null;
}
