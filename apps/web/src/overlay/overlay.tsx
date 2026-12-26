// The game overlay: every key flow in a small see-through panel (O1–O12).

import {roomRows} from './meter';
import {lang, setLang} from '../lib/i18n';
import {insideRoom, entryOfUser} from '@tq/protocol';
import {signal} from '@preact/signals';
import {useEffect, useRef, useState} from 'preact/hooks';
import {
  ApiError,
  api,
  codeSignIn,
  getProviders,
  quickStart,
  signInUrl,
  type MeInfo,
} from '../lib/api';
import {
  grabFocus,
  hideOverlay,
  isPhone,
  isTauri,
  loadSettings,
  onTauriEvent,
  overlaySignIn,
  releaseFocus,
  saveSettings,
  setOnTop,
  setToken,
  tauri,
  applyTheme,
} from '../lib/platform';
import {openOverlayWindow, openPlainWindow} from '../lib/overlay_window';
import {
  expRows,
  act,
  copyMode,
  setCopyMode,
  closeQueue,
  errorText,
  loadMe,
  lobby,
  me,
  openQueue,
  queueConn,
  queueId,
  accounts,
  choosing,
  markPicked,
  switchCharacter,
  reconnecting,
  shown,
  signOut,
  snack,
  toast,
  useLobbyFeed,
  partyNames,
  leftRoom,
  roomCount,
  roomFull,
  setLeftRoom,
  soloExp,
  loadLastSession,
} from '../lib/store';
import {AccountPicker, ClaimIgn, Icon, TextField, useTick} from '../ui/kit';
import {canShareScreen, expShare, myExpRowId} from '../lib/exp_share';
import {fitHeight} from '../lib/fit';
import {
  expStatus,
  ttlText,
  fmtExp,
  fmtMin,
  MiniExpLine,
  LevelUpBanners,
  LastSessionCard,
  MyExp,
  ExpMirror,
  PhoneCodeLazy,
  useLevelUps,
} from '../ui/exp';
import {RoomHost, RoomMember, RoomMenu, broughtNote} from './room';
import {MushroomHouse, Wordmark, roomWhere} from '../ui/brand';
import {playerLink} from '../lib/copy';
import {updateReady} from '../lib/version';
import {LinkDiscord, NewQueueDialog} from '../ui/shared';

/** The window the overlay is drawn in: this tab, or a Document Picture-in-Picture window. */
const hostWin = signal<Window>(window);
/** Already inside the always-on-top window opened from the web app. */
let lastFit = 0;
let fitTimer = 0;
let lastSetWidth = 0; // the width we last set (so our own resizes aren't taken as the player's)
let lastSetHeight = 0; // and the height
/**
 * "Up to my height": once the player drags the window's height, that's the tallest it gets. It
 * still shrinks when there's less to show (no empty space), and anything taller scrolls inside it
 * (your card stays put). "Fit to content" grows it to fit everything again.
 */
const keepSize = signal(
  (() => {
    try {
      return localStorage.getItem('tq.ovKeep2') === '1';
    } catch {
      return false;
    }
  })(),
);
let maxHeight = (() => {
  try {
    return Number(localStorage.getItem('tq.ovMaxH')) || 0;
  } catch {
    return 0;
  }
})();
function setKeep(on: boolean, h?: number) {
  keepSize.value = on;
  if (h) maxHeight = Math.round(h);
  try {
    localStorage.setItem('tq.ovKeep2', on ? '1' : '0');
    if (h) localStorage.setItem('tq.ovMaxH', String(maxHeight));
  } catch {
    /* private mode */
  }
}
/** How tall the overlay is with nothing cut off (measured at width w, without the scrolling layout). */
function contentHeight(element: HTMLElement, width?: number): number {
  const fill = element.classList.contains('overlay-fill');
  const savedMinHeight = element.style.minHeight,
    savedWidth = element.style.width;
  if (fill) element.classList.remove('overlay-fill');
  element.style.minHeight = '0px';
  if (width) element.style.width = `${width}px`;
  const h = Math.ceil(element.getBoundingClientRect().height) + 2;
  element.style.minHeight = savedMinHeight;
  element.style.width = savedWidth;
  if (fill) element.classList.add('overlay-fill');
  return h;
}
const MIN_WIDTH = 300,
  MAX_WIDTH = 560,
  MINI_WIDTH = 250;
/** The overlay's width: what the player chose (or 380), or the small bar's. */
function wantWidth(): number {
  if (loadSettings().collapsed) return MINI_WIDTH;
  const w = Number(localStorage.getItem('tq.ovWidth'));
  return w >= MIN_WIDTH && w <= MAX_WIDTH ? w : 380;
}
/** Parts that won't be there when the overlay opens again (share prompts, the EXP panels, toasts). */
// Your EXP card, the phone tip and panel, the party prompt and finished-session cards won't be there
// when the overlay opens again either (the game window has to be shared again).
const TRANSIENT =
  '.exp-found, .exp-panel-peek, .exp-panel-card:not(.xp-ask), .exp-panel-warn-row, .snack, .dialog, .exp-mine, .phone-tip, .phone-card, .exp-meter-party, .exp-done';
/**
 * The size for the next window: the overlay as it is now minus the temporary parts. Saved when
 * the window closes, so a window that grew while sharing EXP doesn't reopen too tall.
 */
function saveRestingSize(element: HTMLElement | null, host: Window = window) {
  if (!element) return;
  try {
    if (keepSize.value) {
      // Your size: open at it again.
      const size = JSON.stringify({w: host.innerWidth, h: host.innerHeight});
      localStorage.setItem('tq.ovSize', size);
      localStorage.setItem(
        me.value?.currentQueueId ? 'tq.ovSize.room' : 'tq.ovSize.solo',
        size,
      );
      return;
    }
    const width = wantWidth();
    const savedMinHeight = element.style.minHeight,
      savedWidth = element.style.width;
    element.style.minHeight = '0px';
    element.style.width = `${width}px`;
    // Hide the temporary parts for a moment and measure what's left (nothing is drawn in between).
    const hidden = Array.from(
      element.querySelectorAll<HTMLElement>(TRANSIENT),
    ).map(x => {
      const d = x.style.display;
      x.style.display = 'none';
      return [x, d] as const;
    });
    const height = Math.ceil(element.getBoundingClientRect().height) + 2;
    hidden.forEach(([x, d]) => {
      x.style.display = d;
    });
    element.style.minHeight = savedMinHeight;
    element.style.width = savedWidth;
    const min = element.classList.contains('overlay-mini') ? 40 : 200;
    const size = JSON.stringify({
      w: width,
      h: Math.max(min, Math.min(screen.availHeight - 40, Math.round(height))),
    });
    localStorage.setItem('tq.ovSize', size);
    // In a room or not: kept apart, so a busy room doesn't make the next solo window too tall (and back).
    localStorage.setItem(
      me.value?.currentQueueId ? 'tq.ovSize.room' : 'tq.ovSize.solo',
      size,
    );
  } catch {
    /* private mode */
  }
}
/** Resize the window to the overlay: width and height together, in one call. */
function fitWindow(element: HTMLElement | null, host: Window) {
  if (!element) return;
  try {
    const width = wantWidth();
    const height = contentHeight(element, width); // at the width it's about to have
    // With a height of the player's, never taller than it.
    const avail =
      keepSize.value && maxHeight
        ? Math.min(host.screen.availHeight, maxHeight + 40)
        : host.screen.availHeight;
    const wantedHeight = fitHeight({
      content: height,
      now: host.innerHeight,
      nowW: host.innerWidth,
      w: width,
      avail,
      mini: element.classList.contains('overlay-mini'),
    });
    if (wantedHeight === null) {
      lastSetHeight = host.innerHeight;
      return;
    }
    const previous = [lastFit, lastSetWidth, lastSetHeight];
    lastFit = Date.now();
    lastSetWidth = width;
    lastSetHeight = wantedHeight;
    try {
      host.resizeTo(
        width + (host.outerWidth - host.innerWidth),
        wantedHeight + (host.outerHeight - host.innerHeight),
      );
    } catch {
      // Refused (the always-on-top window, with no click just before): the next click fits it.
      [lastFit, lastSetWidth, lastSetHeight] = previous;
    }
  } catch {
    /* a normal tab can't be resized */
  }
}
const inPip = new URLSearchParams(location.search).get('pip') === '1';
/** On a phone the overlay is the whole page (there's no game to sit on top of). */
const phone = !isTauri && !inPip && isPhone();
const canPopOut = !isTauri && !inPip && 'documentPictureInPicture' in window;
/** Opened as an ordinary window because "Keep on top of the game" is off. */
const inPlainWin = new URLSearchParams(location.search).get('win') === '1';

type OpenDialog = null | {k: 'new'} | {k: 'settings'};

export function Overlay() {
  const [settings, setSettings] = useState(loadSettings);
  const [openDialog, setOpenDialog] = useState<OpenDialog>(null);
  const panel = useRef<HTMLDivElement>(null);
  const update = (p: Partial<typeof settings>) => {
    const n = {...settings, ...p};
    setSettings(n);
    saveSettings(n);
  };
  // Desktop app: it starts on top (its config); apply the player's choice if they turned that off.
  useEffect(() => {
    if (isTauri && settings.onTop === false) void setOnTop(false);
  }, []);
  // Fit the pop-out window to the overlay after each click or key (resizing needs a user action):
  // width from the saved width (or the small bar's), height from the content. One resize call per
  // action, since the always-on-top window allows only one.
  useEffect(() => {
    if (isTauri) return;
    const host = inPip ? window.parent : window;
    // Fit just after a click or key, and again a little later: what a click changes often arrives
    // from the server a moment after it (a finished session, a room you joined), and the
    // always-on-top window still lets us resize for a few seconds after the click.
    let later: number[] = [];
    // The always-on-top window allows ONE resize per click (or key), within ~5 s of it. So there we
    // don't resize at once: we wait until what the click changed has settled (a panel that loads, an
    // answer from the server), then resize once. Other windows resize as often as they like.
    let actAt = 0,
      settleT = 0,
      capT = 0;
    const settled = () => {
      clearTimeout(settleT);
      fitWindow(panel.current, host);
    }; // a no-op if it already fits, so a slower change can still use the click
    const settle = () => {
      clearTimeout(settleT);
      settleT = window.setTimeout(settled, 300);
    };
    const fit = (event?: Event) => {
      if (inPip) {
        if (event?.type !== 'pointerup' && event?.type !== 'keyup') return;
        actAt = Date.now();
        settle();
        clearTimeout(capT);
        capT = window.setTimeout(settled, 4300); // still changing: fit before the click runs out
        return;
      }
      if (fitTimer) clearTimeout(fitTimer);
      fitTimer = window.setTimeout(() => fitWindow(panel.current, host), 60);
      if (event?.type === 'pointerup' || event?.type === 'keyup') {
        later.forEach(clearTimeout);
        later = [1500, 4000].map(ms =>
          window.setTimeout(() => fitWindow(panel.current, host), ms),
        );
      }
    };
    lastSetHeight = host.innerHeight;
    // A width the player drags to (not one we set) becomes their width.
    const opened = Date.now();
    const onResize = () => {
      const width = host.innerWidth;
      // A height the player drags to: keep it (once the window has opened, and not one of ours).
      const now = Date.now();
      // Our own resizes (and the browser settling one) aren't the player's.
      if (now - opened < 2500 || now - lastFit < 700) {
        lastSetHeight = host.innerHeight;
        return;
      }
      if (
        Math.abs(host.innerHeight - lastSetHeight) > 12 &&
        !loadSettings().collapsed &&
        expShare.value !== 'picking'
      ) {
        const wasKept = keepSize.value;
        setKeep(true, host.innerHeight);
        lastSetHeight = host.innerHeight;
        if (!wasKept)
          toast(
            'It won’t grow past this height',
            {
              label: 'Fit to content',
              run: () => {
                setKeep(false);
                fitWindow(panel.current, host);
              },
            },
            6000,
          );
      }
      if (
        Math.abs(width - lastSetWidth) <= 4 ||
        loadSettings().collapsed ||
        expShare.value === 'picking'
      )
        return; // ours, or the browser's share box
      if (width >= MIN_WIDTH && width <= MAX_WIDTH)
        try {
          localStorage.setItem('tq.ovWidth', String(width));
        } catch {
          /* private mode */
        }
    };
    // The always-on-top window can only be resized just after a click or key: try at both ends of one.
    const activationEvents = ['pointerdown', 'pointerup', 'keydown', 'keyup'];
    for (const eventName of activationEvents)
      document.addEventListener(eventName, fit, true);
    host.addEventListener('resize', onResize);
    // Fit right now (a finished session, just before its report opens).
    const fitNow = () => {
      clearTimeout(settleT);
      clearTimeout(capT);
      actAt = 0;
      fitWindow(panel.current, host);
    };
    window.addEventListener('tq-fit', fitNow);
    // Closing the window: remember the size to open at next time.
    const onHide = () => saveRestingSize(panel.current, host);
    window.addEventListener('pagehide', onHide);
    host.addEventListener('pagehide', onHide);
    // Also now and then while open, in case the close isn't seen.
    const keep = window.setInterval(onHide, 15_000);
    // Whenever what's shown changes size, try to fit (pop-up windows and the desktop app allow it;
    // the always-on-top window only after a click, and then the next click does it).
    let resizeTimer = 0;
    const resizeObserver = new ResizeObserver(() => {
      if (inPip) {
        if (actAt && Date.now() - actAt < 4300) settle();
        return;
      } // a change after a click: wait for it to settle
      clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(
        () => fitWindow(panel.current, host),
        250,
      );
    });
    const body = panel.current?.querySelector('.overlay-body');
    if (body) Array.from(body.children).forEach(c => resizeObserver.observe(c));
    const mutationObserver = new MutationObserver(() => {
      resizeObserver.disconnect();
      const b = panel.current?.querySelector('.overlay-body');
      if (b) Array.from(b.children).forEach(c => resizeObserver.observe(c));
    });
    if (panel.current)
      mutationObserver.observe(panel.current, {childList: true, subtree: true});
    // Right after opening, try to fit once the overlay has drawn (browsers that still count the
    // click that opened the window allow it; the others fit on the first click).
    const early = [
      window.setTimeout(() => fitWindow(panel.current, host), 900),
      window.setTimeout(() => fitWindow(panel.current, host), 2500),
    ];
    return () => {
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      clearTimeout(resizeTimer);
      early.forEach(clearTimeout);
      clearInterval(keep);
      window.removeEventListener('pagehide', onHide);
      host.removeEventListener('pagehide', onHide);
      for (const e of activationEvents)
        document.removeEventListener(e, fit, true);
      later.forEach(clearTimeout);
      clearTimeout(settleT);
      clearTimeout(capT);
      window.removeEventListener('tq-fit', fitNow);
      host.removeEventListener('resize', onResize);
    };
  }, []);

  // Follow "my queue": the overlay keeps at most two sockets, the inbox and this queue.
  const account = me.value;
  const currentQueueId = account?.currentQueueId ?? null;
  useEffect(() => {
    if (currentQueueId && queueId.value !== currentQueueId)
      openQueue(currentQueueId);
    if (!currentQueueId && queueId.value && shown.value?.role !== 'leader') {
      const v = shown.value;
      if (!v || (v.role === 'member' && !v.state.me)) closeQueue();
    }
  }, [currentQueueId]);

  // Fit the native window to the panel.
  useEffect(() => {
    if (!isTauri || !panel.current) return;
    let ours = 0,
      wantT = 0;
    const opened = Date.now();
    const fitT = () => {
      if (!panel.current) return;
      const h = contentHeight(panel.current);
      const want = keepSize.value && maxHeight ? Math.min(h, maxHeight) : h;
      if (Math.abs(want - window.innerHeight) <= 1) return;
      ours = Date.now();
      wantT = want;
      void tauri!.core
        .invoke('fit_height', {height: want})
        .catch(() => undefined);
    };
    const resizeObserver = new ResizeObserver(fitT);
    resizeObserver.observe(panel.current);
    const watch = () => {
      const b = panel.current?.querySelector('.overlay-body');
      if (b) Array.from(b.children).forEach(c => resizeObserver.observe(c));
    };
    watch();
    const mutationObserver = new MutationObserver(watch);
    mutationObserver.observe(panel.current, {childList: true, subtree: true});
    const onResize = () => {
      const now = Date.now();
      if (
        now - opened < 2500 ||
        now - ours < 1000 ||
        Math.abs(window.innerHeight - wantT) <= 12 ||
        loadSettings().collapsed
      )
        return;
      const wasKept = keepSize.value;
      setKeep(true, window.innerHeight);
      wantT = window.innerHeight;
      if (!wasKept)
        toast(
          'It won’t grow past this height',
          {
            label: 'Fit to content',
            run: () => {
              setKeep(false);
              fitT();
            },
          },
          6000,
        );
    };
    window.addEventListener('tq-fit', fitT);
    window.addEventListener('resize', onResize);
    return () => {
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('tq-fit', fitT);
    };
  }, []);

  // Stop rendering work while hidden; reconnect quickly when shown.
  useEffect(() => {
    onTauriEvent('overlay-shown', () => queueConn.value?.kick());
    onTauriEvent('signed-in', () => void loadMe());
  }, []);

  const view = shown.value;

  const mini = !!(settings.collapsed && account);
  /** Fold to a one-line bar, or open back up (the window is fitted by the click that did it). */
  const toggleCollapse = (c: boolean) => update({collapsed: c});

  const queueView = account?.currentQueueId ? view : null; // not a queue we've left
  const title = queueView?.state.settings.room?.name ?? '';
  return (
    <div
      ref={panel}
      class={`overlay${isTauri ? '' : ' browser'}${mini ? ' overlay-mini' : ''}${keepSize.value && !mini && (isTauri || inPip || inPlainWin) ? ' overlay-fill' : ''}`}
      style={{'--alpha': String(settings.opacity)}}
    >
      <div class="overlay-bar" data-tauri-drag-region>
        <Icon name="grip" small />
        <MushroomHouse size={14} />
        <span class="overlay-title" data-tauri-drag-region>
          {title ? (
            title
          ) : account !== null ? (
            <Wordmark />
          ) : (
            <>
              <Wordmark />
              {' · sign in'}
            </>
          )}
        </span>
        {queueView?.state.settings.room && <RoomMenu />}
        {phone && (
          <a
            class="overlay-site"
            href="/"
            title="The partyquest.gg website: maps, sessions, rankings"
          >
            Website
          </a>
        )}
        <button
          class="icon-button icon-button-bar"
          type="button"
          aria-label="Settings"
          title="Settings"
          onClick={() => setOpenDialog({k: 'settings'})}
        >
          <Icon name="settings" small />
        </button>
        {account && (
          <button
            class="icon-button icon-button-bar"
            type="button"
            aria-label={
              settings.collapsed ? 'Expand overlay' : 'Collapse overlay'
            }
            title={
              settings.collapsed
                ? 'Expand: show the whole overlay'
                : 'Collapse to a small bar (just your EXP/hr)'
            }
            onClick={() => toggleCollapse(!settings.collapsed)}
          >
            <Icon name={settings.collapsed ? 'expand' : 'collapse'} small />
          </button>
        )}
        {isTauri && (
          <button
            class="icon-button"
            type="button"
            aria-label="Hide overlay"
            title="Hide (Alt+Shift+Q)"
            onClick={() => void hideOverlay()}
          >
            <Icon name="minimize" small />
          </button>
        )}
      </div>
      <Stale />
      {!mini &&
        !isTauri &&
        !inPip &&
        !inPlainWin &&
        !phone &&
        account &&
        hostWin.value === window &&
        settings.onTop !== false && <BrowserBar />}
      {!mini && inPip && isMac && <MacTip />}
      <div
        class="overlay-body"
        onScroll={keepSize.value ? moreBelow : undefined}
      >
        {updateReady.value && <UpdateBar />}
        {account && account.profile && <ExpToasts mini={mini} />}
        {mini ? (
          <MiniBody onOpen={() => toggleCollapse(false)} />
        ) : (
          <Body m={account} setDlg={setOpenDialog} />
        )}
      </div>
      {keepSize.value && !mini && <MoreBelow />}
      {!mini && isTauri && (
        <div class="overlay-foot">
          <span>Alt+Shift+Q hide</span>
          <span>Alt+Shift+C click-through</span>
        </div>
      )}
      {openDialog && (
        <Dialogs
          dlg={openDialog}
          setDlg={setOpenDialog}
          settings={settings}
          update={update}
        />
      )}
      {snack.value && (
        <div class="snack" role="status">
          <span class="grow">{snack.value.text}</span>
          {snack.value.action && (
            <button
              class="snack-action"
              type="button"
              onClick={() => snack.value?.action?.run()}
            >
              {snack.value.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** The collapsed overlay: one line with what matters now. Click it to open back up. */
function MiniBody({onOpen}: {onOpen: () => void}) {
  const view = shown.value;
  const mineId =
    view && me.value
      ? view.role === 'leader'
        ? insideRoom(view.state).find(e => e.userId === me.value!.userId)?.id
        : view.state.me?.id
      : null;
  useTick(true, 15_000);
  if (!view)
    return (
      <>
        {soloExp.value ? null : (
          <button class="mini" type="button" onClick={onOpen}>
            <span class="grow">Not in a room</span>
            <span class="muted small">Open</span>
          </button>
        )}
        <MiniExpLine eid="solo" />
      </>
    );
  const group = <MiniGroup mineId={mineId ?? null} onOpen={onOpen} />;
  if (view.state.settings.room) {
    const ids =
      view.role === 'leader'
        ? insideRoom(view.state).map(e => e.id)
        : (view.state.board?.inside ?? []).map(p => p.eid);
    const away = roomAway(view)?.size ?? 0;
    return (
      <>
        <button class="mini" type="button" onClick={onOpen}>
          <span class="grow">{`${ids.length - away} here${away ? ` · ${away} away` : ''}`}</span>
          <span class="muted small">Open</span>
        </button>
        {group ?? null}
      </>
    );
  }
  return <MiniExpLine eid="solo" />;
}

/**
 * The collapsed bar with the whole group: one short line per person sharing EXP (you first, then
 * the fastest), with their status, EXP/hr and time to the next level. On your own, it's your
 * usual EXP line (graph and tiles).
 */
/** Rooms: who the room has marked away (overlay and site closed, no EXP). Null for queues. */
function roomAway(v: typeof shown.value): Set<string> | null {
  if (!v?.state.settings.room) return null;
  return new Set(
    v.role === 'leader'
      ? insideRoom(v.state)
          .filter(e => e.awayAt)
          .map(e => e.id)
      : (v.state.board?.inside ?? []).filter(p => p.away).map(p => p.eid),
  );
}

function MiniGroup({
  mineId,
  onOpen,
}: {
  mineId: string | null;
  onOpen: () => void;
}) {
  const rows = expRows.value;
  const view = shown.value;
  const names = partyNames();
  // Everyone in the party (or the room), sharing EXP or not; for a leader, not the waiting line.
  const ids = [...names.keys()].filter(
    id => view?.role !== 'leader' || view.state.entries[id]?.state === 'party',
  );
  if (!ids.some(id => id !== mineId && rows[id]))
    return <MiniExpLine eid={mineId} />;
  // You first, then who's training (fastest first), idle, not sharing; away people go on one
  // folded line at the end, so the people actually here always get the room.
  // In a room, away means what the room says; in a queue, EXP that stopped.
  const awayIds = roomAway(view);
  const rank = (id: string) => {
    if (awayIds?.has(id)) return 3;
    const k = expStatus(rows[id])?.k;
    return k === 'tr' ? 0 : k === 'id' ? 1 : k === 'aw' && !awayIds ? 3 : 2;
  };
  const sorted = ids
    .filter(id => id !== mineId)
    .sort(
      (a, b) =>
        rank(a) - rank(b) || (rows[b]?.rate ?? 0) - (rows[a]?.rate ?? 0),
    );
  const here = [
    ...(mineId && ids.includes(mineId) ? [mineId] : []),
    ...sorted.filter(id => rank(id) !== 3),
  ];
  const away = sorted.filter(id => rank(id) === 3);
  const MAX = 8;
  const shownIds = here.slice(0, MAX);
  const more = here.length - shownIds.length;
  const training = ids.filter(id => expStatus(rows[id])?.k === 'tr').length;
  // In a room the collapsed rows rank like the meter, with the segment one tap away.
  const meter = awayIds
    ? roomRows(
        here.slice(0, MAX).map(id => ({
          eid: id,
          ign: names.get(id)!.ign,
          host: names.get(id)!.host,
          you: id === mineId,
        })),
      )
    : null;
  return (
    <div class="group-meter" aria-label="Your group's EXP">
      {meter ? (
        <>
          <div class="group-meter-header">
            <span class="group-meter-count">{`${training} of ${ids.length} training`}</span>
            <span
              class="group-meter-rate"
              title="EXP/hr over about the last 3 minutes"
            >
              EXP/hr
            </span>
            <span class="group-meter-label">EXP</span>
          </div>
          {meter.map(x => (
            <div
              key={x.eid}
              class={`group-meter-row group-meter-row-bar meter-mini${x.you ? ' meter-mini-me' : ''}`}
              title={
                x.r
                  ? `${x.ign}: Lv ${x.r.lv}${x.r.eta ? ` · Lv ${x.r.lv + 1} in ${fmtMin(x.r.eta)}` : ''}${x.r.ses ? ` · +${fmtExp(x.r.ses.g)} this session` : ''}`
                  : `${x.ign}: not sharing EXP`
              }
            >
              {x.r && (
                <span
                  class="group-meter-fill group-meter-fill-old"
                  style={{width: `${x.start}%`}}
                  aria-hidden="true"
                />
              )}
              {x.r && (
                <span
                  class="group-meter-fill"
                  style={{
                    left: `${x.start}%`,
                    width: `${Math.max(0, x.now - x.start)}%`,
                  }}
                  aria-hidden="true"
                />
              )}
              <span
                class="group-meter-star"
                aria-label={x.host ? 'Host' : undefined}
              >
                {x.host ? '★' : ''}
              </span>
              <span
                class={`group-meter-dot group-meter-dot-${expStatus(x.r)?.k ?? 'off'}`}
                role="img"
                aria-label={expStatus(x.r)?.label ?? 'Not sharing EXP'}
              />
              <span class="group-meter-name">
                {x.ign}
                {x.you ? ' (you)' : ''}
              </span>
              <span class="group-meter-rate">
                {!x.r
                  ? '—'
                  : x.r.held
                    ? 'paused'
                    : x.r.st !== 'live'
                      ? '—'
                      : x.r.idle
                        ? 'idle'
                        : x.r.now == null
                          ? '…'
                          : fmtExp(x.r.now)}
              </span>
              <span class="group-meter-label">
                {x.r ? `${x.now.toFixed(1)}%` : '—'}
              </span>
            </div>
          ))}
        </>
      ) : (
        <>
          <div class="group-meter-header">
            <span class="group-meter-count">{`${training} of ${ids.length} training`}</span>
            <span
              class="group-meter-rate"
              title="EXP/hr over about the last 3 minutes (recent kills count most)"
            >
              EXP/hr
            </span>
            <span class="group-meter-label">EXP</span>
          </div>
          {shownIds.map(id => {
            const expRow = rows[id];
            const status = expStatus(expRow);
            const statusText = expRow
              ? ttlText(expRow)
              : {txt: '—', faint: true, title: 'Not sharing EXP'};
            const who = names.get(id)!;
            const isYou = id === mineId;
            const fraction = expRow ? expRow.pct / 100 : 0;
            // The EXP bar fills the row; time to level is in the tooltip.
            return (
              <div
                key={id}
                class={`group-meter-row group-meter-row-bar${status?.k === 'pa' ? ' group-meter-row-partied' : ''}`}
                title={`${who.ign}: ${status?.label ?? 'not sharing EXP'}${expRow ? ` · Lv ${expRow.lv}${statusText.txt !== '—' ? ` · Lv ${expRow.lv + 1} in ${statusText.txt}` : ''}` : ''}`}
              >
                {expRow && (
                  <span
                    class="group-meter-fill"
                    style={{width: `${Math.min(100, fraction)}%`}}
                    aria-hidden="true"
                  />
                )}
                {awayIds ? (
                  <span
                    class="group-meter-star"
                    aria-label={who.host ? 'Host' : undefined}
                  >
                    {who.host ? '★' : ''}
                  </span>
                ) : (
                  <span
                    class={`group-meter-key ${isYou ? 'key-pink' : who.host ? 'key-yellow' : 'key-blue'}`}
                  >
                    {who.host ? '★' : ids.indexOf(id) + 1}
                  </span>
                )}
                <span
                  class={`group-meter-dot group-meter-dot-${status?.k ?? 'off'}`}
                  aria-label={status?.label ?? 'Not sharing EXP'}
                  role="img"
                />
                <span class="group-meter-name">
                  {who.ign}
                  {isYou ? ' (you)' : ''}
                </span>
                <span class="group-meter-rate">
                  {!expRow
                    ? '—'
                    : expRow.held
                      ? 'paused'
                      : expRow.st !== 'live'
                        ? '—'
                        : expRow.idle
                          ? 'idle'
                          : expRow.now == null
                            ? '…'
                            : fmtExp(expRow.now)}
                </span>
                <span class="group-meter-label">
                  {expRow ? `${fraction.toFixed(1)}%` : '—'}
                </span>
              </div>
            );
          })}
        </>
      )}
      {more > 0 && (
        <button
          class="link-style group-meter-more"
          type="button"
          onClick={onOpen}
        >{`+${more} more · show all`}</button>
      )}
      {away.length > 0 && (
        <div
          class="group-meter-away"
          title="Away: not training, overlay closed"
        >
          <span class="group-meter-dot group-meter-dot-aw" aria-hidden="true" />
          <span class="group-meter-away-label">{`Away · ${away.length}`}</span>
          <span class="group-meter-away-note">
            {away.map(id => names.get(id)!.ign).join(', ')}
          </span>
        </div>
      )}
    </div>
  );
}

function Stale() {
  const c = queueConn.value;
  useTick(!!c?.downSince.value, 2000);
  const since = c?.downSince.value;
  if (!since || Date.now() - since < 10_000) return null;
  return (
    <div class="overlay-stale" role="status">
      May be out of date · reconnecting…
    </div>
  );
}

let lastLoaded = false;
function Body({
  m,
  setDlg,
}: {
  m: MeInfo | null | undefined;
  setDlg: (d: OpenDialog) => void;
}) {
  if (m === undefined)
    return (
      <p class="muted">
        {reconnecting.value
          ? 'Reconnecting… you’re still signed in.'
          : 'Loading…'}
      </p>
    );
  if (m === null) return <OverlaySignIn />;
  if (choosing.value && accounts.value.length > 1)
    return <AccountPicker overlay />;
  if (!m.profile) return <OverlayProfile />;
  if (!lastLoaded) {
    lastLoaded = true;
    void loadLastSession();
  }
  const view = shown.value;
  const back = () => {
    closeQueue();
    if (me.value) me.value = {...me.value, currentQueueId: null};
  };
  return (
    <>
      <LastSessionCard eid={myExpRowId()} />
      {!m.currentQueueId || !view ? (
        m.currentQueueId ? (
          <p class="muted">Loading your room…</p>
        ) : (
          <Picker setDlg={setDlg} />
        )
      ) : view.state.settings.room && view.state.status !== 'closed' ? (
        view.role === 'leader' ? (
          <RoomHost s={view.state} />
        ) : (
          <RoomMember v={view.state} />
        )
      ) : view.state.settings.room && view.role === 'member' ? (
        <RoomMember v={view.state} />
      ) : (
        <div class="closed-note">
          <p class="closed-note-text">
            <b>
              {view.state.settings.room
                ? 'This room is closed.'
                : 'Queues are gone.'}
            </b>
            {view.state.settings.room
              ? ' Everyone in it was told.'
              : ' Train together in a room.'}
          </p>
          <button class="button button-accent" type="button" onClick={back}>
            Back
          </button>
        </div>
      )}
    </>
  );
}

/** When the window is kept small: how many people are below, with a fade (tap to scroll down). */
const below = signal(0);
function moreBelow(event?: Event) {
  const body =
    (event?.currentTarget as HTMLElement | undefined) ??
    document.querySelector<HTMLElement>('.overlay-fill .overlay-body');
  if (!body) {
    below.value = 0;
    return;
  }
  const bottom = body.getBoundingClientRect().bottom;
  below.value = Array.from(
    body.querySelectorAll('.person-row, .lobby-row'),
  ).filter(x => x.getBoundingClientRect().top > bottom - 8).length;
}
function MoreBelow() {
  useEffect(() => {
    const t = window.setInterval(() => moreBelow(), 1000);
    moreBelow();
    return () => clearInterval(t);
  }, []);
  if (!below.value) return null;
  return (
    <button
      class="overlay-more"
      type="button"
      onClick={() => {
        const b = document.querySelector<HTMLElement>(
          '.overlay-fill .overlay-body',
        );
        b?.scrollBy({top: b.clientHeight * 0.8, behavior: 'smooth'});
      }}
    >{`${below.value} more ↓`}</button>
  );
}

function UpdateBar() {
  const sharing =
    expShare.value !== 'off' &&
    expShare.value !== 'denied' &&
    expShare.value !== 'closed';
  return (
    <div class="update" role="status">
      <span class="update-icon" aria-hidden="true">
        ★
      </span>
      <span class="grow">
        <b class="update-title">New version of partyquest.gg</b>
        {sharing
          ? ' · reload when you’re ready (you’ll share EXP again)'
          : ' · reload to get it'}
      </span>
      <button
        class="button button-mini update-go"
        type="button"
        onClick={() => location.reload()}
      >
        Reload now
      </button>
    </div>
  );
}

/**
 * "★ Mochiko reached Lv 52!" for everyone in the party. Mounted whether the overlay is open or
 * collapsed (collapsed gets a slim band), and it knows names in rooms as well as queues.
 */
function ExpToasts({mini}: {mini: boolean}) {
  const v = shown.value;
  const mine =
    v && me.value
      ? v.role === 'leader'
        ? entryOfUser(v.state, me.value.userId)?.id
        : v.state.me?.id
      : null;
  useLevelUps(entryId => partyNames().get(entryId)?.ign, mine);
  return <LevelUpBanners mini={mini} />;
}

/** First-time setup right in the overlay: just the in-game name and an optional guild. */
function OverlayProfile() {
  const [ign, setIgn] = useState('');
  const [guild, setGuild] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [taken, setTaken] = useState<string | null>(null);
  const save = async (claim = false) => {
    setBusy(true);
    setError(null);
    try {
      me.value = await api<MeInfo>('/api/profile', {
        method: 'PUT',
        json: {ign, guild, claim},
      });
      setTaken(null);
    } catch (e) {
      setError(errorText(e));
      setTaken(e instanceof ApiError && e.code === 'ign_taken' ? ign : null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      class="stack"
      style={{gap: '8px'}}
      onSubmit={e => {
        e.preventDefault();
        void save();
      }}
    >
      <div class="overlay-section">
        <span class="overlay-section-title">Welcome! One quick step</span>
      </div>
      <p class="small muted">Use your in-game name so leaders can find you.</p>
      <TextField
        label="IGN"
        value={ign}
        onInput={setIgn}
        maxLength={12}
        autoFocus
        grabsFocus
      />
      <TextField
        label="Guild (optional)"
        value={guild}
        onInput={setGuild}
        maxLength={24}
        grabsFocus
      />
      {taken && taken === ign ? (
        <ClaimIgn ign={ign} busy={busy} onClaim={() => void save(true)} />
      ) : (
        error && (
          <p class="small" role="alert" style={{color: '#f28b82'}}>
            {error}
          </p>
        )
      )}
      <button
        class="button button-accent"
        type="submit"
        disabled={busy || !/^[A-Za-z0-9]{2,12}$/.test(ign)}
      >
        Save and start
      </button>
    </form>
  );
}

// ---------- sign-in from the overlay ----------

/** Sign in with Discord in a new tab; this window picks up the session when it's done. */
function discordPopup() {
  // On a phone, sign in in this tab (a second tab is easy to lose); Discord sends you back here.
  if (phone) {
    location.href = signInUrl('discord', '', '/overlay');
    return;
  }
  window.open(signInUrl('discord', ''), '_blank');
  const until = Date.now() + 5 * 60_000;
  const tick = async () => {
    try {
      await loadMe();
    } catch {
      /* not yet */
    }
    if (!me.value && Date.now() < until) setTimeout(() => void tick(), 2000);
  };
  setTimeout(() => void tick(), 3000);
}

function OverlaySignIn() {
  const [code, setCode] = useState('');
  const [prov, setProv] = useState<MeInfo['providers'] | null>(null);
  const [busy, setBusy] = useState(false);
  const [api, setApi] = useState(loadSettings().apiBase);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [needServer, setNeedServer] = useState(false);
  // Players start with just their IGN. A code or key (invite links, admins, tests) only with ?code in the address.
  const [useCode, setUseCode] = useState(false);
  const codeOk = new URLSearchParams(location.search).has('code');
  const [ign, setIgn] = useState('');
  const guild = '';
  const [signInError, setQErr] = useState<{
    code: string;
    text: string;
    ign: string;
  } | null>(null);
  useEffect(() => {
    void getProviders()
      .then(p => {
        setProv(p);
        setNeedServer(false);
      })
      .catch(() => setNeedServer(isTauri));
  }, [api]);
  const done = async () => {
    await loadMe();
    void releaseFocus();
  };
  const withCode = async () => {
    setBusy(true);
    try {
      const r = await codeSignIn(code.trim(), isTauri ? 'overlay' : 'web');
      markPicked();
      if (r.token) await setToken(r.token);
      if (r.newKey) setNewKey(r.newKey);
      else await done();
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const withProvider = async (provider: 'google' | 'discord') => {
    setBusy(true);
    try {
      await setToken(await overlaySignIn(provider, code.trim()));
      await done();
    } catch (e) {
      toast(typeof e === 'string' ? e : errorText(e));
    } finally {
      setBusy(false);
    }
  };
  if (newKey) {
    return (
      <div class="sign-in">
        <p>Your sign-in key. Save it now; it’s shown only once:</p>
        <p class="position-big">
          <b
            class="position-big-key"
            style={{fontSize: '24px', letterSpacing: '3px'}}
          >
            {newKey}
          </b>
        </p>
        <button
          class="button button-accent"
          type="button"
          onClick={() => void done()}
        >
          I’ve saved it
        </button>
      </div>
    );
  }
  if (needServer) {
    return (
      <div class="sign-in">
        <p class="small muted">Server address</p>
        <TextField
          label="App URL"
          value={api}
          onInput={setApi}
          grabsFocus
          placeholder="https://partyquest.gg"
        />
        <button
          class="button button-accent"
          type="button"
          onClick={() => {
            saveSettings({...loadSettings(), apiBase: api});
            setApi(api + '');
          }}
        >
          Connect
        </button>
      </div>
    );
  }
  if (prov?.quick && !useCode) {
    const ok = /^[A-Za-z0-9]{2,12}$/.test(ign);
    const start = async (claim = false) => {
      setBusy(true);
      setQErr(null);
      try {
        const r = await quickStart(
          ign,
          guild,
          claim,
          isTauri ? 'overlay' : 'web',
        );
        markPicked();
        if (r.token) await setToken(r.token);
        await done();
      } catch (e) {
        setQErr({
          code: e instanceof ApiError ? e.code : 'error',
          text: errorText(e),
          ign,
        });
      } finally {
        setBusy(false);
      }
    };
    const mine = signInError && signInError.ign === ign;
    return (
      <form
        class="sign-in"
        onSubmit={e => {
          e.preventDefault();
          if (ok) void start();
        }}
      >
        <div class="overlay-section">
          <span class="overlay-section-title">Join partyquest.gg</span>
        </div>
        <p class="small muted">Just your IGN. Nothing to remember.</p>
        <TextField
          label="IGN"
          value={ign}
          onInput={setIgn}
          maxLength={12}
          grabsFocus
        />
        {mine && signInError.code === 'ign_exists' ? (
          <ClaimIgn ign={ign} busy={busy} onClaim={() => void start(true)} />
        ) : mine && signInError.code === 'ign_discord' ? (
          <div class="claim-ign" role="alert">
            <p class="small">{`${ign} signs in with Discord (so nobody else can use that name).`}</p>
            {prov.discord && (
              <button
                class="button button-you"
                type="button"
                onClick={() => discordPopup()}
              >
                Sign in with Discord
              </button>
            )}
          </div>
        ) : (
          signInError && (
            <p class="small" role="alert" style={{color: '#f28b82'}}>
              {signInError.text}
            </p>
          )
        )}
        <button
          class="button button-accent"
          type="submit"
          disabled={busy || !ok}
        >
          Start
        </button>
        {codeOk && (
          <button
            class="link-style small"
            type="button"
            onClick={() => setUseCode(true)}
          >
            Have a code or key?
          </button>
        )}
      </form>
    );
  }
  return (
    <form
      class="sign-in"
      onSubmit={e => {
        e.preventDefault();
        void withCode();
      }}
    >
      <TextField
        label="Your code"
        value={code}
        onInput={v => setCode(v.toUpperCase())}
        maxLength={11}
        grabsFocus
      />
      <button
        class="button button-accent"
        type="submit"
        disabled={busy || code.replace(/[\s-]/g, '').length !== 8}
      >
        Sign in
      </button>
      {isTauri && prov?.google && (
        <button
          class="button button-out"
          type="button"
          disabled={busy}
          onClick={() => void withProvider('google')}
        >
          Continue with Google
        </button>
      )}
      {isTauri && prov?.discord && (
        <button
          class="button button-out"
          type="button"
          disabled={busy}
          onClick={() => void withProvider('discord')}
        >
          Continue with Discord
        </button>
      )}
      {!isTauri && prov?.discord && (
        <button
          class="button button-you"
          type="button"
          onClick={() => discordPopup()}
        >
          Sign in with Discord
        </button>
      )}
      <p class="small muted">
        New? Use your invite code. After that, the same code (or the key you
        were given) signs you in.
      </p>
    </form>
  );
}

// ---------- not in a queue: pick one (O8) ----------

/** "You left X after 20 min away" once, and Rejoin while that room is open. */
function LeftRoomCard() {
  const leftRoomInfo = leftRoom.value;
  if (!leftRoomInfo) return null;
  const lobbyRoom = lobby.value.get(leftRoomInfo.id);
  const open = lobbyRoom?.status === 'open';
  return (
    <>
      <div class="left-note" role="status">
        <span class="left-note-text">
          You left <b>{leftRoomInfo.name}</b> after{' '}
          {leftRoomInfo.away === 60 ? '1 hour' : `${leftRoomInfo.away} min`}{' '}
          away.
        </span>
        <button
          class="icon-button"
          type="button"
          aria-label="Dismiss"
          onClick={() => setLeftRoom(null)}
        >
          ×
        </button>
      </div>
      {open && (
        <div class="rejoin">
          <span class="room-tag">
            <MushroomHouse size={11} />
            Room
          </span>
          <span class="rejoin-title">
            <b class="rejoin-name">{leftRoomInfo.name}</b>
            <span class="rejoin-detail">{`Your last room · ${roomCount(lobbyRoom!)}`}</span>
          </span>
          <button
            class="button button-room"
            type="button"
            disabled={roomFull(lobbyRoom!)}
            onClick={() => {
              setLeftRoom(null);
              openQueue(leftRoomInfo.id);
              joinWhenReady(leftRoomInfo.id);
            }}
          >
            {roomFull(lobbyRoom!) ? 'Full' : 'Rejoin'}
          </button>
        </div>
      )}
    </>
  );
}

/** Find a party: folded to one line by default (remembered once you open it). */
const lobbyOpen = signal(
  (() => {
    try {
      return localStorage.getItem('tq.lobbyOpen') === '1';
    } catch {
      return false;
    }
  })(),
);

function Picker({setDlg}: {setDlg: (d: OpenDialog) => void}) {
  useEffect(() => useLobbyFeed(), []);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const closeSearch = () => {
    setSearching(false);
    setQuery('');
    void releaseFocus();
  };
  const needle = query.trim().toLowerCase();
  const rooms = [...lobby.value.values()].filter(
    x => x.status === 'open' && x.room,
  );
  const list = rooms
    .filter(
      x =>
        !needle ||
        x.mapName.toLowerCase().includes(needle) ||
        x.leaderIgn.toLowerCase().includes(needle) ||
        (x.room?.name.toLowerCase().includes(needle) ?? false),
    )
    .slice(0, 12);
  const open = lobbyOpen.value;
  const toggle = () => {
    lobbyOpen.value = !open;
    try {
      localStorage.setItem('tq.lobbyOpen', open ? '0' : '1');
    } catch {
      /* private mode */
    }
    if (open) closeSearch();
  };
  return (
    <>
      <LeftRoomCard />
      {canShareScreen() && (
        <>
          <div class="overlay-section">
            <span class="overlay-section-title">Your EXP</span>
          </div>
          <MyExp eid="solo" />
        </>
      )}
      {!canShareScreen() && soloExp.value && (
        <>
          <div class="overlay-section">
            <span class="overlay-section-title">Your EXP</span>
          </div>
          <ExpMirror eid="solo" />
        </>
      )}
      <div class="overlay-section overlay-section-fold">
        <button
          class="section-fold"
          type="button"
          aria-expanded={open}
          onClick={toggle}
        >
          <span class="section-fold-chevron" aria-hidden="true">
            {open ? '▾' : '▸'}
          </span>
          Find a party
        </button>
        <span class="overlay-section-row">
          <button
            class={`section-fold-count${rooms.length ? ' is-some' : ''}`}
            type="button"
            onClick={toggle}
          >
            {rooms.length
              ? `${rooms.length} ${rooms.length === 1 ? 'room' : 'rooms'} open`
              : 'No rooms open'}
          </button>
          {open && (
            <button
              class={`section-icon-button${searching ? ' is-on' : ''}`}
              type="button"
              aria-label={searching ? 'Close search' : 'Search'}
              aria-expanded={searching}
              title="Search room, map or host"
              onClick={() => (searching ? closeSearch() : setSearching(true))}
            >
              <Icon name={searching ? 'close' : 'search'} small />
            </button>
          )}
        </span>
      </div>
      {open && (
        <>
          {searching && (
            <div class="search-box">
              <Icon name="search" small />
              <input
                ref={input => {
                  if (input && !input.dataset.f) {
                    input.dataset.f = '1';
                    void grabFocus().then(() => input.focus());
                  }
                }}
                type="search"
                aria-label="Search room, map or host"
                placeholder="Room, map or host"
                value={query}
                onInput={e => setQuery((e.target as HTMLInputElement).value)}
                onKeyDown={e => {
                  if (e.key === 'Escape') closeSearch();
                }}
              />
              {query && (
                <button
                  class="search-box-close"
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQuery('')}
                >
                  ×
                </button>
              )}
            </div>
          )}
          {list.length === 0 && (
            <p class="small muted">
              {needle ? 'No rooms match.' : 'No open rooms. Start one below.'}
            </p>
          )}
          {list.map(x => {
            const full = roomFull(x);
            return (
              <div class="lobby-row lobby-row-room" key={x.id}>
                <span class="lobby-row-edge lobby-row-edge-room" />
                <div class="lobby-row-main">
                  <div class="lobby-row-name">
                    <span class="room-tag">
                      <MushroomHouse size={11} />
                      Room
                    </span>
                    {x.room!.name}
                  </div>
                  <div class="lobby-row-meta">
                    {[roomWhere(x), roomCount(x), `host ${x.leaderIgn}`]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
                <button
                  class="button button-room"
                  type="button"
                  disabled={full}
                  onClick={() => {
                    openQueue(x.id);
                    joinWhenReady(x.id);
                  }}
                >
                  {full
                    ? 'Full'
                    : soloExp.value?.me?.g
                      ? 'Join with my session'
                      : 'Join'}
                </button>
              </div>
            );
          })}
          <div class="page-eyebrow">
            <button
              class="button button-out button-room-out"
              type="button"
              onClick={() => setDlg({k: 'new'})}
            >
              <MushroomHouse size={13} /> New room
            </button>
          </div>
        </>
      )}
    </>
  );
}

function joinWhenReady(id: string) {
  let ticks = 0;
  const said = broughtNote();
  const timer = window.setInterval(() => {
    ticks += 1;
    const v = shown.value;
    if (queueId.value !== id || ticks > 40) return window.clearInterval(timer);
    if (v && v.role === 'member') {
      window.clearInterval(timer);
      if (!v.state.me) {
        act({a: 'join', want: null});
        said();
      }
    }
  }, 50);
}

// ---------- dialogs and settings ----------

function Dialogs({
  dlg,
  setDlg,
  settings,
  update,
}: {
  dlg: NonNullable<OpenDialog>;
  setDlg: (d: OpenDialog) => void;
  settings: ReturnType<typeof loadSettings>;
  update: (p: Partial<ReturnType<typeof loadSettings>>) => void;
}) {
  const close = () => setDlg(null);
  if (dlg.k === 'new')
    return (
      <NewQueueDialog
        overlay
        lobby={[...lobby.value.values()]}
        onClose={close}
        onCreated={id => {
          close();
          openQueue(id);
        }}
      />
    );
  return <SettingsDialog settings={settings} update={update} onClose={close} />;
}

/** Settings: "Your EXP on your phone" (the QR code), opened on demand. */
function SetPhone() {
  const [open, setOpen] = useState(false);
  return open ? (
    <PhoneCodeLazy onClose={() => setOpen(false)} />
  ) : (
    <button
      class="button button-out set-mine"
      type="button"
      onClick={() => setOpen(true)}
    >
      Your EXP on your phone
    </button>
  );
}

function SettingsDialog({
  settings,
  update,
  onClose,
}: {
  settings: ReturnType<typeof loadSettings>;
  update: (p: Partial<ReturnType<typeof loadSettings>>) => void;
  onClose: () => void;
}) {
  const [api, setApi] = useState(settings.apiBase);
  return (
    <div
      class="dialog-scrim"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div class="dialog" role="dialog" aria-label="Overlay settings">
        <h2 class="dialog-title">Overlay settings</h2>
        <div class="dialog-body">
          {isTauri && (
            <>
              <label class="select-label" for="op">
                How see-through: background {Math.round(settings.opacity * 100)}
                %
              </label>
              <input
                id="op"
                type="range"
                min={20}
                max={100}
                step={5}
                value={Math.round(settings.opacity * 100)}
                onInput={e =>
                  update({
                    opacity: Number((e.target as HTMLInputElement).value) / 100,
                  })
                }
              />
            </>
          )}
          {(isTauri || inPip || inPlainWin) && (
            <label class="radio-row">
              <input
                type="checkbox"
                checked={settings.onTop !== false}
                onChange={() => switchOnTop(settings.onTop === false, update)}
              />
              <span>
                <span style={{display: 'block'}}>Keep on top of the game</span>
                <span class="small muted">
                  {settings.onTop === false
                    ? 'Off: an ordinary window. Alt+Tab to it, and it goes behind the game.'
                    : 'Turn off to make it an ordinary window you can Alt+Tab to.'}
                </span>
              </span>
            </label>
          )}
          {(isTauri || inPip || inPlainWin) && (
            <div class="row" style={{gap: '8px'}}>
              <span class="small">Window size</span>
              <span
                class="segmented"
                role="radiogroup"
                aria-label="Window size"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={!keepSize.value}
                  class={keepSize.value ? '' : 'is-selected'}
                  onClick={() => {
                    setKeep(false);
                    window.dispatchEvent(new Event('tq-fit'));
                  }}
                >
                  Fit to content
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={keepSize.value}
                  class={keepSize.value ? 'is-selected' : ''}
                  onClick={() =>
                    setKeep(
                      true,
                      window.parent.innerHeight || window.innerHeight,
                    )
                  }
                >
                  Up to my height
                </button>
              </span>
            </div>
          )}
          <div class="row set-theme" style={{gap: '8px'}}>
            <span class="small">Appearance</span>
            <span class="segmented" role="radiogroup" aria-label="Appearance">
              {(
                [
                  ['light', 'Light'],
                  ['dark', 'Dark'],
                  ['system', 'Match my computer'],
                ] as const
              ).map(([theme, label]) => (
                <button
                  key={theme}
                  type="button"
                  role="radio"
                  aria-checked={(settings.theme ?? 'dark') === theme}
                  class={
                    (settings.theme ?? 'dark') === theme ? 'is-selected' : ''
                  }
                  onClick={() => {
                    update({theme: theme});
                    applyTheme(theme);
                  }}
                >
                  {label}
                </button>
              ))}
            </span>
          </div>
          {me.value?.profile && (
            <a
              class="button button-out set-mine"
              href={playerLink(me.value.profile.ign)}
              target="_blank"
              rel="noopener"
            >
              My sessions and parses ↗
            </a>
          )}
          {me.value?.profile && !phone && <SetPhone />}
          <label class="row" data-notranslate style={{gap: '8px'}}>
            <span class="small">Language / Ngôn ngữ</span>
            <select
              class="select"
              style={{width: 'auto', height: '24px'}}
              value={lang.value}
              onChange={e =>
                setLang((e.target as HTMLSelectElement).value as 'en' | 'vi')
              }
            >
              <option value="en">English</option>
              <option value="vi">Tiếng Việt</option>
            </select>
          </label>
          {shown.value?.role === 'leader' && (
            <label class="row" style={{gap: '8px'}}>
              <span class="small">Click a name to copy</span>
              <select
                class="select"
                style={{width: 'auto', height: '24px'}}
                value={copyMode.value}
                onChange={e =>
                  setCopyMode(
                    (e.target as HTMLSelectElement).value as 'w' | 'invite',
                  )
                }
              >
                <option value="w">/w Name (whisper)</option>
                <option value="invite">/invite Name (party invite)</option>
              </select>
            </label>
          )}
          <label class="radio-row">
            <input
              type="checkbox"
              checked={settings.sound}
              onChange={() => update({sound: !settings.sound})}
            />
            <span>Sound on alerts</span>
          </label>
          <label class="radio-row">
            <input
              type="checkbox"
              checked={settings.shareExp !== false}
              onChange={() => update({shareExp: settings.shareExp === false})}
            />
            <span>
              Share my EXP with the party{' '}
              <span class="small muted">
                (asked each time you’re in a party; your browser still asks
                which window)
              </span>
            </span>
          </label>
          {isTauri && (
            <TextField
              label="App URL"
              value={api}
              onInput={setApi}
              grabsFocus
            />
          )}
          {me.value && <LinkDiscord overlay />}
          {me.value && accounts.value.length > 1 && (
            <button
              class="button button-out"
              type="button"
              onClick={() => {
                switchCharacter();
                onClose();
              }}
            >
              Switch character
            </button>
          )}
          {me.value && (
            <button
              class="button button-error"
              type="button"
              onClick={() => {
                void signOut();
                onClose();
              }}
            >
              Sign out
            </button>
          )}
          <p class="small muted">
            Use the game in windowed or borderless mode; no overlay can draw
            over exclusive fullscreen. The overlay never reads or touches the
            game.
          </p>
        </div>
        <div class="dialog-actions">
          <button
            class="button button-accent"
            type="button"
            onClick={() => {
              if (isTauri && api !== settings.apiBase) {
                update({apiBase: api});
                location.reload();
              }
              onClose();
              void releaseFocus();
            }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

/** No-install option: keep the overlay on top of the game in a small always-on-top
 *  browser window (Document Picture-in-Picture, Chrome and Edge). */
const isMac = /Macintosh|Mac OS X/.test(navigator.userAgent);
/** On a Mac, a full-screen game sits in its own Space, where the always-on-top window can't appear. */
function MacTip() {
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem('tq.hideMacTip') === '1';
    } catch {
      return false;
    }
  });
  if (hidden) return null;
  const hide = () => {
    setHidden(true);
    try {
      localStorage.setItem('tq.hideMacTip', '1');
    } catch {
      /* private mode */
    }
  };
  return (
    <div class="overlay-browser-bar">
      <span class="grow">
        On a Mac, play the game in a window, not full screen (the green button):
        the overlay can’t show over full-screen apps.
      </span>
      <button
        class="icon-button"
        type="button"
        aria-label="Hide this tip"
        title="Hide"
        onClick={hide}
      >
        <Icon name="close" small />
      </button>
    </div>
  );
}

function BrowserBar() {
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem('tq.hidePopBar') === '1';
    } catch {
      return false;
    }
  });
  if (hidden) return null;
  const hide = () => {
    setHidden(true);
    try {
      localStorage.setItem('tq.hidePopBar', '1');
    } catch {
      /* private mode */
    }
  };
  return (
    <div class="overlay-browser-bar">
      {canPopOut ? (
        <>
          <span class="grow">Keep this on top of the game</span>
          <button
            class="button button-accent"
            type="button"
            onClick={() => void popOut()}
          >
            Pop out
          </button>
        </>
      ) : (
        <span class="grow">
          {/Safari/.test(navigator.userAgent) &&
          !/Chrome|Chromium|Edg/.test(navigator.userAgent)
            ? 'Safari can’t keep this on top of the game. Open the site in Chrome or Edge.'
            : 'This browser can’t keep this on top of the game. Open the site in Chrome or Edge.'}
        </span>
      )}
      <button
        class="icon-button"
        type="button"
        aria-label="Hide this tip"
        title="Hide"
        onClick={hide}
      >
        <Icon name="close" small />
      </button>
    </div>
  );
}

/**
 * Keep on top of the game, or not. The desktop app just changes its window. In the browser the
 * always-on-top window can't become an ordinary one, so this opens the overlay in the other kind
 * of window (from this click) and closes the current one.
 */
function switchOnTop(on: boolean, update: (p: {onTop?: boolean}) => void) {
  update({onTop: on});
  if (isTauri) {
    void setOnTop(on);
    return;
  }
  if (on && inPlainWin) {
    void openOverlayWindow().then(ok => {
      if (ok) window.close();
    });
  } else if (!on && inPip) {
    if (openPlainWindow()) window.parent.close();
  }
}

async function popOut() {
  const dpip = (
    window as unknown as {
      documentPictureInPicture: {
        requestWindow: (o: {width: number; height: number}) => Promise<Window>;
      };
    }
  ).documentPictureInPicture;
  const app = document.getElementById('app')!;
  const height = Math.min(
    720,
    Math.max(220, Math.ceil(app.getBoundingClientRect().height) + 4),
  );
  const win = await dpip.requestWindow({width: 380, height});
  // Same stylesheets (absolute URLs, so the fonts load) and a dark backdrop: a
  // picture-in-picture window can't be see-through like the desktop app.
  for (const link of document.querySelectorAll<HTMLLinkElement>(
    'link[rel="stylesheet"], style',
  )) {
    const copy = link.cloneNode(true) as HTMLLinkElement;
    if (link instanceof HTMLLinkElement) copy.href = link.href;
    win.document.head.appendChild(copy);
  }
  win.document.body.classList.add('pip');
  win.document.title = 'partyquest.gg';
  win.document.body.append(app);
  hostWin.value = win;
  const placeholder = document.getElementById('popped');
  if (placeholder) placeholder.hidden = false;
  win.addEventListener('pagehide', () => {
    document.body.prepend(app);
    hostWin.value = window;
    if (placeholder) placeholder.hidden = true;
  });
}

// ---------- keyboard shortcuts while the overlay has focus (O12) ----------
