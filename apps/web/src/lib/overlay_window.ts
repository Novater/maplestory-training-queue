// Opening the overlay: an always-on-top mini window (Document Picture-in-Picture) with the
// overlay page inside it. Browsers without it get a small popup window.
import {signal} from '@preact/signals';
import {me} from './store';

/** The size the overlay last rested at, in a room or not (whichever you are now), else the last one. */
function savedSize(): {w: number; h: number} | null {
  for (const key of [
    me.value?.currentQueueId ? 'tq.ovSize.room' : 'tq.ovSize.solo',
    'tq.ovSize',
  ]) {
    try {
      const v = JSON.parse(localStorage.getItem(key)!);
      if (v.w >= 200 && v.h >= 40) return v;
    } catch {
      /* none yet */
    }
  }
  return null;
}

type DPiP = {
  window: Window | null;
  requestWindow: (o: {
    width: number;
    height: number;
    preferInitialWindowPlacement?: boolean;
  }) => Promise<Window>;
};
const dpip = () =>
  (window as unknown as {documentPictureInPicture?: DPiP})
    .documentPictureInPicture;

/** True where the overlay can stay on top of the game (desktop Chrome and Edge). */
export const overlaySupported = () => !!dpip();

/** The player's "Keep on top of the game" choice (on unless turned off). */
const keepOnTop = () => {
  try {
    return (
      JSON.parse(localStorage.getItem('tq.settings') ?? '{}').onTop !== false
    );
  } catch {
    return true;
  }
};

/** An ordinary window with the overlay in it. Must be called from a click. */
export function openPlainWindow(size?: {w: number; h: number}): boolean {
  const s = size ?? savedSize() ?? {w: 380, h: 520};
  const w = window.open(
    '/overlay.html?win=1',
    'tq-overlay',
    `popup,width=${s.w},height=${s.h}`,
  );
  if (w) overlayOpen.value = true;
  return !!w;
}

/** Whether this tab has the overlay window open right now. */
export const overlayOpen = signal(false);

/**
 * Must be called from a click (the browser only opens the window in answer to one).
 * Returns false if the browser refused.
 */
export async function openOverlayWindow(): Promise<boolean> {
  const pictureInPicture = dpip();
  const size = savedSize() ?? {w: 380, h: 520};
  // No always-on-top window here, or the player turned "Keep on top of the game" off: an
  // ordinary popup window, which Alt+Tab can switch to and from.
  if (!pictureInPicture || !keepOnTop()) return openPlainWindow(size);
  try {
    if (pictureInPicture.window) {
      // Already open: reload it so it shows whoever is signed in now (e.g. after Switch character).
      pictureInPicture.window.document
        .querySelector('iframe')
        ?.contentWindow?.location.reload();
      pictureInPicture.window.focus();
      overlayOpen.value = true;
      return true;
    }
    // Open at the size the overlay last fitted itself to (it can only resize after a click
    // inside it), not the browser's remembered size for this kind of window.
    const win = await pictureInPicture.requestWindow({
      width: size.w,
      height: size.h,
      preferInitialWindowPlacement: true,
    });
    win.document.title = 'partyquest.gg';
    win.document.body.style.cssText =
      'margin:0;background:#1e2026;overflow:hidden';
    const frame = win.document.createElement('iframe');
    frame.src = `${location.origin}/overlay.html?pip=1`;
    frame.title = 'partyquest.gg overlay';
    frame.allow = 'clipboard-write; display-capture'; // copy names to whisper; share the game window for EXP
    frame.style.cssText = 'border:0;width:100vw;height:100vh;display:block';
    win.document.body.append(frame);
    overlayOpen.value = true;
    win.addEventListener('pagehide', () => {
      overlayOpen.value = false;
    });
    return true;
  } catch {
    return false;
  }
}
