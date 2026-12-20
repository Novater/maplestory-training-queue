// Opening the overlay: an always-on-top mini window (Document Picture-in-Picture) with the
// overlay page inside it. Browsers without it get a small popup window.
import { signal } from '@preact/signals';

type DPiP = { window: Window | null; requestWindow: (o: { width: number; height: number; preferInitialWindowPlacement?: boolean }) => Promise<Window> };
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
  let size = { w: 380, h: 520 };
  try { const v = JSON.parse(localStorage.getItem('tq.ovSize') ?? 'null'); if (v?.w >= 200 && v?.h >= 40) size = v; } catch { /* first time */ }
  if (!d) {
    const w = window.open('/overlay.html', 'tq-overlay', `popup,width=${size.w},height=${size.h}`);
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
    // Open at the size the overlay last fitted itself to (it can only resize after a click
    // inside it), not the browser's remembered size for this kind of window.
    const win = await d.requestWindow({ width: size.w, height: size.h, preferInitialWindowPlacement: true });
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
