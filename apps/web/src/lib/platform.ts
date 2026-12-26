import {t} from './i18n';
// What differs between the browser and the Tauri overlay app: where the API is,
// how the session is kept, notifications, sound, click-through and focus.

type Invoke = <T>(
  command: string,
  args?: Record<string, unknown>,
) => Promise<T>;

interface TauriGlobal {
  core: {invoke: Invoke};
  event: {
    listen: (
      name: string,
      callback: (e: {payload: unknown}) => void,
    ) => Promise<() => void>;
  };
}

const tauriWindow = window as unknown as {__TAURI__?: TauriGlobal};
export const tauri: TauriGlobal | null = tauriWindow.__TAURI__ ?? null;
export const isTauri = !!tauri;

const SETTINGS_KEY = 'tq.settings';
export interface LocalSettings {
  apiBase: string;
  opacity: number;
  expanded: boolean;
  /** Folded down to a one-line bar. */ collapsed?: boolean;
  sound: boolean;
  v?: number;
  /** Show "(shortcut: X)" labels; unset = only for the first few sessions. */ hints?: boolean;
  /** Offer to share EXP whenever you're in a party (on unless turned off). */ shareExp?: boolean;
  /** A leader's controls hidden for now (they see the players' view). */ leadQuiet?: boolean;
  /** Stay on top of the game (default). Off: an ordinary window you can Alt+Tab to. */ onTop?: boolean;
  /** Overlay colours: dark (default), light, or follow the computer. */ theme?: Theme;
}

export type Theme = 'light' | 'dark' | 'system';
const darkQuery =
  typeof matchMedia === 'function'
    ? matchMedia('(prefers-color-scheme: dark)')
    : null;
/** Put the overlay in its light or dark colours (the website is always dark). */
export function applyTheme(t: Theme = loadSettings().theme ?? 'dark') {
  const dark = t === 'dark' || (t === 'system' && !!darkQuery?.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
}
/** Keep following the computer's setting while "Match my computer" is chosen. */
export function watchTheme() {
  darkQuery?.addEventListener('change', () => applyTheme());
  applyTheme();
}

/** v2: the overlay opens in the expanded view; a compact choice saved since then is kept. */
export function loadSettings(): LocalSettings {
  const defaults: LocalSettings = {
    apiBase: import.meta.env.VITE_API_BASE ?? '',
    opacity: 0.5,
    expanded: true,
    sound: true,
    v: 2,
  };
  try {
    const saved = JSON.parse(
      localStorage.getItem(SETTINGS_KEY) ?? '{}',
    ) as Partial<LocalSettings>;
    if (saved.v !== 2) delete saved.expanded;
    return {...defaults, ...saved, v: 2};
  } catch {
    return defaults;
  }
}
export function saveSettings(s: LocalSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* private mode */
  }
}

/** Origin of the API. Same origin on the web; configured in the overlay app. */
export function apiBase(): string {
  return isTauri ? loadSettings().apiBase.replace(/\/$/, '') : '';
}

// ---------- session token (overlay only; the web uses an HTTP-only cookie) ----------

let tokenCache: string | null | undefined;
export async function getToken(): Promise<string | null> {
  if (!isTauri) return null;
  if (tokenCache === undefined)
    tokenCache = await tauri!.core
      .invoke<string | null>('get_token')
      .catch(() => null);
  return tokenCache;
}
export async function setToken(t: string | null) {
  tokenCache = t;
  if (isTauri)
    await tauri!.core.invoke('set_token', {token: t}).catch(() => undefined);
}

/** Overlay sign-in: the app opens the system browser and waits for the token on a loopback port. */
export async function overlaySignIn(
  provider: 'google' | 'discord' | 'dev',
  invite: string,
  devName = '',
): Promise<string> {
  return tauri!.core.invoke<string>('sign_in', {
    apiBase: apiBase(),
    provider,
    invite,
    devName,
  });
}

// ---------- alerts ----------

let audio: AudioContext | null = null;
/** A short two-tone chime, generated so no audio file ships with the app. */
export function chime() {
  if (!loadSettings().sound) return;
  try {
    audio ??= new AudioContext();
    const now = audio.currentTime;
    for (const [frequency, offset] of [
      [880, 0],
      [1320, 0.14],
    ] as const) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.frequency.value = frequency;
      g.gain.setValueAtTime(0.0001, now + offset);
      g.gain.exponentialRampToValueAtTime(0.25, now + offset + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.25);
      o.connect(g).connect(audio.destination);
      o.start(now + offset);
      o.stop(now + offset + 0.3);
    }
  } catch {
    /* no audio */
  }
}

/** A short rising fanfare for a level-up in the party. */
export function fanfare() {
  if (!loadSettings().sound) return;
  try {
    audio ??= new AudioContext();
    const now = audio.currentTime;
    for (const [frequency, offset, length] of [
      [523, 0, 0.12],
      [659, 0.11, 0.12],
      [784, 0.22, 0.12],
      [1047, 0.33, 0.45],
    ] as const) {
      const oscillator = audio.createOscillator();
      const g = audio.createGain();
      oscillator.type = 'triangle';
      oscillator.frequency.value = frequency;
      g.gain.setValueAtTime(0.0001, now + offset);
      g.gain.exponentialRampToValueAtTime(0.22, now + offset + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + offset + length);
      oscillator.connect(g).connect(audio.destination);
      oscillator.start(now + offset);
      oscillator.stop(now + offset + length + 0.05);
    }
  } catch {
    /* no audio */
  }
}

/** A louder, longer three-tone alarm for being called, so it can't be missed. */
export function callAlarm() {
  if (!loadSettings().sound) return;
  try {
    audio ??= new AudioContext();
    void audio.resume?.();
    const now = audio.currentTime;
    for (const [frequency, offset] of [
      [660, 0],
      [880, 0.18],
      [1175, 0.36],
      [660, 0.7],
      [880, 0.88],
      [1175, 1.06],
    ] as const) {
      const oscillator = audio.createOscillator();
      const g = audio.createGain();
      oscillator.type = 'triangle';
      oscillator.frequency.value = frequency;
      g.gain.setValueAtTime(0.0001, now + offset);
      g.gain.exponentialRampToValueAtTime(0.5, now + offset + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.22);
      oscillator.connect(g).connect(audio.destination);
      oscillator.start(now + offset);
      oscillator.stop(now + offset + 0.25);
    }
  } catch {
    /* no audio */
  }
}

export async function systemNotify(title: string, body: string) {
  title = t(title);
  body = t(body);
  if (isTauri) {
    await tauri!.core.invoke('notify', {title, body}).catch(() => undefined);
    return;
  }
  if (typeof Notification === 'undefined') return;
  if (Notification.permission === 'default')
    await Notification.requestPermission().catch(() => undefined);
  if (
    Notification.permission === 'granted' &&
    document.visibilityState !== 'visible'
  )
    new Notification(title, {body});
}

/** Flash the tab title until the page is looked at (V5). */
let flashTimer: number | null = null;
export function flashTitle(text: string) {
  text = t(text);
  if (isTauri || flashTimer !== null) return;
  const original = document.title;
  let on = false;
  flashTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible' && document.hasFocus()) {
      window.clearInterval(flashTimer!);
      flashTimer = null;
      document.title = original;
      return;
    }
    on = !on;
    document.title = on ? text : original;
  }, 1000);
}

// ---------- overlay window ----------

/** Take keyboard focus for a text field, remembering the game window (O10). */
export async function grabFocus() {
  if (isTauri) await tauri!.core.invoke('grab_focus').catch(() => undefined);
}
/** Give focus back to the window that had it before (the game). */
export async function releaseFocus() {
  if (isTauri) await tauri!.core.invoke('release_focus').catch(() => undefined);
}
/** Desktop app: stay on top of the game, or be an ordinary window (in the taskbar, Alt+Tab-able). */
export async function setOnTop(on: boolean) {
  if (isTauri)
    await tauri!.core.invoke('set_on_top', {on}).catch(() => undefined);
}
export async function hideOverlay() {
  if (isTauri) await tauri!.core.invoke('hide_overlay').catch(() => undefined);
}
export function onTauriEvent(
  name: string,
  callback: (payload: unknown) => void,
) {
  if (isTauri) void tauri!.event.listen(name, e => callback(e.payload));
}

/** A phone (or small touch tablet): the site shows the overlay's view, full-screen. */
export const isPhone = () => {
  try {
    return (
      matchMedia('(pointer: coarse)').matches &&
      Math.min(screen.width, screen.height) < 700
    );
  } catch {
    return false;
  }
};

export function setFullSite(on: boolean) {
  try {
    if (on) localStorage.setItem('tq.fullSite', '1');
    else localStorage.removeItem('tq.fullSite');
  } catch {
    /* private mode */
  }
  location.href = on ? '/' : '/overlay';
}
