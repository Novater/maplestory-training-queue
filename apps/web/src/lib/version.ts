// Tells a page or overlay that was left open when a newer version has gone live, so the player
// can reload instead of running old code against a newer server.

import {signal} from '@preact/signals';

export const BUILD = typeof __BUILD__ === 'string' ? __BUILD__ : 'dev';
/** A newer version is live: show "Reload". */
export const updateReady = signal(false);

let last = 0;
/** Compare with /version.json (at most once a minute unless `force`). */
export async function checkVersion(force = false) {
  if (
    BUILD === 'dev' ||
    updateReady.value ||
    (!force && Date.now() - last < 60_000)
  )
    return;
  last = Date.now();
  try {
    const r = await fetch(`/version.json?t=${Date.now()}`, {cache: 'no-store'});
    const j = (await r.json()) as {v?: string};
    if (j?.v && j.v !== BUILD) updateReady.value = true;
  } catch {
    /* offline, or an old server: try again later */
  }
}

let watching = false;
/** Check every 2 minutes, when the window comes back into view, and when a connection reopens. */
export function watchVersion() {
  if (watching) return;
  watching = true;
  window.setInterval(() => void checkVersion(), 2 * 60_000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void checkVersion();
  });
}
