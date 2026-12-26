// App state as signals. Components read only the signals they need, so a delta for one
// queue entry re-renders that entry's row and nothing else.

import {batch, computed, effect, signal} from '@preact/signals';
import {
  type Action,
  type ClientMessage,
  ERROR_TEXT,
  type ErrorCode,
  type ExpSummary,
  type ExpView,
  type InboxMessage,
  type InboxNote,
  type LobbyMessage,
  type MapPreset,
  type QueueSummary,
  QueueSync,
  type ServerMessage,
  type Shown,
} from '@tq/protocol';
import {
  type Account,
  ApiError,
  ERRORS,
  type MeInfo,
  api,
  getAccounts,
  getMaps,
  getMe,
  switchAccount,
} from './api';
import {
  callAlarm,
  chime,
  flashTitle,
  isTauri,
  setToken,
  systemNotify,
} from './platform';
import {Live} from './socket';

// ---------- account ----------

/** undefined while loading, null when signed out. */
export const me = signal<MeInfo | null | undefined>(undefined);
const maps = signal<MapPreset[]>([]);
/** Training queues are on hold (coming soon): only rooms can be opened, unless the server turns them on. */

/**
 * The website and its overlay window share one sign-in (the same cookie). When either one
 * switches character (or signs in or out), the other follows at once instead of showing the
 * old character.
 */
const accountChannel: BroadcastChannel | null =
  !isTauri && typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('tq-account')
    : null;
accountChannel?.addEventListener('message', event => {
  const id = (event.data as {userId?: string | null})?.userId ?? null;
  if (me.value !== undefined && (me.value?.userId ?? null) !== id)
    followAccount();
});
/**
 * Show the other character. Normally a reload, but not on the page that opened the always-on-top
 * overlay window: reloading it would close that window. There, start over in place instead.
 */
function followAccount() {
  const dpip = (
    window as unknown as {documentPictureInPicture?: {window: Window | null}}
  ).documentPictureInPicture;
  if (!dpip?.window) {
    location.reload();
    return;
  }
  closeQueue();
  stopLobby();
  inbox?.close();
  inbox = null;
  me.value = undefined;
  void loadMe();
}
const announceAccount = (userId: string | null) => {
  try {
    accountChannel?.postMessage({userId});
  } catch {
    /* closed */
  }
};

export async function loadMe() {
  try {
    const account = await getMe();
    me.value = account;
    announceAccount(account.userId);
    // Remember this browser has an account, so a group link offers sign-in rather than a new account.
    try {
      localStorage.setItem('tq.registered', '1');
    } catch {
      /* private mode */
    }
    if (!maps.value.length) maps.value = await getMaps().catch(() => []);
    startInbox();
    void loadAccounts();
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      me.value = null;
      announceAccount(null);
      return;
    }
    // Anything else (offline, waking from sleep, the server restarting for an update) doesn't
    // mean signed out: keep the sign-in, show "Reconnecting…" and try again shortly.
    if (me.value === null) me.value = undefined;
    reconnecting.value = true;
    window.clearTimeout(retryTimer);
    retryTimer = window.setTimeout(
      () => void loadMe(),
      Math.min(15_000, 1500 * 2 ** retries++),
    );
    return;
  }
  reconnecting.value = false;
  retries = 0;
}
// ---------- more than one character on this browser ----------

/** Characters that have signed in on this browser (the server remembers them in a cookie). */
export const accounts = signal<Account[]>([]);
/** Show the "Which character?" choice. */
export const choosing = signal(false);
const PICKED_KEY = 'tq.pickedAt';
const PICK_AGAIN_MS = 2 * 3_600_000; // a new visit after a couple of hours asks again
const recentlyPicked = () => {
  try {
    return (
      Date.now() - Number(localStorage.getItem(PICKED_KEY) ?? 0) < PICK_AGAIN_MS
    );
  } catch {
    return false;
  }
};
export function markPicked() {
  try {
    localStorage.setItem(PICKED_KEY, String(Date.now()));
  } catch {
    /* private mode */
  }
  choosing.value = false;
}

async function loadAccounts() {
  if (isTauri) return; // the desktop app keeps one sign-in
  try {
    const r = await getAccounts();
    accounts.value = r.accounts;
    if (r.accounts.length > 1 && !recentlyPicked()) choosing.value = true;
  } catch {
    /* not important */
  }
}
/** Play as this character: switch the sign-in if it's another one. */
export async function chooseAccount(userId: string) {
  if (userId === me.value?.userId) {
    markPicked();
    return;
  }
  try {
    await switchAccount(userId);
    markPicked();
    location.reload(); // start fresh as the other character
  } catch {
    toast('Couldn’t switch. Sign in with that character’s key.');
  }
}
/** Sign in with another key; this character stays remembered on this browser. */
export function addAnotherAccount() {
  markPicked();
  closeQueue();
  me.value = null;
}
/** Open the "Which character?" choice again. */
export function switchCharacter() {
  choosing.value = true;
}

/** True while the first "who am I" check keeps failing for reasons other than being signed out. */
export const reconnecting = signal(false);
let retryTimer = 0;
let retries = 0;
window.addEventListener('online', () => {
  if (reconnecting.value) {
    retries = 0;
    void loadMe();
  }
});

export async function signOut() {
  await api('/auth/logout', {method: 'POST'}).catch(() => undefined);
  await setToken(null);
  closeQueue();
  stopLobby();
  inbox?.close();
  inbox = null;
  me.value = null;
}

// ---------- snackbar ----------

export const snack = signal<{
  id: number;
  text: string;
  action?: {label: string; run: () => void};
} | null>(null);
let snackTimer: number | null = null;
export function toast(
  text: string,
  action?: {label: string; run: () => void},
  ms = 4000,
) {
  snack.value = {id: Date.now(), text, action};
  if (snackTimer !== null) window.clearTimeout(snackTimer);
  snackTimer = window.setTimeout(() => (snack.value = null), ms);
}
export const errorText = (e: unknown) =>
  e instanceof ApiError
    ? (ERRORS[e.code] ?? `Something went wrong (${e.code}).`)
    : 'Can’t reach the server.';

// ---------- lobby ----------

export const lobby = signal<Map<string, QueueSummary>>(new Map());
/** People in a room who are here (away people don't take a seat). */
const roomHere = (x: QueueSummary) => Math.max(0, x.party - (x.away ?? 0));
/** "4/6 here · 1 away" for a room's lobby row. */
export const roomCount = (x: QueueSummary) =>
  `${roomHere(x)}${x.room?.size ? `/${x.room.size}` : ''} here${x.away ? ` · ${x.away} away` : ''}`;
export const roomFull = (x: QueueSummary) =>
  !!x.room?.size && roomHere(x) >= x.room.size;

/** The room you were moved out of for being away: a note saying why, and Rejoin, for 12 hours. */
export interface LeftRoom {
  id: string;
  name: string;
  away: number;
  at: number;
}
const LEFT_KEY = 'tq.leftRoom';
export const leftRoom = signal<LeftRoom | null>(
  (() => {
    try {
      const v = JSON.parse(
        localStorage.getItem(LEFT_KEY) ?? 'null',
      ) as LeftRoom | null;
      return v && Date.now() - v.at < 12 * 3_600_000 ? v : null;
    } catch {
      return null;
    }
  })(),
);
export function setLeftRoom(v: LeftRoom | null) {
  leftRoom.value = v;
  try {
    if (v) localStorage.setItem(LEFT_KEY, JSON.stringify(v));
    else localStorage.removeItem(LEFT_KEY);
  } catch {
    /* private mode */
  }
}
// Once you're in a queue or room again, the note has done its job.
queueMicrotask(() =>
  effect(() => {
    if (me.value?.currentQueueId && leftRoom.peek()) setLeftRoom(null);
  }),
);
let lobbySock: Live<LobbyMessage> | null = null;
let lobbyUsers = 0;

/** Start the lobby feed; returns a function to stop using it. */
export function useLobbyFeed(): () => void {
  lobbyUsers += 1;
  if (!lobbySock) {
    lobbySock = new Live<LobbyMessage>('/ws/lobby', m => {
      if (m.t === 'lobby') lobby.value = new Map(m.queues.map(q => [q.id, q]));
      else if (m.t === 'put')
        lobby.value = new Map(lobby.value).set(m.q.id, m.q);
      else if (m.t === 'del') {
        const n = new Map(lobby.value);
        n.delete(m.id);
        lobby.value = n;
      }
    });
  }
  return () => {
    lobbyUsers -= 1;
    if (lobbyUsers <= 0) stopLobby();
  };
}
function stopLobby() {
  lobbyUsers = 0;
  lobbySock?.close();
  lobbySock = null;
}

export async function createQueue(
  mapId: string | null,
  channel: number | null,
  note: string,
  leaderTakesSpot = true,
  leaderInParty = true,
  autoCall = true,
  namedSpots = false,
  room?: {name: string; size: number | null},
): Promise<string | null> {
  try {
    const created = await api<{id: string}>('/api/queues', {
      method: 'POST',
      json: room
        ? {mapId, channel, note, room}
        : {
            mapId,
            channel,
            note,
            leaderTakesSpot,
            leaderInParty,
            autoCall,
            namedSpots,
          },
    });
    me.value = {...me.value!, currentQueueId: created.id};
    return created.id;
  } catch (error) {
    // Blocked by another queue: say which, with a way straight to it (to close or leave it).
    const joinedQueueId =
      error instanceof ApiError &&
      (error.code === 'already_leading' || error.code === 'in_another_queue')
        ? String(error.extra.queueId ?? '')
        : '';
    if (joinedQueueId) {
      const summary = lobby.value.get(joinedQueueId);
      const name = summary
        ? summary.room
          ? `the room “${summary.room.name}”`
          : `${summary.mapName} · Ch ${summary.channel}`
        : 'another queue';
      toast(
        error instanceof ApiError && error.code === 'already_leading'
          ? `You still lead ${name}. Close it first to open a new one.`
          : `You’re still in ${name}. Leave it first to open a new one.`,
        {
          label: 'Open it',
          run: () => {
            me.value = {...me.value!, currentQueueId: joinedQueueId};
            if (!inOverlay)
              void import('../web/router').then(r =>
                r.go(`/q/${joinedQueueId}`),
              );
          },
        },
        10_000,
      );
    } else toast(errorText(error));
    return null;
  }
}

// ---------- the queue on screen ----------

export const queueId = signal<string | null>(null);
/** The queue as shown: the server's state plus our own actions not yet confirmed. */
export const shown = signal<Shown | null>(null);
export const queueConn = signal<Live<ServerMessage> | null>(null);
export const queueGone = signal(false);
/** Checked EXP per party entry, straight from the server. */
export const expRows = signal<Record<string, ExpView>>({});
/** Your session summary, when you leave the party while sharing EXP. */
/** The session that just ended. reset: ended by Reset (a one-line recap on your card), not by leaving. */
export const expDone = signal<(ExpSummary & {reset?: true}) | null>(null);

/** Your last saved session, shown on the overlay until dismissed or a new session starts. */
export interface LastSession {
  id: string;
  endedAt: number;
  act: number;
  g: number;
  gainedPct: number;
  avg: number | null;
  fromLv: number;
  toLv: number;
  map?: string | null;
  place?: string;
}
export const lastSession = signal<LastSession | null>(null);
const DISMISSED = 'tq.lastSessionSeen';
export const lastSessionDismissed = signal<string>(
  (() => {
    try {
      return localStorage.getItem(DISMISSED) ?? '';
    } catch {
      return '';
    }
  })(),
);
export function dismissLastSession() {
  const id = lastSession.value?.id ?? '';
  lastSessionDismissed.value = id;
  try {
    localStorage.setItem(DISMISSED, id);
  } catch {
    /* private mode */
  }
}
const GONE = 'tq.lastSessionGone';
/** The one-line "Last session" was closed (×): it stays closed for that session. */
export const lastSessionGone = signal<string>(
  (() => {
    try {
      return localStorage.getItem(GONE) ?? '';
    } catch {
      return '';
    }
  })(),
);
export function closeLastSession() {
  const id = lastSession.value?.id ?? '';
  lastSessionGone.value = id;
  try {
    localStorage.setItem(GONE, id);
  } catch {
    /* private mode */
  }
}
/** On opening the overlay: a session that ended while it was closed (within 12 hours) is waiting for you. */
export async function loadLastSession() {
  try {
    const r = await api<{sessions: Array<LastSession & {id: string | null}>}>(
      '/api/exp/sessions',
    );
    const s = r.sessions[0];
    if (s?.id && Date.now() - s.endedAt < 12 * 3_600_000 && !lastSession.value)
      lastSession.value = s as LastSession;
  } catch {
    /* signed out or offline */
  }
}

/**
 * Finish was just tapped: when the session comes back saved, the overlay first fits its window to
 * the result, then opens the report in a new tab. In that order because both need the tap (the
 * always-on-top window can only resize, and a tab only opens, for a few seconds after it), and
 * opening a tab uses the tap up.
 */
let finishAt = 0;
export function awaitReport() {
  const finishedAt = (finishAt = Date.now());
  // No summary (a session under a minute isn't saved).
  setTimeout(() => {
    if (finishAt === finishedAt) {
      finishAt = 0;
      toast('Sessions under a minute aren’t saved.');
    }
  }, 10_000);
}
/** A finished session: straight to its report if Finish was just tapped, otherwise the summary card. */
function gotSummary(sum: ExpSummary, reset?: true) {
  expDone.value = reset ? {...sum, reset: true} : null;
  rememberSession(sum);
  if (reset || !finishAt) return;
  const fresh = Date.now() - finishAt < 4500;
  finishAt = 0;
  if (!sum.id) {
    toast('Sessions under a minute aren’t saved.');
    return;
  }
  if (!fresh) return; // too late to open a tab: the result card has Open report
  setTimeout(() => {
    window.dispatchEvent(new Event('tq-fit'));
    const w = window.open(`${location.origin}/s/${sum.id}`, '_blank');
    if (w) w.opener = null;
  }, 120);
}
function rememberSession(sum: ExpSummary) {
  if (!sum.id) return;
  lastSession.value = {
    id: sum.id,
    endedAt: Date.now(),
    act: sum.act ?? sum.ms,
    g: sum.g ?? 0,
    gainedPct: sum.gainedPct,
    avg: sum.avg,
    fromLv: sum.fromLv,
    toLv: sum.toLv,
  };
}
/** From the server: why your EXP readings aren't shown yet. */
export const expNote = signal('');
let sync: QueueSync | null = null;
/** This page is the overlay (browser overlay window or desktop app). */
const inOverlay = isTauri || /\/overlay(\.html)?$/.test(location.pathname);
let watchingParty = false;
/** For the leader: who has the overlay open on this queue right now. */
export const overlayUsers = computed(() => {
  const v = shown.value;
  return new Set(
    v?.role === 'leader'
      ? (v.presence?.overlay ?? []).filter(
          u => u !== me.value?.userId,
        ) /* everyone but you (co-leaders see the leader) */
      : [],
  );
});
/** For the leader: who has the site open somewhere (they still get alerts), not counting the overlay. */
export const appUsers = computed(() => {
  const v = shown.value;
  return new Set(
    v?.role === 'leader'
      ? (v.presence?.app ?? []).filter(
          u => u !== me.value?.userId,
        ) /* everyone but you (co-leaders see the leader) */
      : [],
  );
});
/** Players the Discord bot can reach by DM (not in the app right now). */
export const discordUsers = computed(() => {
  const v = shown.value;
  return new Set(v && v.role === 'leader' ? (v.presence?.discord ?? []) : []);
});

export function openQueue(id: string) {
  if (queueId.value === id && queueConn.value) return;
  closeQueue();
  const account = me.value;
  if (!account) return;
  const queueSync = new QueueSync({
    userId: account.userId,
    profile: account.profile,
  });
  sync = queueSync;
  batch(() => {
    queueId.value = id;
    shown.value = null;
    queueGone.value = false;
  });
  const live: Live<ServerMessage> = new Live<ServerMessage>(
    `/ws/queue/${id}${inOverlay ? '?client=overlay' : ''}`,
    message => {
      if (sync !== queueSync) return;
      if (message.t === 'gone') {
        queueGone.value = true;
        return;
      }
      if (message.t === 'exp') {
        const next = message.full ? {} : {...expRows.value};
        for (const [id, v] of Object.entries(message.rows)) {
          if (v) next[id] = v;
          else delete next[id];
        }
        expRows.value = next;
        return;
      }
      if (message.t === 'exp_done') {
        gotSummary(message.sum, message.reset);
        return;
      }
      if (message.t === 'exp_note') {
        expNote.value = message.why;
        return;
      }
      const result = queueSync.receive(message);
      if (result.resync) {
        live.send({t: 'sync'});
        return;
      }
      if (result.rejected === 'outdated')
        toast(
          ERROR_TEXT.outdated,
          {label: 'Reload', run: () => location.reload()},
          15_000,
        );
      else if (result.rejected)
        toast(ERROR_TEXT[result.rejected as ErrorCode] ?? 'That didn’t work.');
      if (result.changed) shown.value = queueSync.shown();
      if (message.t === 'snap') afterSnap();
    },
    () => {
      // Fresh socket: the server never saw unsent actions; it sends a snapshot.
      queueSync.clearPending();
      if (watchingParty) live.send({t: 'watch_party', on: true});
    },
  );
  queueConn.value = live;
}

function afterSnap() {
  const current = shown.value;
  if (!current || !me.value) return;
  const inQueue = current.role === 'leader' || !!current.state.me;
  const currentQueueId = me.value.currentQueueId;
  if (inQueue && currentQueueId !== current.state.id)
    me.value = {...me.value, currentQueueId: current.state.id};
  if (!inQueue && currentQueueId === current.state.id)
    me.value = {...me.value, currentQueueId: null};
  if (current.state.status === 'closed' && currentQueueId === current.state.id)
    me.value = {...me.value, currentQueueId: null};
}

export function closeQueue() {
  flushDeferred();
  queueConn.value?.close();
  batch(() => {
    queueConn.value = null;
    queueId.value = null;
    shown.value = null;
    expRows.value = {};
  });
  sync = null;
  watchingParty = false;
}

/** Send an action; it shows at once and rolls back if the queue rejects it. */
/** Actions shown already but held back for a few seconds so they can be undone. */
let deferred: {items: Array<{seq: number; act: Action}>; timer: number} | null =
  null;
function flushDeferred() {
  const d = deferred;
  if (!d) return;
  deferred = null;
  window.clearTimeout(d.timer);
  const live = queueConn.value;
  for (const item of d.items)
    if (!live?.send({t: 'act', seq: item.seq, act: item.act}))
      sync?.cancel(item.seq);
  if (sync) shown.value = sync.shown();
}
window.addEventListener('pagehide', flushDeferred);

export function act(action: Action) {
  flushDeferred(); // keep the order the leader did things in
  const live = queueConn.value;
  if (!sync || !live) return;
  const sequence = sync.act(action);
  if (!live.send({t: 'act', seq: sequence, act: action})) {
    sync.clearPending();
    toast('Not connected. Try again in a moment.');
  }
  shown.value = sync.shown();
  // Joining or leaving changes "my queue" for the overlay and the lobby.
  const m = me.value;
  if (m && queueId.value) {
    if (action.a === 'join' || action.a === 'accept_fill')
      me.value = {...m, currentQueueId: queueId.value};
    if (action.a === 'leave') me.value = {...m, currentQueueId: null};
  }
}

export const serverNow = () => (sync ? sync.serverNow() : Date.now());

// ---------- inbox: calls and fill pings from any queue ----------

export interface Alert {
  id: string;
  at: number;
  note: InboxNote;
}
export const alerts = signal<Alert[]>([]);
let inbox: Live<InboxMessage> | null = null;
const seen = new Set<string>();
/** Your own EXP while you're not in a room (your inbox keeps the session). */
export const soloExp = signal<ExpView | null>(null);
/** Readings and buttons for the session your inbox keeps. */
export const inboxSend = (m: ClientMessage) => inbox?.send(m);
/** A row by entry id; 'solo' is your own session outside a room. */
export const rowOf = (
  entryId: string | null | undefined,
): ExpView | undefined =>
  entryId === 'solo'
    ? (soloExp.value ?? undefined)
    : entryId
      ? expRows.value[entryId]
      : undefined;

function startInbox() {
  if (inbox) return;
  inbox = new Live<InboxMessage>('/ws/inbox', message => {
    if (message.t === 'exp') {
      soloExp.value = message.rows.solo ?? null;
      return;
    }
    if (message.t === 'exp_done') {
      gotSummary(message.sum, message.reset);
      return;
    }
    if (message.t === 'exp_note') {
      expNote.value = message.why;
      return;
    }
    if (message.t !== 'note' || seen.has(message.id)) return;
    seen.add(message.id);
    // "You left after being away" is replayed for hours (people come back late); act on it once.
    if (message.note.k === 'removed' && message.note.away) {
      try {
        if (localStorage.getItem('tq.leftSeen') === message.id) return;
        localStorage.setItem('tq.leftSeen', message.id);
      } catch {
        /* private mode */
      }
    }
    onNote({id: message.id, at: message.at, note: message.note});
  });
}

function onNote(alert: Alert) {
  const note = alert.note;
  if (note.k === 'ping_over') {
    alerts.value = alerts.value.filter(
      x => !(x.note.k === 'fill_ping' && x.note.pingId === note.pingId),
    );
    return;
  }
  // A newer alert from the same queue replaces the older one.
  alerts.value = [
    ...alerts.value.filter(
      x => x.note.queueId !== note.queueId || x.note.k !== note.k,
    ),
    alert,
  ];
  const where = `Ch ${'channel' in note ? note.channel : ''}, ${'mapName' in note ? note.mapName : ''}`;
  switch (note.k) {
    case 'called':
      callAlarm();
      flashTitle('You’re up!');
      void systemNotify(
        `You’re up in ${where}`,
        `${note.slotTag} · ${Math.round(note.graceSec / 60)} min to arrive`,
      );
      break;
    case 'fill_ping':
      chime();
      flashTitle('Fill needed');
      void systemNotify(
        `Fill needed in ${where}`,
        `${note.slotTag} · Accept in the ${isTauri ? 'overlay' : 'app'}`,
      );
      break;
    case 'nudge':
      chime();
      flashTitle('Leader pinged you');
      void systemNotify(
        `${note.leaderIgn} is pinging you`,
        note.called
          ? `You're called to ${note.called} · ${where}`
          : note.pos
            ? `#${note.pos} in line · ${where}`
            : where,
      );
      break;
    case 'channel':
      chime();
      void systemNotify(
        'Queue moved',
        `Now on Ch ${note.channel}, ${note.mapName}`,
      );
      break;
    case 'closed':
      if (note.room) {
        if (inOverlay) toast(`The room “${note.room}” was closed by the host`);
      } else
        void systemNotify(
          'Queue closed',
          `${note.mapName} on Ch ${note.channel} was closed by the leader`,
        );
      if (me.value?.currentQueueId === note.queueId)
        me.value = {...me.value, currentQueueId: null};
      break;
    case 'removed':
      if (note.room && note.away)
        setLeftRoom({
          id: note.queueId,
          name: note.room,
          away: note.away,
          at: Date.now(),
        });
      else if (note.room) {
        if (inOverlay) toast(`You were removed from the room “${note.room}”`);
      } else if (note.noShow)
        toast(
          `You missed your turn in Ch ${note.channel}, so you were taken out of the line. Rejoin any time.`,
        );
      if (me.value?.currentQueueId === note.queueId)
        me.value = {...me.value, currentQueueId: null};
      break;
    case 'added':
      chime();
      void systemNotify(
        note.colead
          ? `${note.leaderIgn} made you a co-leader`
          : `${note.leaderIgn} added you to a queue`,
        note.colead
          ? `${where} · you can run the queue`
          : `${where} · you'll be alerted when called`,
      );
      if (me.value && !me.value.currentQueueId)
        me.value = {...me.value, currentQueueId: note.queueId};
      break;
  }
}

export function dismissAlert(id: string) {
  alerts.value = alerts.value.filter(x => x.id !== id);
}

/** Accept a fill ping: open that queue's socket if needed, then send accept_fill. */
export function acceptFill(alert: Alert) {
  const note = alert.note;
  if (note.k !== 'fill_ping') return;
  dismissAlert(alert.id);
  if (queueId.value !== note.queueId) openQueue(note.queueId);
  const trySend = (left: number) => {
    if (sync && queueConn.value?.state.value === 'open' && shown.value)
      act({a: 'accept_fill', pingId: note.pingId});
    else if (left > 0) window.setTimeout(() => trySend(left - 1), 100);
    else toast('Couldn’t reach that queue in time.');
  };
  trySend(30);
}

/** What clicking a name copies: a whisper ("/w Name ") or a party invite ("/invite Name"). Saved per device. */
export type CopyMode = 'w' | 'invite';
export const copyMode = signal<CopyMode>(
  (() => {
    try {
      return localStorage.getItem('tq.copyMode') === 'invite' ? 'invite' : 'w';
    } catch {
      return 'w';
    }
  })(),
);
export function setCopyMode(m: CopyMode) {
  copyMode.value = m;
  try {
    localStorage.setItem('tq.copyMode', m);
  } catch {
    /* private mode */
  }
}
export const copyCmd = (ign: string, mode: CopyMode = copyMode.value) =>
  mode === 'invite' ? `/invite ${ign}` : `/w ${ign}`;

/** Copy a game chat command for a player: "/w Name " to whisper or "/invite Name" to invite to the party.
 *  Defaults to the saved choice; the toast offers the other one. Works in the overlay window too. */
export function copyName(ign: string, mode: CopyMode = copyMode.value) {
  const command = copyCmd(ign, mode);
  const text = mode === 'w' ? `${command} ` : command; // whisper: leave a space to type the message
  const other: CopyMode = mode === 'w' ? 'invite' : 'w';
  const done = () =>
    toast(
      `Copied “${command}”: paste it in chat`,
      {
        label: other === 'invite' ? 'Copy /invite' : 'Copy /w',
        run: () => copyName(ign, other),
      },
      6000,
    );
  const fallback = () => {
    try {
      const t = document.createElement('textarea');
      t.value = text;
      t.style.position = 'fixed';
      t.style.opacity = '0';
      document.body.append(t);
      t.select();
      document.execCommand('copy');
      t.remove();
      done();
    } catch {
      toast(`Couldn’t copy. Type: ${command}`);
    }
  };
  if (navigator.clipboard?.writeText)
    navigator.clipboard.writeText(text).then(done, fallback);
  else fallback();
}

/** Who's in the party (by entry id), with names: queue spots, leaders and people inside a room. */
export function partyNames(): Map<string, {ign: string; host: boolean}> {
  const current = shown.value;
  const out = new Map<string, {ign: string; host: boolean}>();
  if (!current) return out;
  if (current.role === 'leader') {
    for (const e of Object.values(current.state.entries))
      out.set(e.id, {
        ign: e.ign,
        host: !!e.userId && e.userId === current.state.leaderId,
      });
  } else {
    const b = current.state.board;
    for (const p of b?.inside ?? [])
      out.set(p.eid, {ign: p.ign, host: !!p.host});
    for (const slot of b?.slots ?? [])
      if (slot.who)
        out.set(slot.who.eid, {ign: slot.who.ign, host: !!slot.who.leader});
    for (const l of b?.leaders ?? [])
      if (l.eid) out.set(l.eid, {ign: l.ign, host: l.role === 'leader'});
  }
  return out;
}
