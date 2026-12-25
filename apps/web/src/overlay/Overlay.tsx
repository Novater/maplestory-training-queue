// The game overlay: every key flow in a small see-through panel (O1–O12).

import { roomRows } from './Meter';
import type { Action, Entry, MemberView, QueueState } from '@tq/protocol';
import { lang, setLang, t } from '../lib/i18n';
import { calledEntries, insideRoom, LIMITS, memberView, spotType, spotTypes, entryOfUser, freeSlots, isCoLeader, LEAD_WANT, nextToCall, ON_WAY_MS, partyEntries, seatedEntries, slotHolder, sortedSlots, waitingLine, wantsSlot } from '@tq/protocol';
import { signal } from '@preact/signals';
import { Fragment } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, api, codeSignIn, getProviders, quickStart, signInUrl, type MeInfo } from '../lib/api';
import { callAlarm, chime, grabFocus, hideOverlay, isPhone, isTauri, loadSettings, onTauriEvent, overlaySignIn, releaseFocus, saveSettings, setOnTop, setToken, tauri, applyTheme } from '../lib/platform';
import { openOverlayWindow, openPlainWindow } from '../lib/overlayWindow';
import {
  type Alert, expRows, acceptFill, act, actUndoable, callNextAndCopy, copyMode, copyName, setCopyMode, alerts, closeQueue, dismissAlert, errText, loadMe, lobby, me, openQueue, queueConn, queueId,
  accounts, choosing, markPicked, switchCharacter, offlineCount, reconnecting, serverNow, setSubscribed, setWatchParty, shown, signOut, snack, toast, useLobbyFeed,
  partyNames,
  leftRoom, roomCount, roomFull, setLeftRoom, QUEUES_SOON, queuesOn, soloExp, loadLastSession } from '../lib/store';
import { AccountPicker, ClaimIgn, CopyName, StatusDot, WhisperInvite, Icon, OverlayDot, TextField, leftLabel, duration, mmss, plannedLabel, useTick } from '../ui/kit';
import { canShareScreen, expShare, myExpRowId } from '../lib/expShare';
import { fitHeight } from '../lib/fit';
import { earningExp, ExpChips, expStatus, ttlText, fmtExp, fmtMin, fmtRate, MiniExpLine, LevelUpBanners, ExpGauge, LastSessionCard, LvBadge, MyExp, ExpMirror, PartyRate, PhoneCodeLazy, useLevelUps } from '../ui/exp';
import { RoomHost, RoomMember, RoomMenu, broughtNote } from './Room';
import { MushroomHouse, Wordmark, roomWhere } from '../ui/brand';
import { playerLink } from '../lib/copy';
import { updateReady } from '../lib/version';
import { AddPlayerDialog, nextSpotTag, LinkDiscord, EditQueueDialog, NewQueueDialog, PingDialog, SeatDialog, TakeSpot, CoverDialog, TrainingPick, allLeaders } from '../ui/shared';

/** The window the overlay is drawn in: this tab, or a Document Picture-in-Picture window. */
const hostWin = signal<Window>(window);
/** Already inside the always-on-top window opened from the web app. */
let lastFit = 0;
let fitTimer = 0;
let setW = 0; // the width we last set (so our own resizes aren't taken as the player's)
let setH = 0; // and the height
/**
 * "Keep my size": once the player drags the window's height, the window stays as they left it and
 * the overlay scrolls inside it (your card stays put). "Fit to content" goes back to auto size.
 */
const keepSize = signal((() => { try { return localStorage.getItem('tq.ovKeep2') === '1'; } catch { return false; } })());
function setKeep(on: boolean) { keepSize.value = on; try { localStorage.setItem('tq.ovKeep2', on ? '1' : '0'); } catch { /* private mode */ } }
const MIN_W = 300, MAX_W = 560, MINI_W = 250;
/** The overlay's width: what the player chose (or 380), or the small bar's. */
function wantWidth(): number {
  if (loadSettings().collapsed) return MINI_W;
  const w = Number(localStorage.getItem('tq.ovWidth'));
  return w >= MIN_W && w <= MAX_W ? w : 380;
}
/** Parts that won't be there when the overlay opens again (share prompts, the EXP panels, toasts). */
// Your EXP card, the phone tip and panel, the party prompt and finished-session cards won't be there
// when the overlay opens again either (the game window has to be shared again).
const TRANSIENT = '.xp-found, .xp-peek, .xp-card:not(.xp-ask), .xp-warn-row, .snack, .dlg, .xp-mine, .phtip, .phc, .xm__party, .xp-done';
/**
 * The size for the next window: the overlay as it is now minus the temporary parts. Saved when
 * the window closes, so a window that grew while sharing EXP doesn't reopen too tall.
 */
function saveRestingSize(el: HTMLElement | null, host: Window = window) {
  if (!el) return;
  try {
    if (keepSize.value) {
      // Your size: open at it again.
      const size = JSON.stringify({ w: host.innerWidth, h: host.innerHeight });
      localStorage.setItem('tq.ovSize', size);
      localStorage.setItem(me.value?.currentQueueId ? 'tq.ovSize.room' : 'tq.ovSize.solo', size);
      return;
    }
    const w = wantWidth();
    const mh = el.style.minHeight, ow = el.style.width;
    el.style.minHeight = '0px'; el.style.width = `${w}px`;
    // Hide the temporary parts for a moment and measure what's left (nothing is drawn in between).
    const hidden = Array.from(el.querySelectorAll<HTMLElement>(TRANSIENT)).map((x) => { const d = x.style.display; x.style.display = 'none'; return [x, d] as const; });
    const h = Math.ceil(el.getBoundingClientRect().height) + 2;
    hidden.forEach(([x, d]) => { x.style.display = d; });
    el.style.minHeight = mh; el.style.width = ow;
    const min = el.classList.contains('ov--mini') ? 40 : 200;
    const size = JSON.stringify({ w, h: Math.max(min, Math.min(screen.availHeight - 40, Math.round(h))) });
    localStorage.setItem('tq.ovSize', size);
    // In a room or not: kept apart, so a busy room doesn't make the next solo window too tall (and back).
    localStorage.setItem(me.value?.currentQueueId ? 'tq.ovSize.room' : 'tq.ovSize.solo', size);
  } catch { /* private mode */ }
}
/** Resize the window to the overlay: width and height together, in one call. */
function fitWindow(el: HTMLElement | null, host: Window) {
  if (!el || keepSize.value) return;
  try {
    const w = wantWidth();
    const mh = el.style.minHeight, ow = el.style.width;
    el.style.minHeight = '0px'; el.style.width = `${w}px`; // measure at the width it's about to have
    const h = Math.ceil(el.getBoundingClientRect().height) + 2;
    el.style.minHeight = mh; el.style.width = ow;
    const wantH = fitHeight({ content: h, now: host.innerHeight, nowW: host.innerWidth, w, avail: host.screen.availHeight, mini: el.classList.contains('ov--mini') });
    if (wantH === null) { setH = host.innerHeight; return; }
    const was = [lastFit, setW, setH];
    lastFit = Date.now();
    setW = w; setH = wantH;
    try { host.resizeTo(w + (host.outerWidth - host.innerWidth), wantH + (host.outerHeight - host.innerHeight)); }
    // Refused (the always-on-top window, with no click just before): the next click fits it.
    catch { [lastFit, setW, setH] = was; }
  } catch { /* a normal tab can't be resized */ }
}
const inPip = new URLSearchParams(location.search).get('pip') === '1';
/** On a phone the overlay is the whole page (there's no game to sit on top of). */
const phone = !isTauri && !inPip && isPhone();
const canPopOut = !isTauri && !inPip && 'documentPictureInPicture' in window;
/** Opened as an ordinary window because "Keep on top of the game" is off. */
const inPlainWin = new URLSearchParams(location.search).get('win') === '1';

/** A row's label chip (pink: you, blue: party, lime: open, yellow: your turn or leaders, grey: off, red: problem). */
function K({ c, children, title }: { c: 'pk' | 'bl' | 'gr' | 'yl' | 'gy' | 'rd'; children: preact.ComponentChildren; title?: string }) {
  return <span class={`r__k k--${c}`} title={title}>{children}</span>;
}

/** "Spot 3" is a spot nobody named. */
const plainTag = (tag: string) => /^spot\s*#?\d+$/i.test(tag.trim());
/** A spot's chip: just its number. Screen readers hear the spot's full name. */
function SpotK({ c, tag, n, title }: { c: 'pk' | 'bl' | 'gr' | 'yl' | 'gy' | 'rd'; tag: string; n: number; title?: string }) {
  return <span class={`r__k r__k--n k--${c}`} title={title ?? tag}><span aria-hidden="true">{n}</span><span class="sr">{tag}</span></span>;
}
/** A spot's kind ("Octo"), next to who's in it, only when the queue has more than one kind of spot.
 *  Spots that are all one kind ("Test 1", "Test 2"…) or unnamed show just their number. */
function SpotName({ tag, kinds }: { tag: string; kinds: boolean }) {
  return !kinds || plainTag(tag) ? null : <span class="spot-name">{spotType(tag)}</span>;
}
/** A leader's chip: a star. */
function LeadK({ c, role }: { c: 'pk' | 'yl'; role: string }) {
  return <span class={`r__k r__k--n k--${c}`} title={role}><span aria-hidden="true">★</span><span class="sr">{role}</span></span>;
}

type Dlg = null | { k: 'cover'; e: Entry } | { k: 'add'; replace?: Entry } | { k: 'edit' } | { k: 'new'; room?: boolean } | { k: 'ping'; slotId: string } | { k: 'seat'; e: Entry } | { k: 'settings' };

export function Overlay() {
  const [settings, setSettings] = useState(loadSettings);
  const [dlg, setDlg] = useState<Dlg>(null);
  const panel = useRef<HTMLDivElement>(null);
  const update = (p: Partial<typeof settings>) => { const n = { ...settings, ...p }; setSettings(n); saveSettings(n); };
  const leading = shown.value?.role === 'leader';
  // Desktop app: it starts on top (its config); apply the player's choice if they turned that off.
  useEffect(() => { if (isTauri && settings.onTop === false) void setOnTop(false); }, []);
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
    const fit = (e?: Event) => {
      if (fitTimer) clearTimeout(fitTimer);
      fitTimer = window.setTimeout(() => fitWindow(panel.current, host), 60);
      if (e?.type === 'pointerup' || e?.type === 'keyup') { later.forEach(clearTimeout); later = [1500, 4000].map((ms) => window.setTimeout(() => fitWindow(panel.current, host), ms)); }
    };
    setH = host.innerHeight;
    // A width the player drags to (not one we set) becomes their width.
    const opened = Date.now();
    const onResize = () => {
      const w = host.innerWidth;
      // A height the player drags to: keep it (once the window has opened, and not one of ours).
      const t = Date.now();
      // Our own resizes (and the browser settling one) aren't the player's.
      if (t - opened < 2500 || t - lastFit < 2000) { setH = host.innerHeight; return; }
      if (!keepSize.value && Math.abs(host.innerHeight - setH) > 12 && !loadSettings().collapsed && expShare.value !== 'picking') {
        setKeep(true);
        toast('Keeping this size', { label: 'Fit to content', run: () => { setKeep(false); fitWindow(panel.current, host); } }, 6000);
      }
      if (Math.abs(w - setW) <= 4 || loadSettings().collapsed || expShare.value === 'picking') return; // ours, or the browser's share box
      if (w >= MIN_W && w <= MAX_W) try { localStorage.setItem('tq.ovWidth', String(w)); } catch { /* private mode */ }
    };
    // The always-on-top window can only be resized just after a click or key: try at both ends of one.
    const EV = ['pointerdown', 'pointerup', 'keydown', 'keyup'];
    for (const e of EV) document.addEventListener(e, fit, true);
    host.addEventListener('resize', onResize);
    // Fit right now (a finished session, just before its report opens).
    const fitNow = () => fitWindow(panel.current, host);
    window.addEventListener('tq-fit', fitNow);
    // Closing the window: remember the size to open at next time.
    const onHide = () => saveRestingSize(panel.current, host);
    window.addEventListener('pagehide', onHide);
    host.addEventListener('pagehide', onHide);
    // Also now and then while open, in case the close isn't seen.
    const keep = window.setInterval(onHide, 15_000);
    // Whenever what's shown changes size, try to fit (pop-up windows and the desktop app allow it;
    // the always-on-top window only after a click, and then the next click does it).
    let roTimer = 0;
    const ro = new ResizeObserver(() => { clearTimeout(roTimer); roTimer = window.setTimeout(() => fitWindow(panel.current, host), 250); });
    const body = panel.current?.querySelector('.ov__body');
    if (body) Array.from(body.children).forEach((c) => ro.observe(c));
    const mo = new MutationObserver(() => { ro.disconnect(); const b = panel.current?.querySelector('.ov__body'); if (b) Array.from(b.children).forEach((c) => ro.observe(c)); });
    if (panel.current) mo.observe(panel.current, { childList: true, subtree: true });
    // Right after opening, try to fit once the overlay has drawn (browsers that still count the
    // click that opened the window allow it; the others fit on the first click).
    const early = [window.setTimeout(() => fitWindow(panel.current, host), 900), window.setTimeout(() => fitWindow(panel.current, host), 2500)];
    return () => { ro.disconnect(); mo.disconnect(); clearTimeout(roTimer); early.forEach(clearTimeout); clearInterval(keep); window.removeEventListener('pagehide', onHide); host.removeEventListener('pagehide', onHide); for (const e of EV) document.removeEventListener(e, fit, true); later.forEach(clearTimeout); window.removeEventListener('tq-fit', fitNow); host.removeEventListener('resize', onResize); };
  }, []);
  useEffect(() => { if (leading) showKeys.value = settings.hints ?? leadSessions() <= 5; }, [leading, settings.hints]);

  // Follow "my queue": the overlay keeps at most two sockets, the inbox and this queue.
  const m = me.value;
  const cur = m?.currentQueueId ?? null;
  useEffect(() => {
    if (cur && queueId.value !== cur) openQueue(cur);
    if (!cur && queueId.value && shown.value?.role !== 'leader') {
      const v = shown.value;
      if (!v || (v.role === 'member' && !v.state.me)) closeQueue();
    }
  }, [cur]);

  // Fit the native window to the panel.
  useEffect(() => {
    if (!isTauri || !panel.current) return;
    let ours = 0, wantT = 0;
    const opened = Date.now();
    const ro = new ResizeObserver(() => {
      if (keepSize.value) return;
      const r = panel.current!.getBoundingClientRect();
      ours = Date.now(); wantT = Math.ceil(r.height) + 2;
      void tauri!.core.invoke('fit_height', { height: wantT }).catch(() => undefined);
    });
    ro.observe(panel.current);
    const onResize = () => {
      const t = Date.now();
      if (keepSize.value || t - opened < 2500 || t - ours < 1000 || Math.abs(window.innerHeight - wantT) <= 12 || loadSettings().collapsed) return;
      setKeep(true);
      toast('Keeping this size', { label: 'Fit to content', run: () => { setKeep(false); if (panel.current) void tauri!.core.invoke('fit_height', { height: Math.ceil(panel.current.scrollHeight) + 2 }).catch(() => undefined); } }, 6000);
    };
    window.addEventListener('resize', onResize);
    return () => { ro.disconnect(); window.removeEventListener('resize', onResize); };
  }, []);

  // Stop rendering work while hidden; reconnect quickly when shown.
  useEffect(() => {
    onTauriEvent('overlay-shown', () => queueConn.value?.kick());
    onTauriEvent('signed-in', () => void loadMe());
  }, []);

  const v = shown.value;
  const leader = v?.role === 'leader' ? v : null;
  useHotkeys(leader?.state ?? null, dlg, setDlg);

  const mini = !!(settings.collapsed && m);
  /** Fold to a one-line bar, or open back up (the window is fitted by the click that did it). */
  const toggleCollapse = (c: boolean) => update({ collapsed: c });

  const tv = m?.currentQueueId ? v : null; // not a queue we've left
  const title = tv?.state.settings.room ? tv.state.settings.room.name : tv ? `${tv.state.settings.mapName} · Ch ${tv.state.settings.channel}${leader ? (leader.state.leaderId === m?.userId ? ' · leader' : ' · co-leader') : ''}` : m !== null ? 'party.quest' : 'party.quest · sign in';
  return (
    <div ref={panel} class={`ov${isTauri ? '' : ' browser'}${mini ? ' ov--mini' : ''}${keepSize.value && !mini && (isTauri || inPip || inPlainWin) ? ' ov--fill' : ''}`} style={{ '--alpha': String(settings.opacity) }}>
      <div class="ov__bar" data-tauri-drag-region>
        <Icon name="grip" small />
        {(!tv || tv.state.settings.room) && <MushroomHouse size={14} />}
        <span class="ov__title" data-tauri-drag-region>{tv ? title : m !== null ? <Wordmark /> : <><Wordmark />{' · sign in'}</>}</span>
        {leader && leader.state.leaderId === m?.userId && leader.state.status !== 'closed' && m?.currentQueueId && !leader.state.settings.room && <CloseBtn room={false} />}
        {tv?.state.settings.room && <RoomMenu />}
        {phone && <a class="ov__site" href="/" title="The party.quest website: maps, sessions, rankings">Website</a>}
        <button class="ib ib--bar" type="button" aria-label="Settings" title="Settings" onClick={() => setDlg({ k: 'settings' })}><Icon name="settings" small /></button>
        {m && <button class="ib ib--bar" type="button" aria-label={settings.collapsed ? 'Expand overlay' : 'Collapse overlay'} title={settings.collapsed ? 'Expand: show the whole overlay' : 'Collapse to a small bar (just your EXP/hr)'} onClick={() => toggleCollapse(!settings.collapsed)}><Icon name={settings.collapsed ? 'expand' : 'collapse'} small /></button>}
        {isTauri && <button class="ib" type="button" aria-label="Hide overlay" title="Hide (Alt+Shift+Q)" onClick={() => void hideOverlay()}><Icon name="minimize" small /></button>}
      </div>
      <Stale />
      {!mini && !isTauri && !inPip && !inPlainWin && !phone && m && hostWin.value === window && settings.onTop !== false && <BrowserBar />}
      {!mini && inPip && isMac && <MacTip />}
      <div class="ov__body" onScroll={keepSize.value ? moreBelow : undefined}>
        {updateReady.value && <UpdateBar />}
        {m && m.profile && <ExpToasts mini={mini} />}
        {mini ? <MiniBody onOpen={() => toggleCollapse(false)} /> : <Body m={m} expanded setDlg={setDlg} quiet={!!settings.leadQuiet} setQuiet={(q) => update({ leadQuiet: q })} />}
      </div>
      {keepSize.value && !mini && <MoreBelow />}
      {!mini && isTauri && <div class="ov__foot"><span>Alt+Shift+Q hide</span><span>Alt+Shift+C click-through</span></div>}
      {dlg && <Dialogs dlg={dlg} setDlg={setDlg} settings={settings} update={update} />}
      {snack.value && <div class="snack" role="status"><span class="grow">{snack.value.text}</span>{snack.value.action && <button class="snack__act" type="button" onClick={() => snack.value?.action?.run()}>{snack.value.action.label}</button>}</div>}
    </div>
  );
}

/** The collapsed overlay: one line with what matters now. Click it to open back up. */
export function MiniBody({ onOpen }: { onOpen: () => void }) {
  const v = shown.value;
  const mineId = v && me.value ? (v.role === 'leader' ? entryOfUser(v.state, me.value.userId)?.id : v.state.me?.id) : null;
  useTick(true, 15_000);
  const now = serverNow();
  if (!v) return <>{soloExp.value ? null : <button class="mini" type="button" onClick={onOpen}><span class="grow">Not in a room</span><span class="muted small">Open</span></button>}<MiniExpLine eid="solo" /></>;
  const group = <MiniGroup mineId={mineId ?? null} onOpen={onOpen} />;
  if (v.state.settings.room) {
    const ids = v.role === 'leader' ? insideRoom(v.state).map((e) => e.id) : (v.state.board?.inside ?? []).map((p) => p.eid);
    const away = roomAway(v)?.size ?? 0;
    return (
      <>
        <button class="mini" type="button" onClick={onOpen}><span class="grow">{`${ids.length - away} here${away ? ` · ${away} away` : ''}`}</span><span class="muted small">Open</span></button>
        {group ?? null}
      </>
    );
  }
  if (v.role === 'leader') {
    const s = v.state;
    const free = freeSlots(s).length, waiting = waitingLine(s).length, called = calledEntries(s).length;
    const due = seatedEntries(s).filter((e) => e.trainingMin && e.seatedAt && e.seatedAt + e.trainingMin * 60_000 < now).length;
    return (
      <>
      <div class="mini">
        <button class="mini__txt grow" type="button" title="Open the overlay" onClick={onOpen}>{`${free} open · ${waiting} waiting`}{called ? ` · ${called} called` : ''}{due ? <span class="late">{` · ${due} time up`}</span> : null}</button>
        {free > 0 && waiting > 0 && <button class="b b--acc" type="button" onClick={() => callNextAndCopy()}>Call next</button>}
      </div>
      {group}
      </>
    );
  }
  const e = v.state.me;
  if (e?.state === 'called') return (
    <div class="mini mini--hot">
      <button class="mini__txt grow" type="button" onClick={onOpen}>You’re called!</button>
      {e.ack ? <span class="small">On my way ✓</span> : <button class="b b--dark" type="button" onClick={() => act({ a: 'ack' })}>On my way</button>}
    </div>
  );
  const txt = !e ? 'Not in line' : e.state === 'waiting' ? `#${v.state.myPos} in line` : 'In the party';
  return (
    <>
      <button class="mini" type="button" onClick={onOpen}><span class="grow">{txt}</span><span class="muted small">Open</span></button>
      {e && group}
    </>
  );
}

/**
 * The collapsed bar with the whole group: one short line per person sharing EXP (you first, then
 * the fastest), with their status, EXP/hr and time to the next level. On your own, it's your
 * usual EXP line (graph and tiles).
 */
/** Rooms: who the room has marked away (overlay and site closed, no EXP). Null for queues. */
function roomAway(v: typeof shown.value): Set<string> | null {
  if (!v?.state.settings.room) return null;
  return new Set(v.role === 'leader' ? insideRoom(v.state).filter((e) => e.awayAt).map((e) => e.id) : (v.state.board?.inside ?? []).filter((p) => p.away).map((p) => p.eid));
}

export function MiniGroup({ mineId, onOpen }: { mineId: string | null; onOpen: () => void }) {
  const rows = expRows.value;
  const v = shown.value;
  const names = partyNames();
  // Everyone in the party (or the room), sharing EXP or not; for a leader, not the waiting line.
  const ids = [...names.keys()].filter((id) => v?.role !== 'leader' || v.state.entries[id]?.state === 'party');
  if (!ids.some((id) => id !== mineId && rows[id])) return <MiniExpLine eid={mineId} />;
  // You first, then who's training (fastest first), idle, not sharing; away people go on one
  // folded line at the end, so the people actually here always get the room.
  // In a room, away means what the room says; in a queue, EXP that stopped.
  const ra = roomAway(v);
  const rank = (id: string) => { if (ra?.has(id)) return 3; const k = expStatus(rows[id])?.k; return k === 'tr' ? 0 : k === 'id' ? 1 : k === 'aw' && !ra ? 3 : 2; };
  const sorted = ids.filter((id) => id !== mineId).sort((a, b) => rank(a) - rank(b) || (rows[b]?.rate ?? 0) - (rows[a]?.rate ?? 0));
  const here = [...(mineId && ids.includes(mineId) ? [mineId] : []), ...sorted.filter((id) => rank(id) !== 3)];
  const away = sorted.filter((id) => rank(id) === 3);
  const MAX = 8;
  const shownIds = here.slice(0, MAX);
  const more = here.length - shownIds.length;
  const training = ids.filter((id) => expStatus(rows[id])?.k === 'tr').length;
  // In a room the collapsed rows rank like the meter, with the segment one tap away.
  const meter = ra ? roomRows(here.slice(0, MAX).map((id) => ({ eid: id, ign: names.get(id)!.ign, host: names.get(id)!.host, you: id === mineId }))) : null;
  return (
    <div class="mg" aria-label="Your group's EXP">
      {meter ? <>
        <div class="mg__h"><span class="mg__n">{`${training} of ${ids.length} training`}</span><span class="mg__c" title="EXP/hr over about the last 3 minutes">EXP/hr</span><span class="mg__p">EXP</span></div>
        {meter.map((x) => (
          <div key={x.eid} class={`mg__r mg__r--bar mt-mini${x.you ? ' mt-mini--me' : ''}`} title={x.r ? `${x.ign}: Lv ${x.r.lv}${x.r.eta ? ` · Lv ${x.r.lv + 1} in ${fmtMin(x.r.eta)}` : ''}${x.r.ses ? ` · +${fmtExp(x.r.ses.g)} this session` : ''}` : `${x.ign}: not sharing EXP`}>
            {x.r && <span class="mg__fill mg__fill--old" style={{ width: `${x.start}%` }} aria-hidden="true" />}
            {x.r && <span class="mg__fill" style={{ left: `${x.start}%`, width: `${Math.max(0, x.now - x.start)}%` }} aria-hidden="true" />}
            <span class="mg__star" aria-label={x.host ? 'Host' : undefined}>{x.host ? '★' : ''}</span>
            <span class={`mg__dot mg__dot--${expStatus(x.r)?.k ?? 'off'}`} role="img" aria-label={expStatus(x.r)?.label ?? 'Not sharing EXP'} />
            <span class="mg__nm">{x.ign}{x.you ? ' (you)' : ''}</span>
            <span class="mg__c">{!x.r ? '—' : x.r.held ? 'paused' : x.r.st !== 'live' ? '—' : x.r.idle ? 'idle' : x.r.now == null ? '…' : fmtExp(x.r.now)}</span>
            <span class="mg__p">{x.r ? `${x.now.toFixed(1)}%` : '—'}</span>
          </div>
        ))}
      </> : <>
      <div class="mg__h"><span class="mg__n">{`${training} of ${ids.length} training`}</span><span class="mg__c" title="EXP/hr over about the last 3 minutes (recent kills count most)">EXP/hr</span><span class="mg__p">EXP</span></div>
      {shownIds.map((id) => {
        const r = rows[id];
        const st = expStatus(r);
        const t = r ? ttlText(r) : { txt: '—', faint: true, title: 'Not sharing EXP' };
        const who = names.get(id)!;
        const you = id === mineId;
        const pct = r ? r.pct / 100 : 0;
        // The EXP bar fills the row; time to level is in the tooltip.
        return (
          <div key={id} class={`mg__r mg__r--bar${st?.k === 'pa' ? ' mg__r--pa' : ''}`} title={`${who.ign}: ${st?.label ?? 'not sharing EXP'}${r ? ` · Lv ${r.lv}${t.txt !== '—' ? ` · Lv ${r.lv + 1} in ${t.txt}` : ''}` : ''}`}>
            {r && <span class="mg__fill" style={{ width: `${Math.min(100, pct)}%` }} aria-hidden="true" />}
            {ra ? <span class="mg__star" aria-label={who.host ? 'Host' : undefined}>{who.host ? '★' : ''}</span> : <span class={`mg__k ${you ? 'k--pk' : who.host ? 'k--yl' : 'k--bl'}`}>{who.host ? '★' : ids.indexOf(id) + 1}</span>}
            <span class={`mg__dot mg__dot--${st?.k ?? 'off'}`} aria-label={st?.label ?? 'Not sharing EXP'} role="img" />
            <span class="mg__nm">{who.ign}{you ? ' (you)' : ''}</span>
            <span class="mg__c">{!r ? '—' : r.held ? 'paused' : r.st !== 'live' ? '—' : r.idle ? 'idle' : r.now == null ? '…' : fmtExp(r.now)}</span>
            <span class="mg__p">{r ? `${pct.toFixed(1)}%` : '—'}</span>
          </div>
        );
      })}
      </>}
      {more > 0 && <button class="linkish mg__more" type="button" onClick={onOpen}>{`+${more} more · show all`}</button>}
      {away.length > 0 && (
        <div class="mg__away" title="Away: not training, overlay closed">
          <span class="mg__dot mg__dot--aw" aria-hidden="true" />
          <span class="mg__awl">{`Away · ${away.length}`}</span>
          <span class="mg__awn">{away.map((id) => names.get(id)!.ign).join(', ')}</span>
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
  return <div class="ov__stale" role="status">May be out of date · reconnecting…</div>;
}

let lastLoaded = false;
function Body({ m, expanded, setDlg, quiet, setQuiet }: { m: MeInfo | null | undefined; expanded: boolean; setDlg: (d: Dlg) => void; quiet: boolean; setQuiet: (q: boolean) => void }) {
  if (m === undefined) return <p class="muted">{reconnecting.value ? 'Reconnecting… you’re still signed in.' : 'Loading…'}</p>;
  if (m === null) return <OverlaySignIn />;
  if (choosing.value && accounts.value.length > 1) return <AccountPicker overlay />;
  if (!m.profile) return <OverlayProfile />;
  if (!lastLoaded) { lastLoaded = true; void loadLastSession(); }
  const v = shown.value;
  const otherAlerts = alerts.value.filter((a) => a.note.k === 'nudge' ? Date.now() - a.at < 10 * 60_000 : a.note.k === 'fill_ping' ? a.note.expiresAt > Date.now() && a.note.queueId !== queueId.value /* the queue view shows its own */ : a.note.k === 'called' && a.note.queueId !== queueId.value && Date.now() - a.note.calledAt < (a.note.graceSec + 60) * 1000 /* not after the call is long over */);
  return (
    <>
      <LastSessionCard eid={myExpRowId()} />
      {otherAlerts.map((a) => <AlertBanner key={a.id} a={a} />)}
      {!m.currentQueueId || !v ? (
        m.currentQueueId ? <p class="muted">Loading your queue…</p> : <Picker expanded={expanded} setDlg={setDlg} />
      ) : v.role === 'leader' && v.state.settings.room && v.state.status !== 'closed' ? (
        <RoomHost s={v.state} />
      ) : v.role === 'member' && v.state.settings.room ? (
        <RoomMember v={v.state} />
      ) : v.role === 'leader' && v.state.status === 'closed' ? (
        <div class="closed-note">
          <p><b>This {v.state.settings.room ? 'room' : 'queue'} is closed.</b> Everyone in it was told.</p>
          <button class="b b--acc" type="button" onClick={() => { closeQueue(); if (me.value) me.value = { ...me.value, currentQueueId: null }; }}>Find or start another queue</button>
        </div>
      ) : v.role === 'leader' ? (
        quiet ? <LeaderQuiet s={v.state} onShow={() => setQuiet(false)} /> : <LeaderPanel s={v.state} subscribers={v.subscribers} expanded={expanded} setDlg={setDlg} onHide={() => setQuiet(true)} />
      ) : (
        <MemberPanel v={v.state} expanded={expanded} />
      )}
    </>
  );
}

/** When the window is kept small: how many people are below, with a fade (tap to scroll down). */
const below = signal(0);
function moreBelow(e?: Event) {
  const b = (e?.currentTarget as HTMLElement | undefined) ?? document.querySelector<HTMLElement>('.ov--fill .ov__body');
  if (!b) { below.value = 0; return; }
  const bottom = b.getBoundingClientRect().bottom;
  below.value = Array.from(b.querySelectorAll('.lr, .r')).filter((x) => x.getBoundingClientRect().top > bottom - 8).length;
}
function MoreBelow() {
  useEffect(() => { const t = window.setInterval(() => moreBelow(), 1000); moreBelow(); return () => clearInterval(t); }, []);
  if (!below.value) return null;
  return <button class="ov__more" type="button" onClick={() => { const b = document.querySelector<HTMLElement>('.ov--fill .ov__body'); b?.scrollBy({ top: b.clientHeight * 0.8, behavior: 'smooth' }); }}>{`${below.value} more ↓`}</button>;
}

/** Close the queue or room from the title bar: one tap arms it, a second tap within 4 s closes it for everyone. */
function CloseBtn({ room }: { room: boolean }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = window.setTimeout(() => setArmed(false), 4000); return () => window.clearTimeout(t); }, [armed]);
  const what = room ? 'room' : 'queue';
  return armed
    ? <button class="b b--mini b--close is-armed" type="button" aria-live="polite" title={`Everyone in the ${what} is told`} onClick={() => { setArmed(false); act({ a: 'set_status', status: 'closed' }); }}>Close for everyone?</button>
    : <button class="b b--mini b--close" type="button" title={`Close this ${what} for everyone`} onClick={() => setArmed(true)}>{room ? 'Close room' : 'Close queue'}</button>;
}

/** A newer version is live: a slim bar with Reload (sharing EXP stops, so it says so). */
function UpdateBar() {
  const sharing = expShare.value !== 'off' && expShare.value !== 'denied' && expShare.value !== 'closed';
  return (
    <div class="upd" role="status">
      <span class="upd__ic" aria-hidden="true">★</span>
      <span class="grow"><b>New version of party.quest</b>{sharing ? ' · reload when you’re ready (you’ll share EXP again)' : ' · reload to get it'}</span>
      <button class="b b--mini upd__go" type="button" onClick={() => location.reload()}>Reload now</button>
    </div>
  );
}

/**
 * "★ Mochiko reached Lv 52!" for everyone in the party. Mounted whether the overlay is open or
 * collapsed (collapsed gets a slim band), and it knows names in rooms as well as queues.
 */
function ExpToasts({ mini }: { mini: boolean }) {
  const v = shown.value;
  const mine = v && me.value ? (v.role === 'leader' ? entryOfUser(v.state, me.value.userId)?.id : v.state.me?.id) : null;
  useLevelUps((eid) => partyNames().get(eid)?.ign, mine);
  return <LevelUpBanners mini={mini} />;
}

/** First-time setup right in the overlay: just the in-game name and an optional guild. */
function OverlayProfile() {
  const [ign, setIgn] = useState('');
  const [guild, setGuild] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [taken, setTaken] = useState<string | null>(null);
  const save = async (claim = false) => {
    setBusy(true); setErr(null);
    try { me.value = await api<MeInfo>('/api/profile', { method: 'PUT', json: { ign, guild, claim } }); setTaken(null); }
    catch (e) { setErr(errText(e)); setTaken(e instanceof ApiError && e.code === 'ign_taken' ? ign : null); }
    finally { setBusy(false); }
  };
  return (
    <form class="stack" style={{ gap: '8px' }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div class="ov__sec"><span>Welcome! One quick step</span></div>
      <p class="small muted">Use your in-game name so leaders can find you.</p>
      <TextField label="IGN" value={ign} onInput={setIgn} maxLength={12} autoFocus grabsFocus />
      <TextField label="Guild (optional)" value={guild} onInput={setGuild} maxLength={24} grabsFocus />
      {taken && taken === ign ? <ClaimIgn ign={ign} busy={busy} onClaim={() => void save(true)} /> : err && <p class="small" role="alert" style={{ color: '#f28b82' }}>{err}</p>}
      <button class="b b--acc" type="submit" disabled={busy || !/^[A-Za-z0-9]{2,12}$/.test(ign)}>Save and find a queue</button>
    </form>
  );
}

// ---------- sign-in from the overlay ----------

/** Sign in with Discord in a new tab; this window picks up the session when it's done. */
function discordPopup() {
  // On a phone, sign in in this tab (a second tab is easy to lose); Discord sends you back here.
  if (phone) { location.href = signInUrl('discord', '', '/overlay'); return; }
  window.open(signInUrl('discord', ''), '_blank');
  const until = Date.now() + 5 * 60_000;
  const tick = async () => {
    try { await loadMe(); } catch { /* not yet */ }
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
  const [qErr, setQErr] = useState<{ code: string; text: string; ign: string } | null>(null);
  useEffect(() => {
    void getProviders().then((p) => { setProv(p); setNeedServer(false); }).catch(() => setNeedServer(isTauri));
  }, [api]);
  const done = async () => { await loadMe(); void releaseFocus(); };
  const withCode = async () => {
    setBusy(true);
    try {
      const r = await codeSignIn(code.trim(), isTauri ? 'overlay' : 'web'); markPicked();
      if (r.token) await setToken(r.token);
      if (r.newKey) setNewKey(r.newKey);
      else await done();
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const withProvider = async (p: 'google' | 'discord') => {
    setBusy(true);
    try {
      await setToken(await overlaySignIn(p, code.trim()));
      await done();
    } catch (e) {
      toast(typeof e === 'string' ? e : errText(e));
    } finally {
      setBusy(false);
    }
  };
  if (newKey) {
    return (
      <div class="signin">
        <p>Your sign-in key. Save it now; it’s shown only once:</p>
        <p class="pos-big"><b style={{ fontSize: '24px', letterSpacing: '3px' }}>{newKey}</b></p>
        <button class="b b--acc" type="button" onClick={() => void done()}>I’ve saved it</button>
      </div>
    );
  }
  if (needServer) {
    return (
      <div class="signin">
        <p class="small muted">Server address</p>
        <TextField label="App URL" value={api} onInput={setApi} grabsFocus placeholder="https://training-queue.example.workers.dev" />
        <button class="b b--acc" type="button" onClick={() => { saveSettings({ ...loadSettings(), apiBase: api }); setApi(api + ''); }}>Connect</button>
      </div>
    );
  }
  if (prov?.quick && !useCode) {
    const ok = /^[A-Za-z0-9]{2,12}$/.test(ign);
    const start = async (claim = false) => {
      setBusy(true); setQErr(null);
      try { const r = await quickStart(ign, guild, claim, isTauri ? 'overlay' : 'web'); markPicked(); if (r.token) await setToken(r.token); await done(); }
      catch (e) { setQErr({ code: e instanceof ApiError ? e.code : 'error', text: errText(e), ign }); }
      finally { setBusy(false); }
    };
    const mine = qErr && qErr.ign === ign;
    return (
      <form class="signin" onSubmit={(e) => { e.preventDefault(); if (ok) void start(); }}>
        <div class="ov__sec"><span>Join party.quest</span></div>
        <p class="small muted">Just your IGN. Nothing to remember.</p>
        <TextField label="IGN" value={ign} onInput={setIgn} maxLength={12} grabsFocus />
        {mine && qErr.code === 'ign_exists' ? <ClaimIgn ign={ign} busy={busy} onClaim={() => void start(true)} />
          : mine && qErr.code === 'ign_discord' ? (
            <div class="claim-ign" role="alert">
              <p class="small">{`${ign} signs in with Discord (so nobody else can use that name).`}</p>
              {prov.discord && <button class="b b--you" type="button" onClick={() => discordPopup()}>Sign in with Discord</button>}
            </div>
          )
          : qErr && <p class="small" role="alert" style={{ color: '#f28b82' }}>{qErr.text}</p>}
        <button class="b b--acc" type="submit" disabled={busy || !ok}>Start</button>
        {codeOk && <button class="linkish small" type="button" onClick={() => setUseCode(true)}>Have a code or key?</button>}
      </form>
    );
  }
  return (
    <form class="signin" onSubmit={(e) => { e.preventDefault(); void withCode(); }}>
      <TextField label="Your code" value={code} onInput={(v) => setCode(v.toUpperCase())} maxLength={11} grabsFocus />
      <button class="b b--acc" type="submit" disabled={busy || code.replace(/[\s-]/g, '').length !== 8}>Sign in</button>
      {isTauri && prov?.google && <button class="b b--out" type="button" disabled={busy} onClick={() => void withProvider('google')}>Continue with Google</button>}
      {isTauri && prov?.discord && <button class="b b--out" type="button" disabled={busy} onClick={() => void withProvider('discord')}>Continue with Discord</button>}
      {!isTauri && prov?.discord && <button class="b b--you" type="button" onClick={() => discordPopup()}>Sign in with Discord</button>}
      <p class="small muted">New? Use your invite code. After that, the same code (or the key you were given) signs you in.</p>
    </form>
  );
}

// ---------- not in a queue: pick one (O8) ----------

/** "You left X after 20 min away" once, and Rejoin while that room is open. */
function LeftRoomCard() {
  const l = leftRoom.value;
  if (!l) return null;
  const q = lobby.value.get(l.id);
  const open = q?.status === 'open';
  return (
    <>
      <div class="leftnote" role="status"><span>You left <b>{l.name}</b> after {l.away === 60 ? '1 hour' : `${l.away} min`} away.</span><button class="ib" type="button" aria-label="Dismiss" onClick={() => setLeftRoom(null)}>×</button></div>
      {open && (
        <div class="rejoin">
          <span class="room-tag"><MushroomHouse size={11} />Room</span>
          <span class="rejoin__t"><b>{l.name}</b><span>{`Your last room · ${roomCount(q!)}`}</span></span>
          <button class="b b--room" type="button" disabled={roomFull(q!)} onClick={() => { setLeftRoom(null); openQueue(l.id); joinWhenReady(l.id, null); }}>{roomFull(q!) ? 'Full' : 'Rejoin'}</button>
        </div>
      )}
    </>
  );
}

function Picker({ expanded, setDlg }: { expanded: boolean; setDlg: (d: Dlg) => void }) {
  useEffect(() => useLobbyFeed(), []);
  const [q, setQ] = useState('');
  const [choosing, setChoosing] = useState<string | null>(null);
  const [tab, setTab] = useState<'all' | 'queues' | 'rooms'>('all');
  const [searching, setSearching] = useState(false);
  const closeSearch = () => { setSearching(false); setQ(''); void releaseFocus(); };
  const subs = me.value!.subscriptions;
  const needle = q.trim().toLowerCase();
  const open = [...lobby.value.values()].filter((x) => x.status === 'open');
  const nRooms = open.filter((x) => x.room).length;
  const list = open
    .filter((x) => tab === 'all' || (tab === 'rooms') === !!x.room)
    .filter((x) => !needle || x.mapName.toLowerCase().includes(needle) || String(x.channel) === needle || x.leaderIgn.toLowerCase().includes(needle) || (x.room?.name.toLowerCase().includes(needle) ?? false))
    .sort((a, b) => Number(subs.includes(b.id)) - Number(subs.includes(a.id)) || a.channel - b.channel)
    .slice(0, expanded ? 12 : 4);
  return (
    <>
      <LeftRoomCard />
      {canShareScreen() && <><div class="ov__sec"><span>Your EXP</span></div><MyExp eid="solo" /></>}
      {!canShareScreen() && soloExp.value && <><div class="ov__sec"><span>Your EXP</span></div><ExpMirror eid="solo" /></>}
      <div class="ov__sec"><span>Find a party</span><span class="ov__sec-r">{open.length} open<button class={`sec-ib${searching ? ' is-on' : ''}`} type="button" aria-label={searching ? 'Close search' : 'Search'} aria-expanded={searching} title="Search map, channel, room or leader" onClick={() => (searching ? closeSearch() : setSearching(true))}><Icon name={searching ? 'close' : 'search'} small /></button></span></div>
      {searching ? (
        <div class="sbox">
          <Icon name="search" small />
          <input ref={(el) => { if (el && !el.dataset.f) { el.dataset.f = '1'; void grabFocus().then(() => el.focus()); } }} type="search" aria-label="Search map, channel, room or leader" placeholder="Map, channel, room or leader" value={q}
            onInput={(e) => setQ((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === 'Escape') closeSearch(); }} />
          {q && <button class="sbox__x" type="button" aria-label="Clear search" onClick={() => setQ('')}>×</button>}
        </div>
      ) : nRooms > 0 && (
        <div class="tabs" role="tablist" aria-label="Show">
          {(['all', 'queues', 'rooms'] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={tab === k} class={`tabs__t${tab === k ? ' is-on' : ''}`} onClick={() => setTab(k)}>{k === 'all' ? 'All' : k === 'queues' ? 'Queues' : `Rooms · ${nRooms}`}</button>)}
        </div>
      )}
      {list.length === 0 && <p class="small muted">{tab === 'rooms' ? 'No open rooms' : tab === 'queues' ? 'No open queues' : 'Nothing open'}{needle ? ' matches' : ''}.</p>}
      {list.map((x) => {
        if (x.room) {
          const full = roomFull(x);
          return (
            <div class="r r--room" key={x.id}>
              <span class="r__edge r__edge--room" />
              <div class="r__main">
                <div class="r__name"><span class="room-tag"><MushroomHouse size={11} />Room</span>{x.room.name}</div>
                <div class="r__meta">{[roomWhere(x), roomCount(x), `host ${x.leaderIgn}`].filter(Boolean).join(' · ')}</div>
              </div>
              <button class="b b--room" type="button" disabled={full} onClick={() => { openQueue(x.id); joinWhenReady(x.id, null); }}>{full ? 'Full' : soloExp.value?.me?.g ? 'Join with my session' : 'Join'}</button>
            </div>
          );
        }
        const sub = subs.includes(x.id);
        return (
          <Fragment key={x.id}>
          <div class="r">
            <span class="r__edge r__edge--open" />
            <div class="r__main">
              <div class="r__name">Ch {x.channel} · {x.mapName}</div>
              <div class="r__meta">{x.leaderIgn} · {x.party}/{x.slots} · {x.waiting} waiting</div>
            </div>
            <button class="ib" type="button" aria-label={sub ? 'Unsubscribe' : 'Subscribe for fill pings'} title={sub ? 'Subscribed' : 'Subscribe for fill pings'} onClick={() => void setSubscribed(x.id, !sub)}><Icon name={sub ? 'bell-on' : 'bell'} small /></button>
            {(() => {
              const many = (x.types?.length ?? 0) > 1;
              const last = lastWant();
              const known = many && last && x.types!.some((t) => t.toLowerCase() === last.toLowerCase()) ? x.types!.find((t) => t.toLowerCase() === last.toLowerCase())! : null;
              return (
                <>
                  <button class="b b--acc" type="button" title={known ? `Join for ${known} (your last choice)` : undefined} onClick={() => {
                    if (many && !known) setChoosing(choosing === x.id ? null : x.id);
                    else { openQueue(x.id); joinWhenReady(x.id, known); }
                  }}>{known ? `Join · ${known}` : 'Join'}</button>
                  {(known || !many) && <button class="ib" type="button" aria-label="More ways to join" title={known ? 'Choose a different spot type, or queue as leader' : 'Queue as leader'} onClick={() => setChoosing(choosing === x.id ? null : x.id)}><Icon name="down" small /></button>}
                </>
              );
            })()}
          </div>
          {choosing === x.id && <WantPick types={x.types ?? []} onPick={(w) => { setChoosing(null); rememberWant(w); openQueue(x.id); joinWhenReady(x.id, w); }} />}
          </Fragment>
        );
      })}
      <div class="brow">
        {queuesOn.value ? <button class="b b--out" type="button" onClick={() => setDlg({ k: 'new' })}>New queue</button>
          : <button class="b b--out b--soon" type="button" aria-disabled="true" title={QUEUES_SOON} onClick={() => toast(QUEUES_SOON)}>New queue <span class="soon">Soon</span></button>}
        <button class="b b--out b--roomout" type="button" onClick={() => setDlg({ k: 'new', room: true })}><MushroomHouse size={13} /> New room</button>
      </div>
    </>
  );
}

/** The socket opens asynchronously; send the join once the snapshot is in. */
function joinWhenReady(id: string, want: string | null) {
  let n = 0;
  const said = broughtNote();
  const t = window.setInterval(() => {
    n += 1;
    const v = shown.value;
    if (queueId.value !== id || n > 40) return window.clearInterval(t);
    if (v && v.role === 'member') {
      window.clearInterval(t);
      if (!v.state.me) { act({ a: 'join', want }); if (v.state.settings.room) said(); }
    }
  }, 50);
}

// ---------- member (O1): your place, and nothing else unless asked ----------

function MemberPanel({ v, expanded }: { v: MemberView; expanded: boolean }) {
  const e = v.me;
  const st = v.settings;
  usePlayerAlerts(v);
  const [showBoard, setShowBoard] = useState(false);
  if (!e && v.claim && v.status !== 'closed') {
    return (
      <>
        <p>{v.leaderIgn} added you as <b>{me.value?.profile?.ign}</b>{v.claim.pos ? <> · <b>#{v.claim.pos}</b> in line</> : v.claim.state === 'called' ? ' · called' : ' · in the party'}</p>
        <button class="b b--acc" type="button" onClick={() => act({ a: 'join' })}>Claim my place</button>
      </>
    );
  }
  if (!e) {
    const types = v.types ?? [];
    return (
      <>
        <p class="small muted">You’re not in this queue{v.status !== 'open' ? ` (${v.status})` : ''}.</p>
        {v.status === 'open' && types.length > 1 && <WantPick types={types} onPick={(w) => { rememberWant(w); act({ a: 'join', want: w }); }} />}
        <div class="brow">
          {v.status === 'open' && types.length <= 1 && <button class="b b--acc" type="button" onClick={() => act({ a: 'join' })}>Join</button>}
          {v.status === 'open' && types.length <= 1 && <button class="b b--out" type="button" title="Wait to join the party as a co-leader, without taking a training spot" onClick={() => act({ a: 'join', want: LEAD_WANT })}>Join as leader</button>}
          <button class="b b--out" type="button" onClick={() => { closeQueue(); me.value = { ...me.value!, currentQueueId: null }; }}>Back</button>
        </div>
        <PartyList v={v} />
      </>
    );
  }
  return (
    <>
      {v.ping && e.state === 'waiting' && (
        <div class="banner banner--fill" role="alert">
          <div class="banner__eyebrow">Spot open · fill needed</div>
          <div class="banner__title">Ch {st.channel} · {v.ping.slotTag}</div>
          <div class="brow"><button class="b b--dark" type="button" onClick={() => act({ a: 'accept_fill', pingId: v.ping!.id })}>Accept</button></div>
        </div>
      )}
      {e.state === 'called' && <CalledBanner e={e} v={v} />}
      {e.state === 'waiting' && (
        <div class="row kv">
          <K c="pk">In line</K>
          <div class="pos-big kv__v grow" aria-live="polite"><b>#{v.myPos}</b><span>in line</span></div>
          {((v.types?.length ?? 0) > 1 || e.want === LEAD_WANT) && (
            <select class="select want-mini" aria-label="Spot you're waiting for" value={e.want ?? ''} onChange={(ev) => act({ a: 'set_want', want: (ev.target as HTMLSelectElement).value || null })}>
              <option value="">Any spot</option>
              {(v.types ?? []).length > 1 && v.types.map((t) => <option value={t}>{t}</option>)}
              <option value={LEAD_WANT}>As leader</option>
            </select>
          )}
          <button class="b b--out" type="button" onClick={() => act({ a: 'leave' })}>Leave</button>
        </div>
      )}
      {e.state === 'waiting' && e.want === LEAD_WANT && <p class="small muted prio-note"><span class="want-tag lead-tag">Leader</span> <span>You’re waiting to lead. The leader brings you in as a co-leader, without a spot.</span></p>}
      {e.state === 'waiting' && (() => {
        const mine = v.board?.slots.filter((x) => priorityOf(e.guild, [x.guild])) ?? [];
        return mine.length ? <p class="small muted prio-note"><span class="want-tag guild-tag">{mine[0].guild} priority</span> <span>{`${mine.map((x) => x.tag).join(', ')} ${mine.length > 1 ? 'call' : 'calls'} ${mine[0].guild} first, so you may be called sooner.`}</span></p> : null;
      })()}
      {e.state === 'party' && !e.away && !e.covering && e.trainingMin && e.seatedAt && serverNow() >= e.seatedAt + e.trainingMin * 60_000 && (
        <div class="banner banner--you" role="alert">
          <div class="banner__title">Your planned time is up</div>
          <div class="small">Still training? Or tap I’m done and the next player gets your spot.</div>
          <div class="row">
            <button class="b b--dark" type="button" onClick={() => act({ a: 'extend', minutes: 60 })}>+1h, still training</button>
            <button class="b b--out" type="button" onClick={() => act({ a: 'leave' })}>I’m done</button>
          </div>
        </div>
      )}
      {e.state === 'party' && (
        <div class="row kv">
          <K c={e.away || e.covering ? 'gy' : 'pk'}>{e.away ? 'Away' : e.covering ? 'Covering' : 'Training'}</K>
          <div class="grow kv__v kv__v--col"><b style={{ fontWeight: 600 }}>{e.away ? 'Away · your spot is covered' : e.covering ? 'Covering a spot' : 'In the party'}</b>{e.fill ? ' (fill)' : ''}{e.away ? <div class="small muted">Back by {new Date(e.away.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}; you keep your place</div> : e.covering ? <div class="small muted">Until {new Date(e.covering.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div> : null}<div class="small muted">{e.seatedAt ? duration(serverNow() - e.seatedAt) : ''}{e.trainingMin ? ` of ${plannedLabel(e.trainingMin)}` : ''}</div></div>
          <button class="b b--out" type="button" title="Leave the party: your spot goes to the next player" onClick={() => act({ a: 'leave' })}>I’m done</button>
        </div>
      )}
      {e.state === 'party' && <MyExp eid={e.id} />}
      {expanded || showBoard ? <PartyList v={v} /> : (
        <button class="toggle-row" type="button" onClick={() => setShowBoard(true)}><span class="grow" style={{ textAlign: 'left' }}>Show party and line</span><Icon name="down" small /></button>
      )}
    </>
  );
}

/** For players: a chime when you reach #1, and 5 minutes before your training time ends. */
function usePlayerAlerts(v: MemberView) {
  const e = v.me;
  const prevPos = useRef<number | null>(null);
  const warned = useRef<string | null>(null);
  useTick(!!e && e.state === 'party' && !!e.trainingMin, 15_000);
  useEffect(() => {
    if (prevPos.current !== null && prevPos.current > 1 && v.myPos === 1) {
      chime(); toast('You’re #1 in line: you’re next!');
    }
    prevPos.current = v.myPos;
  }, [v.myPos]);
  useEffect(() => {
    if (!e || e.state !== 'party' || !e.trainingMin || !e.seatedAt) return;
    const left = e.seatedAt + e.trainingMin * 60_000 - serverNow();
    const key = `${e.id}:${e.trainingMin}`;
    if (left > 0 && left <= 5 * 60_000 && warned.current !== key) {
      warned.current = key;
      chime(); toast(`About ${Math.max(1, Math.ceil(left / 60_000))} min left of your training time`);
    }
  });
}

/** The spot type a player last queued for, so Join can be one tap. */
const WANT_KEY = 'tq.want';
function lastWant(): string | null { try { return localStorage.getItem(WANT_KEY); } catch { return null; } }
function rememberWant(w: string | null) { if (w === LEAD_WANT) return; try { if (w) localStorage.setItem(WANT_KEY, w); else localStorage.removeItem(WANT_KEY); } catch { /* private mode */ } }

function CalledBanner({ e, v }: { e: Entry; v: MemberView }) {
  useTick(true);
  const left = (e.calledAt ?? 0) + v.settings.graceSec * 1000 - serverNow();
  // Keep ringing (every 10 s, up to a minute) until they answer, so it can't be missed.
  useEffect(() => {
    if (e.ack) return;
    let n = 0;
    const id = setInterval(() => { if (++n > 6) clearInterval(id); else callAlarm(); }, 10_000);
    return () => clearInterval(id);
  }, [e.ack, e.calledAt]);
  return (
    <div class={`banner banner--you${e.ack ? '' : ' banner--ring'}`} role="alert">
      <div class="banner__eyebrow">You’re up{e.fill ? ' · fill' : ''}</div>
      <div class="kv"><K c="yl">Spot</K><div class="kv__v banner__title">Go to Ch {v.settings.channel} · {v.myCalledTag}</div></div>
      <div class="kv"><K c="yl">Leader</K><div class="kv__v"><span class="grow ellipsis">{v.leaderIgn}</span><button class="b b--mini" type="button" title="Copy the leader's name to whisper them" aria-label={`Copy leader’s name (${v.leaderIgn})`} onClick={() => copyName(v.leaderIgn, 'w')}>Copy</button></div></div>
      <div class="kv"><K c="yl">Time</K><div class="kv__v"><span class={`cd${left > 0 ? '' : ' late'}`}>{left > 0 ? mmss(left) : 'Late'}</span><span class="cd-bar"><i style={{ width: `${Math.max(0, Math.min(100, (left / (v.settings.graceSec * 1000)) * 100))}%` }} /></span></div></div>
      <div class="small">{v.leaderIgn} will invite you. Arrive within the timer.</div>
      <div class="row">
        {e.ack ? <button class="b b--dark" type="button" disabled>On my way ✓</button> : <button class="b b--dark" type="button" onClick={() => act({ a: 'ack' })}>On my way</button>}
        <button class="b b--out" type="button" onClick={() => act({ a: 'leave' })}>Leave</button>
      </div>
    </div>
  );
}

/** The reserved guild this player belongs to (they get called first for that spot), if any. */
const priorityOf = (guild: string | null | undefined, guilds: Array<string | null | undefined>): string | null => {
  const g = guild?.trim().toLowerCase();
  return (g && guilds.find((x) => x && x.trim().toLowerCase() === g)) || null;
};

/** Leader: reserve an open spot for a guild (its members get called first), or remove the reserve. */
function ReserveForm({ s, slotId, onDone }: { s: QueueState; slotId: string; onDone: () => void }) {
  const sl = s.slots[slotId];
  const [g, setG] = useState(sl?.reservedGuild ?? '');
  if (!sl) return null;
  const counts = new Map<string, number>();
  for (const e of Object.values(s.entries)) if (e.guild?.trim() && (e.state === 'waiting' || e.state === 'party')) counts.set(e.guild.trim(), (counts.get(e.guild.trim()) ?? 0) + 1);
  const sugg = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const save = (guild: string | null) => { act({ a: 'reserve', slotId, guild }); onDone(); };
  return (
    <form class="want-pick reserve-form" onSubmit={(ev) => { ev.preventDefault(); if (g.trim()) save(g.trim()); }}>
      <span class="small muted">Reserve {sl.tag} for a guild: its members get called first. Anyone can still be seated by hand.</span>
      <div class="grow"><TextField label="Guild" value={g} maxLength={24} placeholder="Guild name" onInput={setG} grabsFocus /></div>
      {sugg.length > 0 && <div class="reserve-sugg">{sugg.map(([name, n]) => <button class="want-tag want-tag--btn" type="button" onClick={() => setG(name)}>{name} · {n}</button>)}</div>}
      <div class="brow">
        <button class="b b--acc" type="submit" disabled={!g.trim()}>Reserve</button>
        {sl.reservedGuild && <button class="b b--out" type="button" onClick={() => save(null)}>Remove reserve</button>}
        <button class="b b--out" type="button" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

/** O13: the party, each member's time in, and planned time if set. Open by default here. */
/** The whole board, read-only: who's in each spot and for how long, leaders, and the waiting line. */
function PartyList({ v }: { v: MemberView }) {
  useTick(true, 5_000);
  const now = serverNow();
  const b = v.board;
  if (!b) return null;
  return (
    <>
      {b.leaders.length > 0 && <div class="ov__sec ov__sec--leaders"><span>Leaders</span><span>run the queue</span></div>}
      {b.leaders.map((l) => (
        <div class={`r r--leader${l.spot ? ' r--leader-spot' : ''}${l.me ? ' r--me' : ''}`}>
          <LeadK c={l.me ? 'pk' : 'yl'} role={l.role === 'leader' ? 'Leader' : 'Co-leader'} />
          <div class="r__main"><div class="r__name">{!l.spot && <LvBadge eid={l.eid} />}{l.ign}{l.me ? ' (you)' : <StatusDot on={l.on} dot />}{!l.spot && <ExpChips eid={l.eid} />}</div><div class="r__meta">{l.spot ? `training in ${l.spot}` : l.inParty ? 'in the party, no spot' : 'running the queue'}</div>{!l.spot && <ExpGauge eid={l.eid} gz={l.me ? undefined : l.ign} />}</div>
        </div>
      ))}
      <div class="ov__sec"><span>Party</span><span><PartyRate eids={[...b.slots.map((x) => x.who?.eid), ...b.leaders.filter((l) => !l.spot).map((l) => l.eid)]} />{v.counts.party} in · {v.counts.called} called · {v.counts.slots - v.counts.party - v.counts.called} open</span></div>
      {b.slots.map((sl, si) => {
        const w = sl.who;
        if (!w) return (
          <div class="r r--open-spot"><SpotK c="gr" tag={sl.tag} n={si + 1} /><div class="r__main"><div class="r__name"><span class="okb">OPEN</span><SpotName tag={sl.tag} kinds={(v.types?.length ?? 0) > 1} />{sl.guild && <span class="want-tag guild-tag">{sl.guild}</span>}</div>{sl.guild && <div class="r__meta">{`${sl.guild} called first`}</div>}</div></div>
        );
        const t = w.since ? now - w.since : 0;
        return (
          <div class={`r${w.me ? ' r--me' : ''}`}>
            <SpotK c={w.me ? 'pk' : w.state === 'called' ? 'yl' : 'bl'} tag={sl.tag} n={si + 1} />
            <div class="r__main">
              <div class="r__name"><LvBadge eid={w.eid} />{w.ign}{w.me ? ' (you)' : <StatusDot on={w.on} hand={w.hand} dot />}<ExpChips eid={w.eid} /></div>
              {(sl.guild || w.covering || w.leader || w.colead || w.fill || w.guild || ((v.types?.length ?? 0) > 1 && !plainTag(sl.tag))) && <div class="r__meta"><SpotName tag={sl.tag} kinds={(v.types?.length ?? 0) > 1} />{sl.guild && <span class="want-tag guild-tag">{sl.guild}</span>}{[w.covering ? `covering for ${w.covering.forIgn} (away)` : '', w.leader ? 'leader' : w.colead ? 'co-leader' : '', w.fill ? 'fill' : '', w.guild ?? ''].filter(Boolean).join(' · ')}</div>}
              <ExpGauge eid={w.eid} gz={w.me ? undefined : w.ign} />
            </div>
            <span class={`r__right${w.trainingMin && w.since && leftLabel(w.since + w.trainingMin * 60_000, now).late ? ' late' : ''}`}>{w.state === 'called' ? 'on the way' : w.covering ? (w.covering.until > now ? `back in ${mmss(w.covering.until - now)}` : 'back any time') : w.trainingMin && w.since ? leftLabel(w.since + w.trainingMin * 60_000, now).text : shortDur(t)}</span>
          </div>
        );
      })}
      <div class="ov__sec" style={{ marginTop: '4px' }}><span>Waiting line</span><span>{b.line.length} waiting</span></div>
      {b.line.length === 0 && <p class="small muted">Nobody waiting.</p>}
      <div class="line-scroll">
      {b.line.map((e, i) => (
        <div class={`list-row${e.me ? ' list-row--me' : ''}`} ref={e.me ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}>
          <span class="list-row__n">{i + 1}</span>
          <span class="grow ellipsis">{e.ign}{e.me ? ' (you)' : ''}</span>{!e.me && <StatusDot on={e.on} hand={e.hand} dot />}
          {e.want && e.want !== 'Any' && <span class={`want-tag${e.want === LEAD_WANT ? ' lead-tag' : ''}`}>{e.want}</span>}
          {(() => { const p = priorityOf(e.guild, b.slots.map((x) => x.guild)); return p ? <span class="want-tag guild-tag" title={`${p}: called first for the spot reserved for this guild`}>{p}</span> : null; })()}
          <span class="muted small">{shortDur(now - e.joinedAt)}</span>
        </div>
      ))}
      </div>
    </>
  );
}

// ---------- leader (O3) ----------

function LeaderPanel({ s, subscribers, expanded, setDlg, onHide }: { s: QueueState; subscribers: number; expanded: boolean; setDlg: (d: Dlg) => void; onHide: () => void }) {
  const slots = sortedSlots(s);
  const line = waitingLine(s);
  const party = seatedEntries(s).length;
  const called = calledEntries(s);
  const free = freeSlots(s);
  const owner = me.value?.userId === s.leaderId; // co-leaders see this panel too
  useDueAlerts(s);
  const lead = entryOfUser(s, s.leaderId);
  const kinds = spotTypes(s).length > 1; // show spot names only when they tell spots apart

  useTick(called.length > 0 || Object.values(s.entries).some((e) => e.covering));
  const now = serverNow();
  const canCall = line.some((e) => free.some((f) => wantsSlot(e, f)));
  // Drag a seated row onto another spot's row to move them there, or to swap.
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [lineDrag, setLineDrag] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [sub, setSub] = useState<'time' | 'swap' | 'reserve' | null>(null);
  const [lineOver, setLineOver] = useState<number | null>(null);
  const dropProps = (slotId: string, holderId: string | null, holderState: string | null) => {
    const ok = !!dragId && dragId !== holderId && (!holderId || holderState === 'party');
    const seat = !!lineDrag && !holderId; // from the waiting line onto an open spot
    const swap = !!lineDrag && !!holderId && holderState === 'party' && holderId !== lead?.id; // onto a seated player: swap them out
    return {
      onDragOver: (e: DragEvent) => { if (ok || seat || swap) { e.preventDefault(); setOverId(slotId); } },
      onDragLeave: () => setOverId(null),
      onDrop: (e: DragEvent) => {
        e.preventDefault(); setOverId(null);
        if (seat) act({ a: 'seat', entryId: lineDrag!, slotId });
        else if (swap) actUndoable([{ a: 'swap', outEntryId: holderId!, inEntryId: lineDrag! }], 'Swapped');
        else if (ok) act({ a: 'move_slot', entryId: dragId!, slotId });
        setDragId(null); setLineDrag(null);
      },
      class: overId === slotId ? 'r r--drop' : 'r',
    };
  };
  if (!expanded) {
    return (
      <>
        <div class="ov__sec"><span>{party}/{slots.length} seated · {line.length} waiting</span><span>{s.status !== 'open' ? s.status : ''}</span></div>
        {called.map((e) => <CalledRow key={e.id} e={e} s={s} now={now} />)}
        <div class="brow">
          <button class="b b--acc" type="button" disabled={!canCall} onClick={() => callNextAndCopy()}>Call next<Key k="N" /></button>
          {free[0] && <button class="b b--you" type="button" onClick={() => setDlg({ k: 'ping', slotId: free[0].id })}>Ping for fill<Key k="P" /></button>}
        </div>
      </>
    );
  }
  return (
    <>
      <div class="ov__sec ov__sec--leaders"><span>Leaders</span><button class="sec-btn" type="button" title="See the overlay the way players do. Calls, auto-call and auto-seat keep working." onClick={onHide}>Hide leader controls</button></div>
      {allLeaders(s).map((l) => {
        const you = l.userId === me.value?.userId;
        const spot = l.entry?.slotId ? s.slots[l.entry.slotId]?.tag : null;
        return (
          <div class={`r r--leader${spot ? ' r--leader-spot' : ''}`} key={l.userId}>
            <LeadK c={you ? 'pk' : 'yl'} role={l.role} />
            <div class="r__main"><div class="r__name">{!spot && <LvBadge eid={l.entry?.id} />}{l.ign}{you ? ' (you)' : <OverlayDot userId={l.userId} />}{!spot && <ExpChips eid={l.entry?.id} />}</div><div class="r__meta">{spot ? `training in ${spot}` : l.entry ? 'in the party, no spot' : 'running the queue'}</div>{!spot && <ExpGauge eid={l.entry?.id} gz={you ? undefined : l.ign} />}</div>
            {spot ? null : l.entry && <TakeSpot s={s} compact userId={l.userId} />}
            {l.entry
              ? <button class="b b--out" type="button" title={spot ? 'Out of the party, freeing their spot; still runs the queue' : 'Out of the party; still runs the queue'} onClick={() => act({ a: 'leader_party', userId: l.userId, inParty: false })}>Out</button>
              : <button class="b b--out" type="button" title="Into the party without a spot" onClick={() => act({ a: 'leader_party', userId: l.userId, inParty: true })}>Join party</button>}
            {owner && l.role === 'Co-leader' && <button class="b b--out" type="button" title="Stop co-leading" onClick={() => act({ a: 'set_colead', userId: l.userId, on: false })}>Stop</button>}
            {you && !owner && <button class="b b--out" type="button" title="Stop co-leading and leave this queue" onClick={() => { if (confirm('Leave this queue? You stop co-leading and leave the party.')) act({ a: 'colead_quit' }); }}>Leave queue</button>}
          </div>
        );
      })}
      {(() => { const mine = me.value && entryOfUser(s, me.value.userId); return mine?.state === 'party' ? <MyExp eid={mine.id} /> : null; })()}
      <div class="ov__sec"><span>Party</span><PartySize s={s} /><span><PartyRate eids={partyEntries(s).map((x) => x.id)} />{free.length > 0 && <span class="okb okb--gold">{free.length} OPEN</span>}{party} in{called.length ? ` · ${called.length} called` : ''}{offlineCount.value ? ` · ${offlineCount.value} offline` : ''}</span></div>
      {slots.map((sl) => {
        const h = slotHolder(s, sl.id);
        if (h?.state === 'called') return <CalledRow key={sl.id} e={h} s={s} now={now} />;
        if (!h) {
          const pinging = s.ping && s.ping.slotId === sl.id && s.ping.expiresAt > now;
          const wanting = line.filter((e) => wantsSlot(e, sl));
          const members = sl.reservedGuild ? wanting.filter((e) => priorityOf(e.guild, [sl.reservedGuild])).length : 0;
          const rOpen = menuFor === `slot:${sl.id}`;
          const next = nextToCall(s, sl.id)?.entry;
          const meta = pinging ? `Fill ping out · ${mmss(s.ping!.expiresAt - now)}`
            : next ? `Next: ${next.ign}${sl.reservedGuild && members ? ` (${sl.reservedGuild})` : ''} · ${wanting.length} waiting`
            : sl.reservedGuild ? `No ${sl.reservedGuild} or anyone else waiting` : 'Nobody in line wants it';
          return (
            <Fragment key={sl.id}>
            <div {...dropProps(sl.id, null, null)} class={`${dropProps(sl.id, null, null).class} r--free`}>
              <SpotK c="gr" tag={sl.tag} n={sl.idx + 1} />
              <div class="r__main"><div class="r__name"><span class="okb">OPEN</span><SpotName tag={sl.tag} kinds={kinds} />{sl.reservedGuild && <span class="want-tag guild-tag">{sl.reservedGuild}</span>}</div><div class="r__meta">{meta}</div></div>
              {pinging ? <button class="b b--out" type="button" onClick={() => act({ a: 'cancel_ping' })}>Cancel</button>
                : next ? <button class="b b--acc call-btn" type="button" title={`Call ${next.ign} to ${sl.tag} (copies their name to whisper)`} onClick={() => callNextAndCopy(sl.id)}><span class="ellipsis">Call {next.ign}</span></button>
                : <button class="b b--you" type="button" onClick={() => setDlg({ k: 'ping', slotId: sl.id })}>Ping for fill{free[0]?.id === sl.id && <Key k="P" />}</button>}
              <button class={`ib${rOpen ? ' ib--on' : ''}`} type="button" aria-label={`More for ${sl.tag}`} title="More: ping for fill, reserve for a guild" onClick={() => { setMenuFor(rOpen ? null : `slot:${sl.id}`); setSub(null); }}><Icon name="more" small /></button>
            </div>
            {rOpen && sub !== 'reserve' && (
              <div class="row-menu">
                {!pinging && next && <button class="b b--out" type="button" title="Ask the line, subscribers or Discord to fill it fast, even with people waiting" onClick={() => { setMenuFor(null); setDlg({ k: 'ping', slotId: sl.id }); }}>Ping for fill anyway</button>}
                <button class="b b--out" type="button" onClick={() => setSub('reserve')}>{sl.reservedGuild ? `Reserved for ${sl.reservedGuild}…` : 'Reserve for guild…'}</button>
              </div>
            )}
            {rOpen && sub === 'reserve' && <ReserveForm s={s} slotId={sl.id} onDone={() => { setMenuFor(null); setSub(null); }} />}
            </Fragment>
          );
        }
        if (h.random) {
          return (
            <div key={sl.id} {...dropProps(sl.id, h.id, h.state)} draggable title="Drag onto another spot to move or swap"
              onDragStart={(e: DragEvent) => { e.dataTransfer?.setData('text/plain', h.id); setDragId(h.id); }} onDragEnd={() => { setDragId(null); setOverId(null); }}>
              <SpotK c="gy" tag={sl.tag} n={sl.idx + 1} />
              <div class="r__main"><div class="r__name">{h.ign}</div><div class="r__meta"><SpotName tag={sl.tag} kinds={kinds} />not from the queue</div></div>
              <button class="ib" type="button" aria-label={`Free ${sl.tag}`} title="Free this spot" onClick={() => act({ a: 'remove_from_party', entryId: h.id, reason: 'done' })}><Icon name="close" small /></button>
            </div>
          );
        }
        const isLead = h.userId === s.leaderId;
        const isMe = isLead && owner;
        // Leaders and co-leaders can be moved off their spot or out of the party by any leader.
        const rowLeader = !!h.userId && !h.covering && (isLead || isCoLeader(s, h.userId));
        const inFor = h.seatedAt ? shortDur(now - h.seatedAt) : '';
        const open = menuFor === h.id;
        // "On the way" until they've been seated 5 minutes, or until their shared EXP shows them training.
        const onWay = !!h.onWayAt && now - h.onWayAt < ON_WAY_MS && !h.covering && !h.fill && !earningExp(h.id);
        const due = !!(h.trainingMin && h.seatedAt && leftLabel(h.seatedAt + h.trainingMin * 60_000, now).late);
        return (
          <Fragment key={sl.id}>
          <div {...dropProps(sl.id, h.id, h.state)} class={`${dropProps(sl.id, h.id, h.state).class}${open ? ' r--open' : ''}${due ? ' r--due' : ''}`}
            draggable title="Drag onto another spot to move or swap"
            onDragStart={(e: DragEvent) => { e.dataTransfer?.setData('text/plain', h.id); setDragId(h.id); }} onDragEnd={() => { setDragId(null); setOverId(null); }}>
            <SpotK c={isMe ? 'pk' : due ? 'yl' : h.covering || h.fill ? 'gy' : 'bl'} tag={sl.tag} n={sl.idx + 1} title={due ? `${sl.tag}: their planned time is up` : undefined} />
            <div class="r__main"><div class="r__name"><LvBadge eid={h.id} /><CopyName ign={h.ign} />{isMe ? ' (you)' : isLead ? ' (leader)' : null}{!isMe && !isLead && <OverlayDot userId={h.userId} hand dot />}<ExpChips eid={h.id} /></div>{(h.covering || sl.reservedGuild || (h.userId && isCoLeader(s, h.userId)) || h.guild || (kinds && !plainTag(sl.tag))) && <div class="r__meta"><SpotName tag={sl.tag} kinds={kinds} />{h.covering ? <>covering for <b>{s.entries[h.covering.forId]?.ign ?? 'someone'}</b> (away)</> : <>{sl.reservedGuild && <span class="want-tag guild-tag">{sl.reservedGuild}</span>}{[h.userId && isCoLeader(s, h.userId) ? 'co-leader' : '', h.guild ?? ''].filter(Boolean).join(' · ')}</>}</div>}<ExpGauge eid={h.id} gz={isMe ? undefined : h.ign} /></div>
            {h.covering ? (
              <>
                <span class={`r__right${h.covering.until < now ? ' late' : ''}`}>{h.covering.until < now ? `over ${mmss(now - h.covering.until)}` : `back in ${mmss(h.covering.until - now)}`}</span>
                <button class="b b--acc" type="button" title={`${s.entries[h.covering.forId]?.ign ?? 'They'} get the spot back`} onClick={() => act({ a: 'cover_end', entryId: h.id })}>Back now</button>
              </>
            ) : h.fill ? (
              <>
                <span class="pill">Fill · {inFor}</span>
                <button class="b b--you" type="button" onClick={() => act({ a: 'promote_fill', entryId: h.id })}>Keep</button>
                <button class="b b--out" type="button" onClick={() => act({ a: 'release_fill', entryId: h.id })}>Release</button>
              </>
            ) : onWay ? (
              <>
                <span class="pill" title="Seated when they tapped “On my way”: they may not be here yet">On the way</span>
                <button class="b b--out" type="button" title="They never arrived: they’re taken out of the line, and the next player is called" onClick={() => actUndoable([{ a: 'no_show', entryId: h.id }], `${h.ign} marked no-show and taken out of the line`)}>No-show</button>
              </>
            ) : (
              <button class={`r__right r__time${due ? ' late' : ''}`} type="button" title="Time in the spot. Tap to set or extend their planned training time"
                onClick={() => { const t = !(open && sub === 'time'); setMenuFor(t ? h.id : null); setSub(t ? 'time' : null); }}>
                {h.trainingMin && h.seatedAt ? leftLabel(h.seatedAt + h.trainingMin * 60_000, now).text : h.seatedAt && now - h.seatedAt >= 60_000 ? inFor : <span class="quiet">set time</span>}
              </button>
            )}
            {!isLead && !h.covering && <button class="ib" type="button" aria-label={`Remove ${h.ign} from party`} title="Remove from party and call next (undo for 5 seconds)" onClick={() => removeAndCall(s, h)}><Icon name="person-remove" small /></button>}
            {(isMe || rowLeader || (!isLead && !h.covering) || (owner && !isLead && h.userId && !h.fill) || (!h.covering && !h.fill)) && <button class={`ib${open && sub === null ? ' ib--on' : ''}`} type="button" aria-label={`More for ${h.ign}`} title="More"
              onClick={() => { const t = !(open && sub === null); setMenuFor(t ? h.id : null); setSub(null); }}><Icon name="more" small /></button>}
          </div>
          {open && sub === null && (
            <div class="row-menu">
              {!h.covering && !h.fill && <button class="b b--out" type="button" aria-label={`Someone covers for ${h.ign}`} title="Cover: someone fills this spot for a while" onClick={() => { setMenuFor(null); setDlg({ k: 'cover', e: h }); }}>Cover…</button>}
              {!isLead && !h.covering && <button class="b b--out" type="button" title="Swap them out for someone in the line (or drag someone from the line onto this row)" onClick={() => setSub('swap')}>Swap with…</button>}
              {rowLeader && (
                <>
                  <button class="b b--out" type="button" title="Stays in the party and keeps leading; frees this spot" onClick={() => { setMenuFor(null); act({ a: 'leader_spot', userId: h.userId!, slotId: null }); }}>Off spot</button>
                </>
              )}
              {owner && !isLead && h.userId && !h.fill && (
                <>
                  <button class="b b--out" type="button" onClick={() => { setMenuFor(null); act({ a: 'set_colead', entryId: h.id, on: !isCoLeader(s, h.userId!) }); }}>{isCoLeader(s, h.userId) ? 'Stop co-lead' : 'Co-leader'}</button>
                  <button class="b b--out" type="button" onClick={() => { if (confirm(t(`Make ${h.ign} the leader? You lose the leader controls.`))) { setMenuFor(null); act({ a: 'transfer_leader', entryId: h.id }); } }}>Make leader</button>
                </>
              )}
            </div>
          )}
          {open && sub === 'time' && <TrainingPick compact e={h} now={now} onDone={() => { setSub(null); setMenuFor(null); }} />}
          {open && sub === 'swap' && (
            <div class="want-pick">
              <span class="small muted">Swap {h.ign} for:</span>
              {line.map((w, i) => <button class="b b--acc" type="button" onClick={() => { setMenuFor(null); actUndoable([{ a: 'swap', outEntryId: h.id, inEntryId: w.id }], `Swapped ${h.ign} out for ${w.ign}`); }}>#{i + 1} {w.ign}</button>)}
              <button class="b b--out" type="button" onClick={() => { setMenuFor(null); setDlg({ k: 'add', replace: h }); }}>Someone else…</button>
            </div>
          )}
          </Fragment>
        );
      })}
      <div class="ov__sec" style={{ marginTop: '4px' }}><span>Waiting line</span><span>{line.length} waiting</span></div>
      {line.length > 0 && <p class="small muted drag-hint">Drag up or down to reorder, or onto a spot to seat or swap them in.</p>}
      {line.length === 0 && <p class="small muted">Nobody waiting.</p>}
      <div class="line-scroll">
      {line.map((e, i) => (
        <Fragment key={e.id}>
        <div class={`list-row${lineOver === i ? ' list-row--drop' : ''}`} draggable title="Drag up or down to reorder"
          onDragStart={(ev: DragEvent) => { ev.dataTransfer?.setData('text/plain', e.id); setLineDrag(e.id); }}
          onDragEnd={() => { setLineDrag(null); setLineOver(null); }}
          onDragOver={(ev: DragEvent) => { if (lineDrag && lineDrag !== e.id) { ev.preventDefault(); setLineOver(i); } }}
          onDragLeave={() => setLineOver(null)}
          onDrop={(ev: DragEvent) => { ev.preventDefault(); setLineOver(null); if (lineDrag && lineDrag !== e.id) act({ a: 'move', entryId: lineDrag, toIndex: i }); setLineDrag(null); }}>
          <Icon name="grip" small class="grip" />
          <span class="list-row__n">{i + 1}</span>
          <span class="grow lname"><CopyName ign={e.ign} /></span><OverlayDot userId={e.userId} hand dot />
          {e.want && e.want !== 'Any' && !(e.want === LEAD_WANT && owner && e.userId) && <span class={`want-tag${e.want === LEAD_WANT ? ' lead-tag' : ''}`} title={e.want === LEAD_WANT ? 'Queued to lead: never called to a spot' : undefined}>{e.want}</span>}
          {e.want === LEAD_WANT && owner && e.userId && <button class="b b--acc" type="button" title={`Bring ${e.ign} into the party as a co-leader, without a spot`} onClick={() => act({ a: 'set_colead', entryId: e.id, on: true })}>Bring in</button>}
          {(() => { const p = priorityOf(e.guild, Object.values(s.slots).map((x) => x.reservedGuild)); return p ? <span class="want-tag guild-tag" title={`${p}: called first for the spot reserved for this guild`}>{p}</span> : null; })()}
          <span class="muted small nowrap" title="Time waiting">{shortDur(now - e.joinedAt)}</span>
          <button class={`ib ib--more${menuFor === `line:${e.id}` ? ' ib--on' : ''}`} type="button" aria-label={`More for ${e.ign}`} title="Ping, move to front, remove" onClick={() => setMenuFor(menuFor === `line:${e.id}` ? null : `line:${e.id}`)}><Icon name="more" small /></button>
        </div>
        {menuFor === `line:${e.id}` && (
          <div class="row-menu">
            {e.userId && <button class="b b--out" type="button" title={`An alert in their overlay, and a Discord DM if linked`} onClick={() => { setMenuFor(null); nudge(e); }}>Ping {e.ign}</button>}
            {i > 0 && <button class="b b--out" type="button" onClick={() => { setMenuFor(null); act({ a: 'move', entryId: e.id, toIndex: 0 }); }}>Move to front</button>}
            <button class="b b--out b--danger" type="button" onClick={() => { setMenuFor(null); actUndoable([{ a: 'remove', entryId: e.id }], `Removed ${e.ign} from the line`); }}>Remove from line</button>
          </div>
        )}
        </Fragment>
      ))}
      </div>
      <div class="brow">
        {(() => { const n = nextToCall(s); return <button class="b b--acc call-next" type="button" disabled={!n} title={n ? `Call ${n.entry.ign} to ${n.slot.tag} (copies their name to whisper)` : 'Nobody in line fits an open spot'} onClick={() => callNextAndCopy()}><span class="ellipsis">{n ? `Call next · ${n.entry.ign} → ${n.slot.tag.replace(/ spot/i, '')}` : 'Call next'}</span><Key k="N" /></button>; })()}
        <button class="b b--out" type="button" onClick={() => setDlg({ k: 'add' })}>Add player<Key k="A" /></button>
      </div>
      {s.status === 'paused' && (
        // Pausing is done on the web page; if it's paused, offer a way back here.
        <div class="brow"><button class="b b--out" type="button" onClick={() => act({ a: 'set_status', status: 'open' })}>Paused · Resume</button></div>
      )}
    </>
  );
}


/** A leader who hid the controls: the players' view of the board, plus anyone called (to seat). */
function LeaderQuiet({ s, onShow }: { s: QueueState; onShow: () => void }) {
  useTick(true, 5_000);
  const now = serverNow();
  const uid = me.value?.userId ?? '';
  const sv = shown.value;
  const mv = memberView(s, { userId: uid, now, ign: null, watchParty: false, isSubscriber: false }, sv?.role === 'leader' ? sv.presence : undefined);
  const mine = entryOfUser(s, uid);
  return (
    <>
      <div class="quiet-bar"><span class="grow">Leader controls hidden</span><button class="b b--mini" type="button" onClick={onShow}>Show leader controls</button></div>
      {calledEntries(s).map((e) => <CalledRow key={e.id} e={e} s={s} now={now} />)}
      {mine?.state === 'party' && <MyExp eid={mine.id} />}
      <PartyList v={mv} />
    </>
  );
}

/** Leader: make the party bigger or smaller. Only empty spots can go, so it never drops below
 *  the number of people already in it. */
function PartySize({ s }: { s: QueueState }) {
  const slots = sortedSlots(s);
  const empty = slots.filter((x) => !slotHolder(s, x.id));
  const held = slots.length - empty.length;
  const send = (next: typeof slots) => act({ a: 'update', slots: next.map((x) => ({ id: x.id, tag: x.tag, reservedGuild: x.reservedGuild ?? null })) });
  const grow = () => send([...slots, { id: undefined as unknown as string, tag: nextSpotTag(slots.map((x) => x.tag)), reservedGuild: null } as typeof slots[number]]);
  // Remove the last empty spot (one without a fill ping out, if possible).
  const shrink = () => {
    const pick = [...empty].reverse().find((x) => s.ping?.slotId !== x.id) ?? empty[empty.length - 1];
    if (!pick) return;
    const left = slots.filter((x) => x.id !== pick.id);
    send(left.every((x) => plainTag(x.tag)) ? left.map((x, i) => ({ ...x, tag: `Spot ${i + 1}` })) : left);
  };
  const canShrink = slots.length > 1 && empty.length > 0;
  return (
    <span class="psize" title="Party size">
      <button class="psize__b" type="button" aria-label="One spot fewer" title={canShrink ? 'Remove an empty spot' : `${held} in the party: free a spot first`} disabled={!canShrink} onClick={shrink}>−</button>
      <b aria-label={`${slots.length} spots`}>{slots.length}</b>
      <button class="psize__b" type="button" aria-label="One spot more" title={slots.length >= LIMITS.slotsMax ? `${LIMITS.slotsMax} spots at most` : 'Add a spot'} disabled={slots.length >= LIMITS.slotsMax} onClick={grow}>+</button>
    </span>
  );
}

/** Leader: ping a player (alert in their overlay, plus a Discord DM if they linked Discord). */
function nudge(e: Entry) {
  act({ a: 'nudge', entryId: e.id });
  toast(`Pinged ${e.ign}`);
}

function CalledRow({ e, s, now }: { e: Entry; s: QueueState; now: number }) {
  const left = (e.calledAt ?? 0) + s.settings.graceSec * 1000 - now;
  const tag = e.calledSlot ? s.slots[e.calledSlot]?.tag : '';
  return (
    <div class={`called${left <= 0 ? ' late' : ''}`}>
      <div class="row">
        <div class="grow"><div class="r__name"><CopyName ign={e.ign} /><OverlayDot userId={e.userId} hand />{e.guild ? ` · ${e.guild}` : ''}{e.fill ? ' · fill' : ''}</div><div class="r__meta">Called to {tag}{e.ack ? ' · on the way' : ''}{e.skips ? ` · ${e.skips} skip` : ''}</div></div>
        <span class={`mono${left <= 0 ? ' late' : ''}`}>{left > 0 ? mmss(left) : 'Late'}</span>
        <WhisperInvite ign={e.ign} />
        {e.userId && <button class="ib" type="button" aria-label={`Ping ${e.ign}`} title={`Ping ${e.ign} again: an alert in their overlay, and a Discord DM if linked`} onClick={() => nudge(e)}><Icon name="bell" small /></button>}
      </div>
      <div class="brow">
        <button class="b b--acc" type="button" onClick={() => act({ a: 'seat', entryId: e.id })}>Seat<Key k="S" /></button>
        <button class="b b--out" type="button" onClick={() => actUndoable([{ a: 'no_show', entryId: e.id }], `${e.ign} marked no-show and taken out of the line`)}>No-show<Key k="X" /></button>
      </div>
    </div>
  );
}

/** The key that does the same thing while the overlay has focus. */
/** Choose which kind of spot to queue for. */
function WantPick({ types, onPick }: { types: string[]; onPick: (want: string | null) => void }) {
  return (
    <div class="want-pick">
      <span class="small muted">Queue for:</span>
      {types.map((t) => <button class="b b--acc" type="button" onClick={() => onPick(t)}>{t}</button>)}
      {types.length > 1 && <button class="b b--out" type="button" onClick={() => onPick(null)}>Any spot</button>}
      <button class="b b--out" type="button" title="Wait to join the party as a co-leader, without taking a training spot" onClick={() => onPick(LEAD_WANT)}>As leader</button>
    </div>
  );
}

/** Chime once when a seated player's training time runs out, or a called player passes their timer. */
function useDueAlerts(s: QueueState) {
  const told = useRef(new Set<string>());
  useTick(true, 5_000);
  const now = serverNow();
  useEffect(() => {
    const due: string[] = [];
    for (const e of Object.values(s.entries)) {
      if (e.state === 'party' && e.trainingMin && e.seatedAt && now > e.seatedAt + e.trainingMin * 60_000) due.push(`t:${e.id}:${e.trainingMin}`);
      if (e.state === 'called' && e.calledAt && now > e.calledAt + s.settings.graceSec * 1000) due.push(`c:${e.id}:${e.calledAt}`);
    }
    const fresh = due.filter((k) => !told.current.has(k));
    if (fresh.length) {
      chime();
      const names = fresh.map((k) => s.entries[k.split(':')[1]]?.ign).filter(Boolean);
      toast(fresh.some((k) => k.startsWith('t:')) ? `Time’s up: ${names.join(', ')}` : `Late: ${names.join(', ')}`);
    }
    told.current = new Set(due);
  });
}

/** One click: take the player out of the party and call the next in line to that spot. */
function removeAndCall(s: QueueState, h: Entry) {
  const sl = h.slotId ? s.slots[h.slotId] : undefined;
  const next = sl ? waitingLine(s).find((e) => wantsSlot(e, sl)) : undefined;
  const acts: Action[] = [{ a: 'remove_from_party', entryId: h.id, reason: 'done' }];
  if (next && h.slotId) acts.push({ a: 'call_next', slotId: h.slotId });
  actUndoable(acts, next ? `Removed ${h.ign}, called ${next.ign}` : `Removed ${h.ign}`);
}

/** Shortcut labels: shown for a leader's first few sessions (or always/never, in settings). */
const showKeys = signal(true);
const Key = ({ k }: { k: string }) => (showKeys.value ? <span class="b__key">(shortcut: {k})</span> : null);
function leadSessions(): number {
  try {
    if (!sessionStorage.getItem('tq.leadCounted')) {
      sessionStorage.setItem('tq.leadCounted', '1');
      localStorage.setItem('tq.leadSessions', String(Number(localStorage.getItem('tq.leadSessions') ?? 0) + 1));
    }
    return Number(localStorage.getItem('tq.leadSessions') ?? 0);
  } catch { return 0; }
}

const shortDur = (ms: number) => duration(ms).replace(' min', 'm').replace(' h ', 'h ');

// ---------- alerts from other queues ----------

function AlertBanner({ a }: { a: Alert }) {
  const n = a.note;
  useTick(n.k === 'fill_ping');
  if (n.k === 'fill_ping') {
    return (
      <div class="banner banner--fill" role="alert">
        <div class="banner__eyebrow">Spot open · fill needed · {mmss(n.expiresAt - Date.now())}</div>
        <div class="banner__title">Ch {n.channel} · {n.slotTag}</div>
        <div class="small">{n.leaderIgn} is asking the line and subscribers. First to accept gets it.</div>
        <div class="brow">
          <button class="b b--dark" type="button" onClick={() => acceptFill(a)}>Accept</button>
          <button class="b b--out" type="button" onClick={() => dismissAlert(a.id)}>Pass</button>
        </div>
      </div>
    );
  }
  if (n.k === 'nudge') {
    return (
      <div class="banner banner--nudge" role="alert">
        <div class="banner__eyebrow">Ping from the leader</div>
        <div class="banner__title">{n.leaderIgn} is pinging you</div>
        <div class="small">{n.called ? `You’re called to ${n.called} · Ch ${n.channel}` : n.pos ? `You’re #${n.pos} in line · Ch ${n.channel}` : `Ch ${n.channel} · ${n.mapName}`}</div>
        <div class="brow">
          <button class="b b--dark" type="button" onClick={() => { copyName(n.leaderIgn, 'w'); dismissAlert(a.id); }}>Whisper {n.leaderIgn}</button>
          <button class="b b--out" type="button" onClick={() => dismissAlert(a.id)}>OK</button>
        </div>
      </div>
    );
  }
  if (n.k !== 'called') return null;
  return (
    <div class="banner banner--you" role="alert">
      <div class="banner__eyebrow">You’re up</div>
      <div class="banner__title">Ch {n.channel} · {n.slotTag}</div>
      <div class="brow"><button class="b b--dark" type="button" onClick={() => { dismissAlert(a.id); openQueue(n.queueId); me.value = { ...me.value!, currentQueueId: n.queueId }; }}>Show</button></div>
    </div>
  );
}

// ---------- dialogs and settings ----------

function Dialogs({ dlg, setDlg, settings, update }: { dlg: NonNullable<Dlg>; setDlg: (d: Dlg) => void; settings: ReturnType<typeof loadSettings>; update: (p: Partial<ReturnType<typeof loadSettings>>) => void }) {
  const close = () => setDlg(null);
  const v = shown.value;
  const s = v?.role === 'leader' ? v.state : null;
  switch (dlg.k) {
    case 'new': return <NewQueueDialog overlay startRoom={dlg.room} lobby={[...lobby.value.values()]} onClose={close} onCreated={(id) => { close(); openQueue(id); }} />;
    case 'cover': return s ? <CoverDialog overlay entry={dlg.e} state={s} onClose={close} /> : null;
    case 'add': return <AddPlayerDialog overlay replace={dlg.replace} onClose={close} />;
    case 'edit': return s ? <EditQueueDialog overlay state={s} onClose={close} /> : null;
    case 'ping': return s ? <PingDialog overlay slotId={dlg.slotId} state={s} subscribers={v?.role === 'leader' ? v.subscribers : 0} onClose={close} /> : null;
    case 'seat': return s ? <SeatDialog overlay entry={dlg.e} state={s} onClose={close} /> : null;
    case 'settings': return <SettingsDialog settings={settings} update={update} onClose={close} />;
  }
}

/** Settings: "Your EXP on your phone" (the QR code), opened on demand. */
function SetPhone() {
  const [open, setOpen] = useState(false);
  return open ? <PhoneCodeLazy onClose={() => setOpen(false)} /> : <button class="b b--out set-mine" type="button" onClick={() => setOpen(true)}>Your EXP on your phone</button>;
}

function SettingsDialog({ settings, update, onClose }: { settings: ReturnType<typeof loadSettings>; update: (p: Partial<ReturnType<typeof loadSettings>>) => void; onClose: () => void }) {
  const [api, setApi] = useState(settings.apiBase);
  return (
    <div class="dlg-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div class="dlg" role="dialog" aria-label="Overlay settings">
        <h2 class="dlg__title">Overlay settings</h2>
        <div class="dlg__body">
          {isTauri && (
            <>
              <label class="select-label" for="op">How see-through: background {Math.round(settings.opacity * 100)}%</label>
              <input id="op" type="range" min={20} max={100} step={5} value={Math.round(settings.opacity * 100)} onInput={(e) => update({ opacity: Number((e.target as HTMLInputElement).value) / 100 })} />
            </>
          )}
          {(isTauri || inPip || inPlainWin) && (
            <label class="radio-row">
              <input type="checkbox" checked={settings.onTop !== false} onChange={() => switchOnTop(settings.onTop === false, update)} />
              <span><span style={{ display: 'block' }}>Keep on top of the game</span><span class="small muted">{settings.onTop === false ? 'Off: an ordinary window. Alt+Tab to it, and it goes behind the game.' : 'Turn off to make it an ordinary window you can Alt+Tab to.'}</span></span>
            </label>
          )}
          {(isTauri || inPip || inPlainWin) && (
            <div class="row" style={{ gap: '8px' }}><span class="small">Window size</span>
              <span class="seg" role="radiogroup" aria-label="Window size">
                <button type="button" role="radio" aria-checked={!keepSize.value} class={keepSize.value ? '' : 'on'} onClick={() => setKeep(false)}>Fit to content</button>
                <button type="button" role="radio" aria-checked={keepSize.value} class={keepSize.value ? 'on' : ''} onClick={() => setKeep(true)}>Keep my size</button>
              </span>
            </div>
          )}
          <div class="row set-theme" style={{ gap: '8px' }}><span class="small">Appearance</span>
            <span class="seg" role="radiogroup" aria-label="Appearance">
              {([['light', 'Light'], ['dark', 'Dark'], ['system', 'Match my computer']] as const).map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={(settings.theme ?? 'dark') === k} class={(settings.theme ?? 'dark') === k ? 'on' : ''} onClick={() => { update({ theme: k }); applyTheme(k); }}>{l}</button>
              ))}
            </span>
          </div>
          {me.value?.profile && <a class="b b--out set-mine" href={playerLink(me.value.profile.ign)} target="_blank" rel="noopener">My sessions and parses ↗</a>}
          {me.value?.profile && !phone && <SetPhone />}
          <label class="row" data-notranslate style={{ gap: '8px' }}><span class="small">Language / Ngôn ngữ</span>
            <select class="select" style={{ width: 'auto', height: '24px' }} value={lang.value} onChange={(e) => setLang((e.target as HTMLSelectElement).value as 'en' | 'vi')}>
              <option value="en">English</option><option value="vi">Tiếng Việt</option>
            </select>
          </label>
          {shown.value?.role === 'leader' && shown.value.state.leaderId === me.value?.userId && (
            <div class="brow">
              {shown.value.state.status === 'open'
                ? <button class="b b--out" type="button" onClick={() => { act({ a: 'set_status', status: 'paused' }); onClose(); }}>Pause (no new joins)</button>
                : <button class="b b--out" type="button" onClick={() => { act({ a: 'set_status', status: 'open' }); onClose(); }}>Resume queue</button>}
              <button class="b b--err" type="button" onClick={() => { if (confirm(t('Close the queue? Everyone in it is told.'))) { act({ a: 'set_status', status: 'closed' }); onClose(); } }}>Close queue</button>
            </div>
          )}
          {shown.value?.role === 'leader' && (
            <label class="row" style={{ gap: '8px' }}><span class="small">Click a name to copy</span>
              <select class="select" style={{ width: 'auto', height: '24px' }} value={copyMode.value} onChange={(e) => setCopyMode((e.target as HTMLSelectElement).value as 'w' | 'invite')}>
                <option value="w">/w Name (whisper)</option><option value="invite">/invite Name (party invite)</option>
              </select>
            </label>
          )}
          <label class="radio-row"><input type="checkbox" checked={settings.sound} onChange={() => update({ sound: !settings.sound })} /><span>Sound on alerts</span></label>
          <label class="radio-row"><input type="checkbox" checked={settings.shareExp !== false} onChange={() => update({ shareExp: settings.shareExp === false })} /><span>Share my EXP with the party <span class="small muted">(asked each time you’re in a party; your browser still asks which window)</span></span></label>
          {shown.value?.role === 'leader' && (
            <label class="radio-row"><input type="checkbox" checked={!!shown.value.state.settings.autoSeat} onChange={() => act({ a: 'update', autoSeat: !(shown.value as { state: QueueState }).state.settings.autoSeat })} /><span>Auto-seat <span class="small muted">(seat called players as soon as they tap “On my way”)</span></span></label>
          )}
          <label class="radio-row"><input type="checkbox" checked={showKeys.value} onChange={() => update({ hints: !showKeys.value })} /><span>Show keyboard shortcut labels on buttons <span class="small muted">(N call next · S seat · X no-show · P ping · A add)</span></span></label>
          {isTauri && <TextField label="App URL" value={api} onInput={setApi} grabsFocus />}
          {me.value && <LinkDiscord overlay />}
          {me.value && accounts.value.length > 1 && <button class="b b--out" type="button" onClick={() => { switchCharacter(); onClose(); }}>Switch character</button>}
          {me.value && <button class="b b--err" type="button" onClick={() => { void signOut(); onClose(); }}>Sign out</button>}
          <p class="small muted">Use the game in windowed or borderless mode; no overlay can draw over exclusive fullscreen. The overlay never reads or touches the game.</p>
        </div>
        <div class="dlg__actions">
          <button class="b b--acc" type="button" onClick={() => { if (isTauri && api !== settings.apiBase) { update({ apiBase: api }); location.reload(); } onClose(); void releaseFocus(); }}>Done</button>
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
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem('tq.hideMacTip') === '1'; } catch { return false; } });
  if (hidden) return null;
  const hide = () => { setHidden(true); try { localStorage.setItem('tq.hideMacTip', '1'); } catch { /* private mode */ } };
  return (
    <div class="ov__browserbar">
      <span class="grow">On a Mac, play the game in a window, not full screen (the green button): the overlay can’t show over full-screen apps.</span>
      <button class="ib" type="button" aria-label="Hide this tip" title="Hide" onClick={hide}><Icon name="close" small /></button>
    </div>
  );
}

function BrowserBar() {
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem('tq.hidePopBar') === '1'; } catch { return false; } });
  if (hidden) return null;
  const hide = () => { setHidden(true); try { localStorage.setItem('tq.hidePopBar', '1'); } catch { /* private mode */ } };
  return (
    <div class="ov__browserbar">
      {canPopOut ? (
        <>
          <span class="grow">Keep this on top of the game</span>
          <button class="b b--acc" type="button" onClick={() => void popOut()}>Pop out</button>
        </>
      ) : (
        <span class="grow">{/Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg/.test(navigator.userAgent) ? 'Safari can’t keep this on top of the game. Open the site in Chrome or Edge.' : 'This browser can’t keep this on top of the game. Open the site in Chrome or Edge.'}</span>
      )}
      <button class="ib" type="button" aria-label="Hide this tip" title="Hide" onClick={hide}><Icon name="close" small /></button>
    </div>
  );
}

/**
 * Keep on top of the game, or not. The desktop app just changes its window. In the browser the
 * always-on-top window can't become an ordinary one, so this opens the overlay in the other kind
 * of window (from this click) and closes the current one.
 */
function switchOnTop(on: boolean, update: (p: { onTop?: boolean }) => void) {
  update({ onTop: on });
  if (isTauri) { void setOnTop(on); return; }
  if (on && inPlainWin) {
    void openOverlayWindow().then((ok) => { if (ok) window.close(); });
  } else if (!on && inPip) {
    if (openPlainWindow()) window.parent.close();
  }
}

async function popOut() {
  const dpip = (window as unknown as { documentPictureInPicture: { requestWindow: (o: { width: number; height: number }) => Promise<Window> } }).documentPictureInPicture;
  const app = document.getElementById('app')!;
  const height = Math.min(720, Math.max(220, Math.ceil(app.getBoundingClientRect().height) + 4));
  const win = await dpip.requestWindow({ width: 380, height });
  // Same stylesheets (absolute URLs, so the fonts load) and a dark backdrop: a
  // picture-in-picture window can't be see-through like the desktop app.
  for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"], style')) {
    const copy = link.cloneNode(true) as HTMLLinkElement;
    if (link instanceof HTMLLinkElement) copy.href = link.href;
    win.document.head.appendChild(copy);
  }
  win.document.body.classList.add('pip');
  win.document.title = 'party.quest';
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

function useHotkeys(s: QueueState | null, dlg: Dlg, setDlg: (d: Dlg) => void) {
  useEffect(() => {
    if (!s || dlg) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest('input, textarea, select')) return;
      const called = calledEntries(s)[0];
      const k = e.key.toLowerCase();
      if (k === 'n') callNextAndCopy();
      else if (k === 's' && called) act({ a: 'seat', entryId: called.id });
      else if (k === 'x' && called) actUndoable([{ a: 'no_show', entryId: called.id }], `${called.ign} marked no-show and taken out of the line`);
      else if (k === 'p') { const f = freeSlots(s)[0]; if (f) setDlg({ k: 'ping', slotId: f.id }); }
      else if (k === 'a') setDlg({ k: 'add' });
      else return;
      e.preventDefault();
    };
    const host = hostWin.value;
    host.addEventListener('keydown', onKey);
    return () => host.removeEventListener('keydown', onKey);
  }, [s, dlg, hostWin.value]);
}

