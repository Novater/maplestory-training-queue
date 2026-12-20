// "Share my EXP": the browser shares the game window (1 frame a second), and every 2 seconds
// the overlay reads LV and EXP off it and sends the raw text when it changed. The picture
// never leaves this computer. Everything shown to anyone comes back checked by the server.

import { effect, signal } from '@preact/signals';
import { entryOfUser, type RawRead } from '@tq/protocol';
import { type BarSpot, readBar } from './expRead';
import { me, queueConn, shown } from './store';

export type ShareState = 'off' | 'picking' | 'finding' | 'on' | 'lost' | 'closed' | 'denied';
export const expShare = signal<ShareState>('off');

const READ_MS = 2000;
const HEARTBEAT_MS = 20_000;

let stream: MediaStream | null = null;
let video: HTMLVideoElement | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let canvas: HTMLCanvasElement | null = null;
let spot: BarSpot | null = null;
let lastSent = '';
let lastSentAt = 0;
let misses = 0;

const send = (m: { r?: RawRead; lost?: true; off?: true }) => queueConn.value?.send({ t: 'exp', ...m });

export const canShareScreen = () => !!navigator.mediaDevices?.getDisplayMedia;

/** Ask the browser to share the game window, then start reading. Call from a click. */
export async function startExpShare() {
  if (stream) return;
  expShare.value = 'picking';
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 1, max: 2 }, displaySurface: 'window' } as MediaTrackConstraints,
      audio: false,
      // Hints (where supported): the game is a window; don't offer this tab or switching.
      ...({ selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude', monitorTypeSurfaces: 'exclude' } as object),
    });
  } catch {
    expShare.value = 'denied';
    return;
  }
  const track = stream.getVideoTracks()[0];
  track?.addEventListener('ended', () => { stopReading(); expShare.value = 'closed'; send({ lost: true }); });
  video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  await video.play().catch(() => undefined);
  canvas = document.createElement('canvas');
  spot = null; lastSent = ''; lastSentAt = 0; misses = 0;
  expShare.value = 'finding';
  readOnce();
  timer = setInterval(readOnce, READ_MS);
}

/** Stop sharing (the party row says "not sharing"). */
export function stopExpShare() {
  stopReading();
  send({ off: true });
  expShare.value = 'off';
}

/** Left the party: stop quietly (the server already ended the session). */
export function endExpShare() {
  stopReading();
  expShare.value = 'off';
}

function stopReading() {
  if (timer) clearInterval(timer);
  timer = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  video = null;
  canvas = null;
}

function readOnce() {
  const v = video;
  const c = canvas;
  if (!v || !c || !v.videoWidth) return;
  const W = v.videoWidth;
  const H = v.videoHeight;
  // Only the bar's few rows once we know where it is; the bottom of the game while looking.
  const y0 = spot ? Math.max(0, spot.y0 - 8) : Math.floor(H * 0.55);
  const y1 = spot ? Math.min(H, spot.y1 + 8) : H;
  const h = y1 - y0;
  if (h <= 0) { spot = null; return; }
  if (c.width !== W || c.height !== h) { c.width = W; c.height = h; }
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  ctx.drawImage(v, 0, y0, W, h, 0, 0, W, h);
  const img = ctx.getImageData(0, 0, W, h);
  const local = spot ? { ...spot, y0: spot.y0 - y0, y1: spot.y1 - y0 } : null;
  const r = readBar(img, local);
  const now = Date.now();
  if (!r) {
    misses++;
    if (spot && misses >= 2) spot = null; // look over the whole bottom again
    if (misses === 5) { expShare.value = 'lost'; send({ lost: true }); }
    return;
  }
  misses = 0;
  spot = { ...r.spot, y0: r.spot.y0 + y0, y1: r.spot.y1 + y0 };
  if (expShare.value === 'lost' || expShare.value === 'finding') expShare.value = expShare.value === 'lost' ? 'on' : 'finding';
  const key = JSON.stringify(r.read);
  if (key !== lastSent || now - lastSentAt >= HEARTBEAT_MS) {
    lastSent = key;
    lastSentAt = now;
    send({ r: r.read });
  }
}

// Sharing ends by itself when you leave the party (the server sends your summary).
effect(() => {
  const v = shown.value;
  const uid = me.value?.userId;
  if (expShare.peek() === 'off' || !v || !uid) return;
  const e = v.role === 'leader' ? entryOfUser(v.state, uid) : v.state.me;
  if (!e || e.state !== 'party') endExpShare();
});
