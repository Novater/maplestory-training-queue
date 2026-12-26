// App state as signals. Components read only the signals they need, so a delta for one
// queue entry re-renders that entry's row and nothing else.

import {batch, computed, effect, signal} from '@preact/signals';
import {
  type Action,
  type ClientMsg,
  ERROR_TEXT,
  nextToCall,
  type ErrorCode,
  type ExpSummary,
  type ExpView,
  type InboxMsg,
  type InboxNote,
  type LobbyMsg,
  type MapPreset,
  type QueueSummary,
  QueueSync,
  type ServerMsg,
  type Shown,
} from '@tq/protocol';
import {
  type Acct,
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
export const maps = signal<MapPreset[]>([]);
/** Training queues are on hold (coming soon): only rooms can be opened, unless the server turns them on. */

/**
 * The website and its overlay window share one sign-in (the same cookie). When either one
 * switches character (or signs in or out), the other follows at once instead of showing the
 * old character.
 */
const acctChannel: BroadcastChannel | null =
  !isTauri && typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('tq-account')
    : null;
acctChannel?.addEventListener('message', ev => {
  const id = (ev.data as {userId?: string | null})?.userId ?? null;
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
    acctChannel?.postMessage({userId});
  } catch {
    /* closed */
  }
};

export async function loadMe() {
  try {
    const m = await getMe();
    me.value = m;
    announceAccount(m.userId);
    // Remember this browser has an account, so a group link offers sign-in rather than a new account.
    try {
      localStorage.setItem('tq.registered', '1');
    } catch {
      /* private mode */
    }
    if (!maps.value.length) maps.value = await getMaps().catch(() => []);
    startInbox();
    void loadAccounts();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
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
export const accounts = signal<Acct[]>([]);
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
export const errText = (e: unknown) =>
  e instanceof ApiError
    ? (ERRORS[e.code] ?? `Something went wrong (${e.code}).`)
    : 'Can’t reach the server.';

// ---------- lobby ----------

export const lobby = signal<Map<string, QueueSummary>>(new Map());
/** People in a room who are here (away people don't take a seat). */
export const roomHere = (x: QueueSummary) =>
  Math.max(0, x.party - (x.away ?? 0));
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
let lobbySock: Live<LobbyMsg> | null = null;
let lobbyUsers = 0;

/** Start the lobby feed; returns a function to stop using it. */
export function useLobbyFeed(): () => void {
  lobbyUsers += 1;
  if (!lobbySock) {
    lobbySock = new Live<LobbyMsg>('/ws/lobby', m => {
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

export async function setSubscribed(queueId: string, on: boolean) {
  const m = me.value;
  if (!m) return;
  const before = m.subscriptions;
  me.value = {
    ...m,
    subscriptions: on
      ? [...before, queueId]
      : before.filter(x => x !== queueId),
  };
  try {
    await api(`/api/queues/${queueId}/subscribe`, {
      method: on ? 'PUT' : 'DELETE',
    });
    if (on)
      toast('Subscribed. You’ll get a ping when the leader needs a fill.');
  } catch (e) {
    me.value = {...me.value!, subscriptions: before};
    toast(errText(e));
  }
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
    const r = await api<{id: string}>('/api/queues', {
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
    me.value = {...me.value!, currentQueueId: r.id};
    return r.id;
  } catch (e) {
    // Blocked by another queue: say which, with a way straight to it (to close or leave it).
    const qid =
      e instanceof ApiError &&
      (e.code === 'already_leading' || e.code === 'in_another_queue')
        ? String(e.extra.queueId ?? '')
        : '';
    if (qid) {
      const q = lobby.value.get(qid);
      const name = q
        ? q.room
          ? `the room “${q.room.name}”`
          : `${q.mapName} · Ch ${q.channel}`
        : 'another queue';
      toast(
        e instanceof ApiError && e.code === 'already_leading'
          ? `You still lead ${name}. Close it first to open a new one.`
          : `You’re still in ${name}. Leave it first to open a new one.`,
        {
          label: 'Open it',
          run: () => {
            me.value = {...me.value!, currentQueueId: qid};
            if (!inOverlay)
              void import('../web/router').then(r => r.go(`/q/${qid}`));
          },
        },
        10_000,
      );
    } else toast(errText(e));
    return null;
  }
}

// ---------- the queue on screen ----------

export const queueId = signal<string | null>(null);
/** The queue as shown: the server's state plus our own actions not yet confirmed. */
export const shown = signal<Shown | null>(null);
export const queueConn = signal<Live<ServerMsg> | null>(null);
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
  const at = (finishAt = Date.now());
  // No summary (a session under a minute isn't saved).
  setTimeout(() => {
    if (finishAt === at) {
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

export const isLeader = computed(() => shown.value?.role === 'leader');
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
/** For the leader: players in the queue with nothing open, who won't see alerts. */
export const offlineCount = computed(() => {
  const v = shown.value;
  if (v?.role !== 'leader') return 0;
  return Object.values(v.state.entries).filter(
    e =>
      e.userId &&
      e.userId !== v.state.leaderId &&
      !overlayUsers.value.has(e.userId) &&
      !appUsers.value.has(e.userId) &&
      !discordUsers.value.has(e.userId),
  ).length;
});

export function openQueue(id: string) {
  if (queueId.value === id && queueConn.value) return;
  closeQueue();
  const m = me.value;
  if (!m) return;
  const s = new QueueSync({userId: m.userId, profile: m.profile});
  sync = s;
  batch(() => {
    queueId.value = id;
    shown.value = null;
    queueGone.value = false;
  });
  const live: Live<ServerMsg> = new Live<ServerMsg>(
    `/ws/queue/${id}${inOverlay ? '?client=overlay' : ''}`,
    msg => {
      if (sync !== s) return;
      if (msg.t === 'gone') {
        queueGone.value = true;
        return;
      }
      if (msg.t === 'exp') {
        const next = msg.full ? {} : {...expRows.value};
        for (const [id, v] of Object.entries(msg.rows)) {
          if (v) next[id] = v;
          else delete next[id];
        }
        expRows.value = next;
        return;
      }
      if (msg.t === 'exp_done') {
        gotSummary(msg.sum, msg.reset);
        return;
      }
      if (msg.t === 'exp_note') {
        expNote.value = msg.why;
        return;
      }
      const r = s.receive(msg);
      if (r.resync) {
        live.send({t: 'sync'});
        return;
      }
      if (r.rejected === 'outdated')
        toast(
          ERROR_TEXT.outdated,
          {label: 'Reload', run: () => location.reload()},
          15_000,
        );
      else if (r.rejected)
        toast(ERROR_TEXT[r.rejected as ErrorCode] ?? 'That didn’t work.');
      if (r.changed) shown.value = s.shown();
      if (msg.t === 'snap') afterSnap();
    },
    () => {
      // Fresh socket: the server never saw unsent actions; it sends a snapshot.
      s.clearPending();
      if (watchingParty) live.send({t: 'watch_party', on: true});
    },
  );
  queueConn.value = live;
}

function afterSnap() {
  const v = shown.value;
  if (!v || !me.value) return;
  const inQueue = v.role === 'leader' || !!v.state.me;
  const cur = me.value.currentQueueId;
  if (inQueue && cur !== v.state.id)
    me.value = {...me.value, currentQueueId: v.state.id};
  if (!inQueue && cur === v.state.id)
    me.value = {...me.value, currentQueueId: null};
  if (v.state.status === 'closed' && cur === v.state.id)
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
  for (const it of d.items)
    if (!live?.send({t: 'act', seq: it.seq, act: it.act})) sync?.cancel(it.seq);
  if (sync) shown.value = sync.shown();
}
window.addEventListener('pagehide', flushDeferred);

/** Take actions now, with a few seconds to undo them before they're sent. */
export function actUndoable(acts: Action[], label: string) {
  flushDeferred();
  if (!sync || !queueConn.value) return;
  const s = sync;
  const items = acts.map(a => ({seq: s.act(a), act: a}));
  shown.value = s.shown();
  const d = {
    items,
    timer: window.setTimeout(() => {
      if (deferred === d) flushDeferred();
    }, 5000),
  };
  deferred = d;
  toast(
    label,
    {
      label: 'Undo',
      run: () => {
        if (deferred !== d) return;
        window.clearTimeout(d.timer);
        deferred = null;
        for (const it of items) s.cancel(it.seq);
        shown.value = s.shown();
        toast('Undone');
      },
    },
    5000,
  );
}

export function act(a: Action) {
  flushDeferred(); // keep the order the leader did things in
  const live = queueConn.value;
  if (!sync || !live) return;
  const seq = sync.act(a);
  if (!live.send({t: 'act', seq, act: a})) {
    sync.clearPending();
    toast('Not connected. Try again in a moment.');
  }
  shown.value = sync.shown();
  // Joining or leaving changes "my queue" for the overlay and the lobby.
  const m = me.value;
  if (m && queueId.value) {
    if (a.a === 'join' || a.a === 'accept_fill')
      me.value = {...m, currentQueueId: queueId.value};
    if (a.a === 'leave') me.value = {...m, currentQueueId: null};
  }
}

export function setWatchParty(on: boolean) {
  watchingParty = on;
  queueConn.value?.send({t: 'watch_party', on});
}

export const serverNow = () => (sync ? sync.serverNow() : Date.now());

// ---------- inbox: calls and fill pings from any queue ----------

export interface Alert {
  id: string;
  at: number;
  note: InboxNote;
}
export const alerts = signal<Alert[]>([]);
let inbox: Live<InboxMsg> | null = null;
const seen = new Set<string>();
/** Your own EXP while you're not in a room (your inbox keeps the session). */
export const soloExp = signal<ExpView | null>(null);
/** Readings and buttons for the session your inbox keeps. */
export const inboxSend = (m: ClientMsg) => inbox?.send(m);
/** A row by entry id; 'solo' is your own session outside a room. */
export const rowOf = (eid: string | null | undefined): ExpView | undefined =>
  eid === 'solo'
    ? (soloExp.value ?? undefined)
    : eid
      ? expRows.value[eid]
      : undefined;

function startInbox() {
  if (inbox) return;
  inbox = new Live<InboxMsg>('/ws/inbox', m => {
    if (m.t === 'exp') {
      soloExp.value = m.rows.solo ?? null;
      return;
    }
    if (m.t === 'exp_done') {
      gotSummary(m.sum, m.reset);
      return;
    }
    if (m.t === 'exp_note') {
      expNote.value = m.why;
      return;
    }
    if (m.t !== 'note' || seen.has(m.id)) return;
    seen.add(m.id);
    // "You left after being away" is replayed for hours (people come back late); act on it once.
    if (m.note.k === 'removed' && m.note.away) {
      try {
        if (localStorage.getItem('tq.leftSeen') === m.id) return;
        localStorage.setItem('tq.leftSeen', m.id);
      } catch {
        /* private mode */
      }
    }
    onNote({id: m.id, at: m.at, note: m.note});
  });
}

function onNote(a: Alert) {
  const n = a.note;
  if (n.k === 'ping_over') {
    alerts.value = alerts.value.filter(
      x => !(x.note.k === 'fill_ping' && x.note.pingId === n.pingId),
    );
    return;
  }
  // A newer alert from the same queue replaces the older one.
  alerts.value = [
    ...alerts.value.filter(
      x => x.note.queueId !== n.queueId || x.note.k !== n.k,
    ),
    a,
  ];
  const where = `Ch ${'channel' in n ? n.channel : ''}, ${'mapName' in n ? n.mapName : ''}`;
  switch (n.k) {
    case 'called':
      callAlarm();
      flashTitle('You’re up!');
      void systemNotify(
        `You’re up in ${where}`,
        `${n.slotTag} · ${Math.round(n.graceSec / 60)} min to arrive`,
      );
      break;
    case 'fill_ping':
      chime();
      flashTitle('Fill needed');
      void systemNotify(
        `Fill needed in ${where}`,
        `${n.slotTag} · Accept in the ${isTauri ? 'overlay' : 'app'}`,
      );
      break;
    case 'nudge':
      chime();
      flashTitle('Leader pinged you');
      void systemNotify(
        `${n.leaderIgn} is pinging you`,
        n.called
          ? `You're called to ${n.called} · ${where}`
          : n.pos
            ? `#${n.pos} in line · ${where}`
            : where,
      );
      break;
    case 'channel':
      chime();
      void systemNotify('Queue moved', `Now on Ch ${n.channel}, ${n.mapName}`);
      break;
    case 'closed':
      if (n.room) {
        if (inOverlay) toast(`The room “${n.room}” was closed by the host`);
      } else
        void systemNotify(
          'Queue closed',
          `${n.mapName} on Ch ${n.channel} was closed by the leader`,
        );
      if (me.value?.currentQueueId === n.queueId)
        me.value = {...me.value, currentQueueId: null};
      break;
    case 'removed':
      if (n.room && n.away)
        setLeftRoom({
          id: n.queueId,
          name: n.room,
          away: n.away,
          at: Date.now(),
        });
      else if (n.room) {
        if (inOverlay) toast(`You were removed from the room “${n.room}”`);
      } else if (n.noShow)
        toast(
          `You missed your turn in Ch ${n.channel}, so you were taken out of the line. Rejoin any time.`,
        );
      if (me.value?.currentQueueId === n.queueId)
        me.value = {...me.value, currentQueueId: null};
      break;
    case 'added':
      chime();
      void systemNotify(
        n.colead
          ? `${n.leaderIgn} made you a co-leader`
          : `${n.leaderIgn} added you to a queue`,
        n.colead
          ? `${where} · you can run the queue`
          : `${where} · you'll be alerted when called`,
      );
      if (me.value && !me.value.currentQueueId)
        me.value = {...me.value, currentQueueId: n.queueId};
      break;
  }
}

export function dismissAlert(id: string) {
  alerts.value = alerts.value.filter(x => x.id !== id);
}

/** Accept a fill ping: open that queue's socket if needed, then send accept_fill. */
export function acceptFill(alert: Alert) {
  const n = alert.note;
  if (n.k !== 'fill_ping') return;
  dismissAlert(alert.id);
  if (queueId.value !== n.queueId) openQueue(n.queueId);
  const trySend = (left: number) => {
    if (sync && queueConn.value?.state.value === 'open' && shown.value)
      act({a: 'accept_fill', pingId: n.pingId});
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
  const cmd = copyCmd(ign, mode);
  const text = mode === 'w' ? `${cmd} ` : cmd; // whisper: leave a space to type the message
  const other: CopyMode = mode === 'w' ? 'invite' : 'w';
  const done = () =>
    toast(
      `Copied “${cmd}”: paste it in chat`,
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
      toast(`Couldn’t copy. Type: ${cmd}`);
    }
  };
  if (navigator.clipboard?.writeText)
    navigator.clipboard.writeText(text).then(done, fallback);
  else fallback();
}

/** Call the next player and copy their name, ready to whisper. */
export function callNextAndCopy(slotId?: string) {
  const v = shown.value;
  if (v?.role !== 'leader') return;
  const s = v.state;
  const next = nextToCall(s, slotId)?.entry;
  act({a: 'call_next', ...(slotId ? {slotId} : {})});
  if (next) copyName(next.ign);
}

/** Who's in the party (by entry id), with names: queue spots, leaders and people inside a room. */
export function partyNames(): Map<string, {ign: string; host: boolean}> {
  const v = shown.value;
  const out = new Map<string, {ign: string; host: boolean}>();
  if (!v) return out;
  if (v.role === 'leader') {
    for (const e of Object.values(v.state.entries))
      out.set(e.id, {
        ign: e.ign,
        host: !!e.userId && e.userId === v.state.leaderId,
      });
  } else {
    const b = v.state.board;
    for (const p of b?.inside ?? [])
      out.set(p.eid, {ign: p.ign, host: !!p.host});
    for (const sl of b?.slots ?? [])
      if (sl.who) out.set(sl.who.eid, {ign: sl.who.ign, host: !!sl.who.leader});
    for (const l of b?.leaders ?? [])
      if (l.eid) out.set(l.eid, {ign: l.ign, host: l.role === 'leader'});
  }
  return out;
}
