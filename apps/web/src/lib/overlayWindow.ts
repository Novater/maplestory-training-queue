// Opening the overlay: an always-on-top mini window (Document Picture-in-Picture) with the
// overlay page inside it. Browsers without it get a small popup window.
import { signal } from '@preact/signals';

type DPiP = { window: Window | null; requestWindow: (o: { width: number; height: number }) => Promise<Window> };
const dpip = () => (window as unknown as { documentPictureInPicture?: DPiP }).documentPictureInPicture;

/** True where the overlay can stay on top of the game (desktop Chrome and Edge). */
export const overlaySupported = () => !!dpip();

/** Whether this tab has the overlay window open right now. */
export const overlayOpen = signal(false);

/**
 * Must be called from a click (the browser only opens the window in answer to one).
 * Returns false if the browser refused.
 */
export async function openOverlayWindow(): Promise<boolean> {
  const d = dpip();
  if (!d) {
    const w = window.open('/overlay.html', 'tq-overlay', 'popup,width=400,height=600');
    return !!w;
  }
  try {
    if (d.window) {
      // Already open: reload it so it shows whoever is signed in now (e.g. after Switch character).
      d.window.document.querySelector('iframe')?.contentWindow?.location.reload();
      d.window.focus();
      overlayOpen.value = true;
      return true;
    }
    const win = await d.requestWindow({ width: 380, height: 520 });
    win.document.title = 'Training queue';
    win.document.body.style.cssText = 'margin:0;background:#1e2026;overflow:hidden';
    const frame = win.document.createElement('iframe');
    frame.src = `${location.origin}/overlay.html?pip=1`;
    frame.title = 'Training queue overlay';
    frame.allow = 'clipboard-write; display-capture'; // copy names to whisper; share the game window for EXP
    frame.style.cssText = 'border:0;width:100vw;height:100vh;display:block';
    win.document.body.append(frame);
    overlayOpen.value = true;
    win.addEventListener('pagehide', () => { overlayOpen.value = false; });
    return true;
  } catch {
    return false;
  }
}
