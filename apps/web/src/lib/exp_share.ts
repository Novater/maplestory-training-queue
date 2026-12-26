// "Share my EXP": the browser shares the game window (1 frame a second), and every 2 seconds
// the overlay reads LV and EXP off it and sends the raw text when it changed. The picture
// never leaves this computer. Everything shown to anyone comes back checked by the server.

import {effect, signal} from '@preact/signals';
import {entryOfUser, type RawRead} from '@tq/protocol';
import type {BarSpot} from './exp_read';
import {
  addSharedGlyphs,
  lastInfo,
  lastStrip,
  onThread,
  readFrame,
  readerWhy,
  takeGlyphsToShare,
  takeWrongToReport,
} from './exp_reader';
import {api} from './api';
import {isPhone} from './platform';
import {
  detectedMap,
  mapDebug,
  mapManual,
  mapSeen,
  pickedByHand,
  startMapWatch,
  stopMapWatch,
} from './map_detect';
import {findMinimapDebug} from './map_find';
import {partyRoster, startPartyWatch, stopPartyWatch} from './party_detect';
import {
  expNote,
  expRows,
  inboxSend,
  me,
  queueConn,
  serverNow,
  shown,
  soloExp,
} from './store';

export type ShareState =
  'off' | 'picking' | 'finding' | 'on' | 'lost' | 'closed' | 'denied';
export const expShare = signal<ShareState>('off');
/** Goes up each time the game is read successfully (the overlay's heartbeat dot). */
export const readBeat = signal(0);
/** What the reader is doing, for "What the overlay sees" (stays on this computer). */
export const expDiag = signal<{
  size: string;
  why: string;
  read: RawRead | null;
  sent: number;
  reads: number;
} | null>(null);
/** While "What the overlay sees" is open: a picture of the part of the game it reads. */
export const expPeek = signal<string | null>(null);
export const expPeekOn = signal(false);
/** The shared picture is black or not changing: usually the game in (exclusive) full-screen mode. */
export const expBlank = signal(false);
let lastHash = '';
let sameFrames = 0;
let sentCount = 0;
let readCount = 0;

const READ_MS = 1000;
const HEARTBEAT_MS = 20_000;

let stream: MediaStream | null = null;
let video: HTMLVideoElement | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
/** A read is still running (on the background thread): skip ticks until it's back. */
let busy = false;
let spot: BarSpot | null = null;
let lastSent = '';
let lastSentAt = 0;
let misses = 0;
let skip = 0;
/** While looking for the bar: which band of the picture to read next (see bands()). */
let band = 0;

/** Your entry if you're in a party (a room, or a queue's spot): then that's where your session lives. */
/** Your row id in the party you're in (else your own "solo" row). */
export const myExpRowId = () => partyEntry()?.id ?? 'solo';
function partyEntry() {
  const v = shown.value,
    userId = me.value?.userId;
  const e =
    v && userId
      ? v.role === 'leader'
        ? entryOfUser(v.state, userId)
        : v.state.me
      : null;
  return e?.state === 'party' ? e : null;
}
/** Readings go to the room you're in, or to your own inbox when you train on your own. */
/** Where you say you're training ("Training at"), for your parse and report; a room's own map wins. */
export const trainAt = signal<string>(
  (() => {
    try {
      return localStorage.getItem('tq.trainAt') ?? '';
    } catch {
      return '';
    }
  })(),
);
/** Set the map: `auto` when the minimap reader found it; otherwise you picked it (detection waits until you move). */
export function setTrainAt(id: string, auto = false) {
  if (!auto) pickedByHand(id);
  trainAt.value = id;
  lastSent = ''; // the next reading goes out at once, with the map
  const ign = me.value?.profile?.ign;
  try {
    localStorage.setItem('tq.trainAt', id);
    if (ign) localStorage.setItem(`tq.trainAt.${ign.toLowerCase()}`, id); // remembered for each character
  } catch {
    /* private mode */
  }
}
// Switching characters: use the map that character trained on last.
effect(() => {
  const ign = me.value?.profile?.ign;
  if (!ign) return;
  try {
    const saved = localStorage.getItem(`tq.trainAt.${ign.toLowerCase()}`);
    if (saved !== null && saved !== trainAt.peek()) {
      trainAt.value = saved;
      lastSent = '';
    }
  } catch {
    /* private mode */
  }
});
const send = (message: {
  r?: RawRead;
  lost?: true;
  off?: true;
  fix?: true;
  hold?: true;
  resume?: true;
  reset?: true;
  end?: true;
}) => {
  // The map read off the minimap ('' in town), else the one picked by hand.
  const map = detectedMap() ?? (trainAt.value || null);
  // Who's in the in-game party, read off its HP bars ('' for none seen).
  const party = partyRoster();
  const payload = {
    t: 'exp' as const,
    ...message,
    ...(message.r && map !== null ? {map} : {}),
    ...(message.r && party !== null ? {party} : {}),
  };
  return partyEntry() ? queueConn.value?.send(payload) : inboxSend(payload);
};

/** Paused by the player: the game window stays shared, but nothing is read or sent. */
export const expPaused = signal(false);
/** Pause for a town run or a break: the session waits, and the average isn't dragged down. */
export function resumeExp() {
  expPaused.value = false;
  lastSent = '';
  send({resume: true});
  readOnce();
}
/** A new session from now (the old one comes back as a one-line recap). */
export function resetExp() {
  expPaused.value = false;
  lastSent = '';
  send({reset: true});
  readOnce();
}

/** Your session on the server is live, or stopped less than half an hour ago. */
function recentSession() {
  const e = partyEntry();
  const r = e ? expRows.value[e.id] : (soloExp.value ?? undefined);
  if (!r?.me) return false;
  if (r.st === 'live' || r.held) return true;
  return !!r.awayAt && serverNow() - r.awayAt < 30 * 60_000;
}

/** Can this browser read the game window? Never on a phone, which can't show the game anyway. */
export const canShareScreen = () =>
  !isPhone() && !!navigator.mediaDevices?.getDisplayMedia;

/** Ask the browser to share the game window, then start reading. Call from a click. */
/** Start sharing. `fresh`: a new session (nothing carries over); Share again keeps the session. */
export async function startExpShare(fresh = true) {
  loadSharedGlyphs();
  if (stream) return;
  expShare.value = 'picking';
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      // Full size: by default the browser may shrink a big window, which blurs the game's small digits.
      video: {
        frameRate: {ideal: 2, max: 3},
        width: {ideal: 4096},
        height: {ideal: 4096},
        displaySurface: 'window',
      } as MediaTrackConstraints,
      audio: false,
      // Hints (where supported): the game is a window; don't offer this tab or switching.
      ...({
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'exclude',
        monitorTypeSurfaces: 'exclude',
      } as object),
    });
  } catch {
    expShare.value = 'denied';
    return;
  }
  const track = stream.getVideoTracks()[0];
  // If the browser still sends it smaller than it is, ask once more for full size.
  try {
    void track?.applyConstraints({
      width: {ideal: 4096},
      height: {ideal: 4096},
      frameRate: {ideal: 2, max: 3},
    });
  } catch {
    /* fine */
  }
  track?.addEventListener('ended', () => {
    stopReading();
    expShare.value = 'closed';
    send({lost: true});
  });
  video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  await video.play().catch(() => undefined);
  busy = false;
  spot = null;
  band = 0;
  lastSent = '';
  lastSentAt = 0;
  misses = 0;
  sentCount = 0;
  readCount = 0;
  expDiag.value = null;
  expBlank.value = false;
  sameFrames = 0;
  expShare.value = 'finding';
  // Starting to share is a new session, unless your last one is still recent: sharing again after
  // reloading the overlay (an update) or re-picking the window carries on where you were. Reset
  // starts over on purpose; an old session (half an hour gone) starts over by itself.
  if (fresh && !recentSession()) send({off: true});
  readOnce();
  timer = setInterval(readOnce, READ_MS);
  startMapWatch(
    () => video,
    () => expPaused.value,
    id => {
      if (id !== null) setTrainAt(id, true);
    },
  );
  startPartyWatch(
    () => video,
    () => expPaused.value,
  );
}

/** Pick the window again (after an issue): stops this share and opens the browser's box. From a click. */
export async function reshareExp() {
  stopReading();
  expShare.value = 'off';
  await startExpShare(false);
}

/** Stop sharing (the party row says "not sharing"). */
/** End session: the server saves it and sends the summary with its report link; reading stops. */
/** Ended with End: the game window stays shared (nothing is read) so a new session starts in one click. */
export const expEnded = signal(false);
export function endExp() {
  send({end: true});
  expPaused.value = true; // stops reading and sending
  expEnded.value = true;
}
/** A new session on the window that's still shared. */
export function newSession() {
  expEnded.value = false;
  expPaused.value = false;
  lastSent = '';
  readOnce();
}

export function stopExpShare() {
  expEnded.value = false;
  stopReading();
  expPaused.value = false;
  send({off: true});
  expShare.value = 'off';
}

function stopReading() {
  stopMapWatch();
  stopPartyWatch();
  if (timer) clearInterval(timer);
  timer = null;
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  video = null;
}

/**
 * The picture split into overlapping bands of rows, bottom first: the bottom 45% (where the game's
 * bar is), then the rest from the top. Each overlaps the next by more than the bar is tall.
 */
function bands(frameHeight: number): Array<[number, number]> {
  const size = Math.max(200, Math.round(frameHeight * 0.2));
  const lap = Math.max(110, Math.round(frameHeight * 0.08));
  const out: Array<[number, number]> = [];
  const mid = Math.floor(frameHeight * 0.55);
  for (let y = frameHeight; y > mid; y -= size - lap)
    out.push([Math.max(0, y - size), y]);
  for (let y = 0; y < mid + lap; y += size - lap)
    out.push([y, Math.min(frameHeight, y + size)]);
  return out;
}

function readOnce() {
  if (busy) return;
  busy = true;
  void readTick().finally(() => {
    busy = false;
  });
}

async function readTick() {
  const videoElement = video;
  if (!videoElement || expPaused.value) return;
  // Not finding the bar: look every 6 seconds instead of 2, to stay light on the computer.
  if (misses > 5 && ++skip % 3) return;
  if (!videoElement.videoWidth) {
    expDiag.value = {
      size: 'no picture yet',
      why: 'the browser hasn’t sent a picture of the window yet',
      read: null,
      sent: sentCount,
      reads: readCount,
    };
    return;
  }
  const width = videoElement.videoWidth;
  const height = videoElement.videoHeight;
  // Only the bar's few rows once we know where it is. While looking, one band of the picture per
  // read (the bottom first, where the bar usually is, then the rest): reading a whole big window
  // at once took long enough to make the overlay stutter every second.
  const bandList = spot ? null : bands(height);
  const currentBand = bandList ? bandList[band % bandList.length] : null;
  const y0 = spot ? Math.max(0, spot.y0 - 8) : currentBand![0];
  const y1 = spot ? Math.min(height, spot.y1 + 8) : currentBand![1];
  const bandHeight = y1 - y0;
  if (bandHeight <= 0) {
    spot = null;
    return;
  }
  const local = spot ? {...spot, y0: spot.y0 - y0, y1: spot.y1 - y0} : null;
  const {r, why, stats} = await readFrame(videoElement, y0, bandHeight, local);
  if (videoElement !== video) return; // stopped sharing while it read
  const now = Date.now();
  readCount++;
  if (expPeekOn.value) {
    // A small copy of what was read, for the player only.
    const partCanvas = document.createElement('canvas');
    partCanvas.width = Math.min(width, 760);
    partCanvas.height = Math.round((bandHeight * partCanvas.width) / width);
    partCanvas
      .getContext('2d')
      ?.drawImage(
        videoElement,
        0,
        y0,
        width,
        bandHeight,
        0,
        0,
        partCanvas.width,
        partCanvas.height,
      );
    expPeek.value = partCanvas.toDataURL('image/jpeg', 0.8);
  }
  expDiag.value = {
    size: `${width}×${height}`,
    why: r ? '' : why || 'no status bar found',
    read: r?.read ?? null,
    sent: sentCount,
    reads: readCount,
  };
  // A black picture, or one that never changes: the browser can't see a full-screen game.
  sameFrames = !r && stats.hash === lastHash ? sameFrames + 1 : 0;
  lastHash = stats.hash;
  expBlank.value = !r && (stats.bright < 8 || sameFrames >= 10);
  if (!r) {
    misses++;
    if (bandList) band++;
    if (spot && misses >= 2) {
      spot = null;
      band = 0;
    } // look over the picture again, bottom first
    // "Lost" once a whole pass over the picture found nothing (at least 5 reads).
    if (misses === Math.max(5, bands(height).length)) {
      expShare.value = 'lost';
      send({lost: true});
    }
    return;
  }
  misses = 0;
  readBeat.value++;
  spot = {...r.spot, y0: r.spot.y0 + y0, y1: r.spot.y1 + y0};
  if (expShare.value === 'lost' || expShare.value === 'finding')
    expShare.value = expShare.value === 'lost' ? 'on' : 'finding';
  // The player told us their level (we can't read it, and the EXP number is hidden): send it
  // until the server has taken a reading. After that it follows the level itself.
  // Done once the server has a reading; a correction gives up after 30 s (the EXP number, when
  // it shows, can prove the level, and then the server keeps it).
  if (
    levelHint &&
    ((!expNote.value && sentWithHint) || (hintForce && Date.now() > fixUntil))
  ) {
    levelHint = null;
    sentWithHint = false;
    hintForce = false;
  }
  let read = r.read;
  lastRead = r.read;
  shareGlyphs();
  if (levelHint && hintForce) {
    read = {...read, lv: [String(levelHint)]};
    sentWithHint = true;
  } else if (
    levelHint &&
    (!read.lv.length || read.lv.every(x => x.includes('?')))
  ) {
    const hint = String(levelHint);
    const fits =
      !read.lv.length ||
      read.lv.some(
        p =>
          p.length === hint.length &&
          [...p].every((digit, i) => digit === '?' || digit === hint[i]),
      );
    if (fits) {
      read = {...read, lv: [hint]};
      sentWithHint = true;
    }
  }
  const key = JSON.stringify(read);
  if (key !== lastSent || now - lastSentAt >= HEARTBEAT_MS) {
    lastSent = key;
    lastSentAt = now;
    sentCount++;
    send({r: read});
  }
}

/** Learn the digit shapes other players' overlays agreed on, once per page. */
let sharedLoaded = false;
function loadSharedGlyphs() {
  if (sharedLoaded) return;
  sharedLoaded = true;
  void api<{glyphs: Record<string, string[][]>}>('/api/exp/glyphs')
    .then(r => addSharedGlyphs(r.glyphs ?? {}))
    .catch(() => {
      sharedLoaded = false;
    });
}
let sharing = false;
/** Send shapes this overlay learned, so other overlays can learn them too. */
function shareGlyphs() {
  if (sharing) return;
  const g = takeGlyphsToShare();
  const wrong = takeWrongToReport();
  if (!g.length && !wrong.length) return;
  sharing = true;
  void api('/api/exp/glyphs', {method: 'POST', json: {glyphs: g, wrong}})
    .catch(() => undefined)
    .finally(() => {
      sharing = false;
    });
}

let levelHint: number | null = null;
let sentWithHint = false;
let hintForce = false;
let fixUntil = 0;
let lastRead: RawRead | null = null;
/**
 * The player says the level shown is wrong: the server starts their session over from this level,
 * and it's sent with every reading until the server has confirmed it.
 */
export function fixLevel(level: number) {
  levelHint = level;
  hintForce = true;
  sentWithHint = false;
  lastSent = '';
  fixUntil = Date.now() + 30_000;
  expNote.value = 'checking your level';
  if (lastRead) {
    send({r: {...lastRead, lv: [String(level)]}, fix: true});
    sentWithHint = true;
  }
}
/** Use this level until the server has a reading (it can't be read from the game yet). */
export function setLevelHint(level: number) {
  levelHint = level;
  sentWithHint = false;
  lastSent = '';
}

// Leaving a room doesn't stop sharing: your session carries on, on your own (your inbox keeps it).
// Leaving a queue's spot ends that session; the next reading starts a new one on your own.

/** "Save this picture": the exact strip the reader got, full size, as a file on this computer. */
export async function saveExpPicture() {
  const source = await lastStrip();
  if (!source) return;
  const width = (source as {width: number}).width,
    height = (source as {height: number}).height;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d')?.drawImage(source, 0, 0);
  canvas.toBlob(b => {
    if (!b) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = `exp-bar-${width}x${height}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }, 'image/png');
}

/** Everything needed to see why the EXP reader struggled, sent from the overlay in one go. */
export async function sendExpReport(note: string): Promise<boolean> {
  const videoElement = video;
  // A fresh picture of the bottom of the game window (the bar and around it), not just the strip.
  let image: string | undefined;
  let size = '';
  if (videoElement && videoElement.videoWidth) {
    const width = videoElement.videoWidth,
      height = videoElement.videoHeight;
    const y0 = Math.floor(height * 0.55);
    const canvas = document.createElement('canvas');
    // Under it, the exact pixels the reader last worked on: they can differ from a fresh
    // picture (some browsers give the reader duller colours).
    const firstStrip = await lastStrip();
    const strip =
      firstStrip && (firstStrip as {width: number}).width === width
        ? (firstStrip as HTMLCanvasElement | ImageBitmap)
        : null;
    canvas.width = width;
    canvas.height = height - y0 + (strip ? strip.height + 4 : 0);
    const context = canvas.getContext('2d');
    context?.drawImage(
      videoElement,
      0,
      y0,
      width,
      height - y0,
      0,
      0,
      width,
      height - y0,
    );
    if (context && strip) {
      context.fillStyle = '#ff00ff';
      context.fillRect(0, height - y0, width, 4);
      context.drawImage(strip, 0, height - y0 + 4);
    }
    size = `${width}x${height}`;
    image = canvas.toDataURL('image/png');
    if (image.length > 1_500_000) image = canvas.toDataURL('image/jpeg', 0.92);
    if (image.length > 1_500_000) {
      const d = document.createElement('canvas');
      d.width = Math.round(width / 2);
      d.height = Math.round((height - y0) / 2);
      d.getContext('2d')?.drawImage(canvas, 0, 0, d.width, d.height);
      image = d.toDataURL('image/jpeg', 0.9);
    }
  }
  const track = stream?.getVideoTracks()[0];
  const initialView = shown.value;
  const userId = me.value?.userId;
  const entry =
    initialView && userId
      ? initialView.role === 'leader'
        ? entryOfUser(initialView.state, userId)
        : initialView.state.me
      : null;
  const info = {
    state: expShare.value,
    frame: size,
    picture: image
      ? 'bottom 45% of the shared window, then (under a pink line) the reader’s last strip'
      : 'none',
    track: track?.getSettings ? track.getSettings() : null,
    spot,
    misses,
    diag: expDiag.value,
    why: readerWhy(),
    reader: {...lastInfo, thread: onThread()},
    serverNote: expNote.value,
    row: entry ? (expRows.value[entry.id] ?? null) : null,
    blank: expBlank.value,
    learnedLevelDigits: (() => {
      try {
        return Object.keys(
          JSON.parse(localStorage.getItem('tq.lvGlyphs') ?? '{}'),
        ).length;
      } catch {
        return 0;
      }
    })(),
    browser: navigator.userAgent,
    dpr: devicePixelRatio,
    screen: `${screen.width}x${screen.height}`,
    app:
      (
        document.querySelector(
          'script[type=module][src]',
        ) as HTMLScriptElement | null
      )?.src
        .split('/')
        .pop() ?? '',
    at: new Date().toISOString(),
  };
  try {
    await api('/api/bugs', {
      method: 'POST',
      json: {kind: 'exp', note, info, image},
    });
    return true;
  } catch {
    return false;
  }
}

/** The whole shared window, full size, as a canvas (for a map problem report). */
function wholeFrame(): HTMLCanvasElement | null {
  const v = video;
  if (!v || !v.videoWidth) return null;
  const c = document.createElement('canvas');
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  c.getContext('2d')?.drawImage(v, 0, 0);
  return c;
}

/** A map problem report: a picture of the whole game window and what the map reader saw. */
export async function sendMapReport(note: string): Promise<boolean> {
  const canvas = wholeFrame();
  let image: string | undefined;
  let finder: unknown = null;
  if (canvas) {
    const context = canvas.getContext('2d', {willReadFrequently: true});
    try {
      if (context)
        finder = findMinimapDebug(
          context.getImageData(0, 0, canvas.width, canvas.height),
        );
    } catch (error) {
      finder = String(error);
    }
    // As exact as fits: PNG, else a sharp JPEG, else half size.
    image = canvas.toDataURL('image/png');
    for (const q of [0.95, 0.88])
      if (image.length > 1_500_000) image = canvas.toDataURL('image/jpeg', q);
    if (image.length > 1_500_000) {
      const d = document.createElement('canvas');
      d.width = Math.round(canvas.width / 2);
      d.height = Math.round(canvas.height / 2);
      d.getContext('2d')?.drawImage(canvas, 0, 0, d.width, d.height);
      image = d.toDataURL('image/jpeg', 0.92);
    }
  }
  const track = stream?.getVideoTracks()[0];
  const info = {
    state: expShare.value,
    seen: mapSeen.value,
    manual: mapManual.value,
    detected: detectedMap(),
    trainAt: trainAt.value,
    reader: {...mapDebug},
    finder,
    picture: image
      ? `the whole shared window${image.startsWith('data:image/png') ? ' (PNG, exact)' : ' (JPEG)'}`
      : 'none',
    track: track?.getSettings ? track.getSettings() : null,
    browser: navigator.userAgent,
    dpr: devicePixelRatio,
    screen: `${screen.width}x${screen.height}`,
    app:
      (
        document.querySelector(
          'script[type=module][src]',
        ) as HTMLScriptElement | null
      )?.src
        .split('/')
        .pop() ?? '',
    at: new Date().toISOString(),
  };
  try {
    await api('/api/bugs', {
      method: 'POST',
      json: {kind: 'map', note, info, image},
    });
    return true;
  } catch {
    return false;
  }
}
