// The queue rules, as a pure function. The queue object runs it for every message;

// Available in browsers, Node 17+ and Workers.
declare function structuredClone<T>(value: T): T;
// the leader's client runs the same code to show its own action before the server confirms.

import type {Action, ErrorCode, InboxNote} from './messages';
import {mapById} from './maps';
import {IGN_RE, LIMITS} from './messages';
import type {
  Entry,
  FillAudience,
  MapPreset,
  Profile,
  QueueSettings,
  QueueState,
  RoomInfo,
  Slot,
} from './types';

export interface Actor {
  userId: string;
  /** Null when the account has no profile yet. */
  profile: Profile | null;
}

/** Facts the engine can't know by itself; the queue object looks them up first. */
export interface EngineCtx {
  now: number;
  newId: () => string;
  /** Seats held by this guild in other queues on the same world and channel. */
  /** Whether the actor follows this queue (for fill pings to subscribers). */
  isSubscriber?: boolean;
  /** For add_member: the registered player's profile, looked up by the queue object (null if not found). */
  memberProfile?: Profile | null;
}

/** Side effects the queue object carries out after a change is saved. */
export type Effect =
  | {e: 'notify'; userIds: string[]; note: InboxNote}
  /** Send the ping to these audiences; the object resolves subscribers itself. */
  | {
      e: 'fill_ping';
      audience: FillAudience;
      lineUserIds: string[];
      note: Extract<InboxNote, {k: 'fill_ping'}>;
    }
  | {e: 'unsubscribe'; userId: string};

export type Result =
  | {ok: true; state: QueueState; effects: Effect[]}
  | {ok: false; error: ErrorCode};

const fail = (error: ErrorCode): Result => ({ok: false, error});

// ---------- helpers ----------

export const sortedSlots = (s: QueueState): Slot[] =>
  Object.values(s.slots).sort((a, b) => a.idx - b.idx);

export const waitingLine = (s: QueueState): Entry[] =>
  Object.values(s.entries)
    .filter(e => e.state === 'waiting')
    .sort((a, b) => a.order - b.order || a.joinedAt - b.joinedAt);

/** Party members in a spot (a leader can be in the party without one). */
export const seatedEntries = (s: QueueState): Entry[] =>
  Object.values(s.entries).filter(e => e.state === 'party' && !!e.slotId);

export const partyEntries = (s: QueueState): Entry[] =>
  Object.values(s.entries).filter(e => e.state === 'party');

export const calledEntries = (s: QueueState): Entry[] =>
  Object.values(s.entries).filter(e => e.state === 'called');

export const entryOfUser = (s: QueueState, userId: string): Entry | undefined =>
  Object.values(s.entries).find(e => e.userId === userId);

/** Who holds a slot: the seated entry, or the entry called to it. */
export function slotHolder(s: QueueState, slotId: string): Entry | undefined {
  return Object.values(s.entries).find(
    e =>
      (e.state === 'party' && e.slotId === slotId) ||
      (e.state === 'called' && e.calledSlot === slotId),
  );
}

/** An entry the leader added by hand with this IGN, not yet claimed by an account. */
export const handAddedEntry = (s: QueueState, ign: string): Entry | undefined =>
  Object.values(s.entries).find(
    e => !e.userId && !e.random && e.ign.toLowerCase() === ign.toLowerCase(),
  );

/** Someone with this IGN already here (added by hand, or on another account, e.g. before a device switch). Joining takes it over. */
const sameIgnEntry = (
  state: QueueState,
  ign: string,
  userId: string,
): Entry | undefined =>
  Object.values(state.entries).find(
    e =>
      !e.random &&
      e.userId !== userId &&
      e.userId !== state.leaderId &&
      e.ign.toLowerCase() === ign.toLowerCase(),
  );

/** IGN already used by a real player in this queue (randoms don't count). */
const ignInUse = (s: QueueState, ign: string) =>
  Object.values(s.entries).some(
    e => !e.random && e.ign.toLowerCase() === ign.toLowerCase(),
  );

export const freeSlots = (s: QueueState): Slot[] =>
  sortedSlots(s).filter(slot => !slotHolder(s, slot.id));

/** A spot's type, from its name: "Octo spot 2" → "Octo", "Duskmander 3" → "Duskmander". */
// Unnamed spots ("Spot 1", "Spot 2"…) are all one kind: "Spot".
export const spotType = (tag: string): string =>
  tag.replace(/\s*(spot)?\s*#?\d+\s*$/i, '').trim() ||
  (/^\s*spot\b/i.test(tag) ? 'Spot' : tag.trim());

/** The spot types in this queue, in spot order. */
export const spotTypes = (s: QueueState): string[] => [
  ...new Set(sortedSlots(s).map(x => spotType(x.tag))),
];

/** Does this waiting player want this spot? (No preference = any spot.) */
/** "Queue as leader": waits to be brought into the party as a co-leader, never called to a spot. */
export const LEAD_WANT = 'Leader';

/** How long after an auto-seat the leader can still mark someone a no-show. */
export const ON_WAY_MS = 5 * 60_000;

export const wantsSlot = (e: Entry, slot: Slot): boolean =>
  e.want !== LEAD_WANT &&
  (!e.want || e.want.toLowerCase() === spotType(slot.tag).toLowerCase());

/** Match a requested type to this queue's types (case-insensitive); null = any; undefined = not a type here. */
const canonType = (
  s: QueueState,
  want: string | null | undefined,
): string | null | undefined => {
  if (want == null || want === '') return null;
  if (String(want).toLowerCase() === LEAD_WANT.toLowerCase()) return LEAD_WANT;
  return spotTypes(s).find(t => t.toLowerCase() === String(want).toLowerCase());
};

/** Is this player in the guild a spot is reserved for? (Reserved spots give that guild priority; nobody is blocked.) */
export const inSlotGuild = (e: {guild: string | null}, slot: Slot): boolean =>
  !!slot.reservedGuild &&
  !!e.guild &&
  e.guild.trim().toLowerCase() === slot.reservedGuild.trim().toLowerCase();

/** Does this player get priority for some reserved spot here? Returns the guild name, or null. */
export const guildPriority = (
  s: QueueState,
  e: {guild: string | null},
): string | null =>
  Object.values(s.slots).find(slot => inSlotGuild(e, slot))?.reservedGuild ??
  null;

/** Who Call next would call, and to which spot, without calling (for labels like "Call Lumen"). */
export function nextToCall(
  state: QueueState,
  slotId?: string,
): {entry: Entry; slot: Slot} | null {
  const line = waitingLine(state);
  const free = freeSlots(state);
  if (slotId) {
    const slot = free.find(x => x.id === slotId);
    if (!slot) return null;
    const entry =
      line.find(e => wantsSlot(e, slot) && inSlotGuild(e, slot)) ??
      line.find(e => wantsSlot(e, slot));
    return entry ? {entry, slot} : null;
  }
  for (const slot of free.filter(x => x.reservedGuild)) {
    const entry = line.find(e => wantsSlot(e, slot) && inSlotGuild(e, slot));
    if (entry) return {entry, slot};
  }
  for (const entry of line) {
    const fit = free.filter(x => wantsSlot(entry, x));
    const slot =
      fit.find(x => !x.reservedGuild || inSlotGuild(entry, x)) ?? fit[0];
    if (slot) return {entry, slot};
  }
  return null;
}

/** People waiting ahead of this entry for a spot it could also take. */
export function linePosition(state: QueueState, entry: Entry): number {
  const line = waitingLine(state);
  const i = line.findIndex(x => x.id === entry.id);
  if (i < 0) return 0;
  const lead = (x: Entry) => x.want === LEAD_WANT;
  const competes = (x: Entry) =>
    lead(entry) || lead(x)
      ? lead(entry) && lead(x)
      : !entry.want ||
        !x.want ||
        x.want.toLowerCase() === entry.want.toLowerCase();
  return line.slice(0, i).filter(competes).length + 1;
}

export const activePing = (s: QueueState, now: number) =>
  s.ping && s.ping.expiresAt > now ? s.ping : null;

const lastOrder = (s: QueueState) =>
  Object.values(s.entries).reduce((m, e) => Math.max(m, e.order), 0);

export const pubUserIds = (s: QueueState, except?: string | null): string[] =>
  Object.values(s.entries)
    .map(e => e.userId)
    .filter((u): u is string => !!u && u !== except);

function log(s: QueueState, now: number, text: string) {
  s.logSeq += 1;
  s.log[String(s.logSeq)] = {at: now, text};
  const drop = s.logSeq - LIMITS.logMax;
  if (drop > 0) delete s.log[String(drop)];
}

const clean = (t: unknown, max: number) =>
  typeof t === 'string'
    ? t
        // eslint-disable-next-line no-control-regex -- strips control characters from user text on purpose.
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .trim()
        .slice(0, max)
    : '';

function blankEntry(
  id: string,
  profile: Omit<Profile, 'userId'> & {userId: string | null},
  now: number,
  order: number,
): Entry {
  return {
    id,
    userId: profile.userId,
    ign: profile.ign,
    guild: profile.guild,
    state: 'waiting',
    order,
    joinedAt: now,
    calledAt: null,
    calledSlot: null,
    seatedAt: null,
    slotId: null,
    ack: false,
    skips: 0,
    addedBy: null,
    trainingMin: null,
    fill: false,
    fillOrigin: null,
  };
}

function toBack(state: QueueState, entry: Entry) {
  entry.state = 'waiting';
  entry.order = lastOrder(state) + 1;
  entry.calledAt = null;
  entry.calledSlot = null;
  entry.seatedAt = null;
  entry.slotId = null;
  entry.onWayAt = undefined;
  entry.ack = false;
  entry.fill = false;
  entry.fillOrigin = null;
}

function calledNote(
  state: QueueState,
  entry: Entry,
  slot: Slot,
  leaderIgn: string,
): Effect[] {
  if (!entry.userId) return [];
  return [
    {
      e: 'notify',
      userIds: [entry.userId],
      note: {
        k: 'called',
        queueId: state.id,
        mapName: state.settings.mapName,
        channel: state.settings.channel,
        slotTag: slot.tag,
        calledAt: entry.calledAt!,
        graceSec: state.settings.graceSec,
        leaderIgn,
        fill: entry.fill,
      },
    },
  ];
}

export function leaderIgnOf(s: QueueState): string {
  const l = entryOfUser(s, s.leaderId);
  return l ? l.ign : (s.leaderIgn ?? '');
}

/** Calls the first waiting entry (optionally skipping one) to a free slot. */
function callNext(
  state: QueueState,
  now: number,
  slotId?: string,
  skipEntryId?: string,
  byIgn = leaderIgnOf(state),
): {called: Entry; slot: Slot} | ErrorCode {
  const free = freeSlots(state);
  if (!free.length) return 'no_free_slot';
  const line = waitingLine(state).filter(e => e.id !== skipEntryId);
  let slot: Slot | undefined;
  let next: Entry | undefined;
  if (slotId) {
    slot = free.find(x => x.id === slotId);
    if (!slot) return state.slots[slotId] ? 'slot_taken' : 'bad_slot';
    if (!line.length) return 'no_waiting';
    // A spot reserved for a guild calls that guild's first member, else the line as usual.
    next =
      line.find(e => wantsSlot(e, slot!) && inSlotGuild(e, slot!)) ??
      line.find(e => wantsSlot(e, slot!));
    if (!next) return 'no_waiting_for_spot';
  } else {
    if (!line.length) return 'no_waiting';
    // Reserved spots first: the first member of that guild waiting for it.
    for (const freeSlot of free.filter(x => x.reservedGuild)) {
      const g = line.find(
        e => wantsSlot(e, freeSlot) && inSlotGuild(e, freeSlot),
      );
      if (g) {
        next = g;
        slot = freeSlot;
        break;
      }
    }
    // Otherwise the first person in line who wants a free spot; non-members get unreserved spots first.
    if (!next) {
      for (const entry of line) {
        const fit = free.filter(x => wantsSlot(entry, x));
        const candidateSlot =
          fit.find(x => !x.reservedGuild || inSlotGuild(entry, x)) ?? fit[0];
        if (candidateSlot) {
          next = entry;
          slot = candidateSlot;
          break;
        }
      }
    }
    if (!next || !slot) return 'no_waiting_for_spot';
  }
  next.state = 'called';
  next.calledAt = now;
  next.calledSlot = slot.id;
  next.ack = false;
  log(state, now, `${byIgn} called ${next.ign} to ${slot.tag}`);
  return {called: next, slot};
}

function autoCall(s: QueueState, now: number, effects: Effect[]) {
  if (!s.settings.autoCall || s.status !== 'open') return;
  while (freeSlots(s).length && waitingLine(s).length) {
    const r = callNext(s, now);
    if (typeof r === 'string') break;
    effects.push(...calledNote(s, r.called, r.slot, leaderIgnOf(s)));
  }
}

/** Can a player take this open spot? (It exists and is free.) */
function spotCheck(s: QueueState, slotId: string): Slot | ErrorCode {
  const slot = s.slots[slotId];
  if (!slot) return 'bad_slot';
  if (!freeSlots(s).some(x => x.id === slot.id)) return 'slot_taken';
  return slot;
}

function seatNow(e: Entry, slot: Slot, now: number) {
  e.state = 'party';
  e.slotId = slot.id;
  e.seatedAt = now;
  e.calledAt = now;
  e.calledSlot = null;
}

// ---------- creating a queue ----------

export function createQueue(
  id: string,
  leader: Profile,
  preset: MapPreset,
  options: {
    world: string;
    channel: number;
    note?: string;
    graceSec?: number;
    leaderTakesSpot?: boolean;
    leaderInParty?: boolean;
    autoCall?: boolean;
    room?: RoomInfo;
  },
  ctx: EngineCtx,
): QueueState {
  const now = ctx.now;
  const room = options.room
    ? {
        name:
          clean(options.room.name, LIMITS.roomNameMax) ||
          `${leader.ign}’s room`,
        size: roomSize(options.room.size),
      }
    : null;
  const slots: Record<string, Slot> = {};
  if (!room) {
    preset.slots.slice(0, LIMITS.slotsMax).forEach((p, index) => {
      const slotId = `s${index + 1}`;
      slots[slotId] = {
        id: slotId,
        idx: index,
        tag: clean(p.tag, LIMITS.tagMax) || `Spot ${index + 1}`,
        reservedGuild: null,
      };
    });
    if (!Object.keys(slots).length)
      slots.s1 = {id: 's1', idx: 0, tag: 'Spot 1', reservedGuild: null};
  }
  const settings: QueueSettings = {
    world: options.world,
    channel: options.channel,
    mapId: preset.id,
    mapName: preset.name,
    note: clean(options.note ?? '', LIMITS.noteMax),
    graceSec: options.graceSec ?? 180,
    autoCall: room ? false : options.autoCall !== false,
    autoSeat: true,
    ...(room ? {room} : {}),
  };
  const leaderEntry = blankEntry(`u:${leader.userId}`, leader, now, 0);
  leaderEntry.state = 'party';
  leaderEntry.slotId = room || options.leaderTakesSpot === false ? null : 's1';
  leaderEntry.seatedAt = now;
  const state: QueueState = {
    id,
    status: 'open',
    leaderId: leader.userId,
    leaderIgn: leader.ign,
    coLeads: {},
    settings,
    slots,
    // The leader can also just run the queue from outside the party.
    // The leader can run a queue from outside the party; a room's host is always inside.
    entries:
      !room && options.leaderInParty === false
        ? {}
        : {[leaderEntry.id]: leaderEntry},
    log: {},
    logSeq: 0,
    ping: null,
    createdAt: now,
    updatedAt: now,
  };
  log(
    state,
    now,
    room
      ? `${leader.ign} opened the room “${room.name}” on Ch ${options.channel}`
      : `${leader.ign} opened the queue on Ch ${options.channel}`,
  );
  return state;
}

/** A room's size: 2 to 30 people, or null for no limit. */
/** The actor the room uses for its own changes (marking people away). Never a real user id. */
export const ROOM_SELF = '_room';
/** People in a room who are here (not away): seats and size count only them. */
export const hereInRoom = (s: QueueState) =>
  insideRoom(s).filter(e => !e.awayAt);
/** Away limits a host can pick, in minutes (null: never). */
export const AWAY_CHOICES: Array<number | null> = [10, 20, 60, null];

export function roomSize(n: unknown): number | null {
  if (n === null || n === undefined) return null;
  const v = Math.round(Number(n));
  return Number.isFinite(v)
    ? Math.min(LIMITS.roomSizeMax, Math.max(2, v))
    : null;
}
/** Is this a room (not a queue)? */
export const isRoom = (s: QueueState): boolean => !!s.settings.room;
/** Everyone inside a room, longest first. */
export const insideRoom = (s: QueueState): Entry[] =>
  Object.values(s.entries)
    .filter(e => e.state === 'party')
    .sort(
      (a, b) =>
        (a.seatedAt ?? 0) - (b.seatedAt ?? 0) || a.joinedAt - b.joinedAt,
    );

// ---------- applying an action ----------

const LEADER_ONLY = new Set<Action['a']>([
  'nudge',
  'call_next',
  'reserve',
  'seat',
  'seat_random',
  'leader_spot',
  'move_slot',
  'no_show',
  'remove',
  'move',
  'add_player',
  'add_member',
  'set_status',
  'update',
  'transfer_leader',
  'set_colead',
  'leader_party',
  'room_update',
  'cover_start',
  'cover_end',
  'swap',
  'set_training',
  'ping_fill',
  'cancel_ping',
  'remove_from_party',
  'promote_fill',
  'release_fill',
]);

/** End a cover: the away player gets their spot back; the cover goes back to the line or leaves. */
function endCover(
  state: QueueState,
  now: number,
  holder: Entry | undefined,
  cover: Entry | undefined,
  byIgn: string,
) {
  if (holder?.away) {
    const slotId = holder.away.slotId;
    delete holder.away;
    if (state.slots[slotId] && (!cover || cover.slotId === slotId))
      holder.slotId = slotId;
  }
  if (cover?.covering) {
    const fromLine = cover.covering.fromLine;
    delete cover.covering;
    if (fromLine) {
      // Back to the front of the line, where they were.
      const first = waitingLine(state)[0];
      cover.state = 'waiting';
      cover.slotId = null;
      cover.seatedAt = null;
      cover.calledAt = null;
      cover.calledSlot = null;
      cover.order = first ? first.order - 1 : 1;
    } else delete state.entries[cover.id];
  }
  if (holder)
    log(
      state,
      now,
      `${byIgn} ended the cover: ${holder.ign} is back${cover ? ` (${cover.ign} covered)` : ''}`,
    );
}

/** After any change: a cover whose partner left ends cleanly (the away player gets the spot back if it's free). */
function fixCovers(state: QueueState) {
  for (const entry of Object.values(state.entries)) {
    if (entry.away) {
      const cover = state.entries[entry.away.coverId];
      if (!cover || cover.slotId !== entry.away.slotId || !cover.covering) {
        const slotId = entry.away.slotId;
        delete entry.away;
        if (
          state.slots[slotId] &&
          !slotHolder(state, slotId) &&
          entry.state === 'party'
        )
          entry.slotId = slotId;
      }
    }
    if (entry.covering) {
      const h = state.entries[entry.covering.forId];
      if (
        !h ||
        !h.away ||
        h.away.coverId !== entry.id ||
        entry.state !== 'party'
      )
        delete entry.covering;
    }
  }
  // Nobody is left "in the party" with no spot by accident (e.g. their cover left and the spot
  // was refilled): only the leader and co-leaders sit in the party without a spot. Anyone else
  // goes back to the front of the line, so they show up and keep their turn.
  if (state.settings.room) return; // a room has no spots: everyone inside is "in the party"
  for (const entry of Object.values(state.entries)) {
    if (
      entry.state !== 'party' ||
      entry.slotId ||
      entry.away ||
      entry.colead ||
      entry.random ||
      entry.userId === state.leaderId
    )
      continue;
    if (entry.userId && state.coLeads?.[entry.userId]) continue;
    const first = waitingLine(state)[0];
    entry.state = 'waiting';
    entry.seatedAt = null;
    entry.calledAt = null;
    entry.calledSlot = null;
    entry.ack = false;
    entry.order = first ? first.order - 1 : 1;
    log(
      state,
      state.updatedAt,
      `${entry.ign} had no spot in the party: back at the front of the line`,
    );
  }
}

/** Actions only the leader (not a co-leader) can take. */
const OWNER_ONLY = new Set<Action['a']>(['transfer_leader', 'set_colead']);

/** Is this user a co-leader of the queue? */
export const isCoLeader = (s: QueueState, userId: string): boolean =>
  !!s.coLeads?.[userId] || !!entryOfUser(s, userId)?.colead;

/** Learn how long people really train here: each queue player who leaves a spot after 10+ minutes counts. */
function noteSessions(previous: QueueState, state: QueueState, now: number) {
  for (const previousEntry of Object.values(previous.entries)) {
    if (
      previousEntry.state !== 'party' ||
      !previousEntry.slotId ||
      !previousEntry.seatedAt ||
      previousEntry.fill ||
      previousEntry.covering ||
      !previousEntry.userId
    )
      continue;
    const currentEntry = state.entries[previousEntry.id];
    if (
      currentEntry &&
      currentEntry.state === 'party' &&
      currentEntry.seatedAt === previousEntry.seatedAt
    )
      continue; // still training
    const min = (now - previousEntry.seatedAt) / 60_000;
    if (min < 10 || min > 24 * 60) continue;
    const k = Math.min((state.sessions?.n ?? 0) + 1, 10);
    const average = state.sessions
      ? state.sessions.avgMin + (min - state.sessions.avgMin) / k
      : min;
    state.sessions = {
      n: (state.sessions?.n ?? 0) + 1,
      avgMin: Math.round(average),
    };
  }
}

export function apply(
  previous: QueueState,
  actor: Actor,
  act: Action,
  ctx: EngineCtx,
): Result {
  const now = ctx.now;
  const isOwner = actor.userId === previous.leaderId;
  // Co-leaders share the leader's controls, except the ones only the leader has.
  const isLeader = isOwner || isCoLeader(previous, actor.userId);
  if (LEADER_ONLY.has(act.a) && !isLeader) return fail('not_leader');
  if (OWNER_ONLY.has(act.a) && !isOwner) return fail('not_leader');
  if (act.a === 'set_status' && act.status === 'closed' && !isOwner)
    return fail('not_leader');
  if (act.a === 'add_member' && act.colead && !isOwner)
    return fail('not_leader');
  if (previous.status === 'closed') return fail('closed');

  const state: QueueState = structuredClone(previous);
  // Drop an expired ping as part of any change.
  if (state.ping && state.ping.expiresAt <= now) state.ping = null;
  const effects: Effect[] = [];
  // Who did it, for the log and notices: the leader, or the co-leader acting.
  const lIgn =
    isOwner || !actor.profile ? leaderIgnOf(state) : actor.profile.ign;
  const entryById = (id: string) => state.entries[id];

  switch (act.a) {
    case 'join': {
      if (state.status !== 'open') return fail('not_open');
      if (!actor.profile) return fail('no_profile');
      if (entryOfUser(state, actor.userId)) return fail('already_in');
      if (state.settings.room) {
        // A room: walk straight in, if there's space.
        const size = state.settings.room.size;
        if (size && hereInRoom(state).length >= size) return fail('room_full');
        if (ignInUse(state, actor.profile.ign)) return fail('ign_taken');
        const entry = blankEntry(
          `u:${actor.userId}`,
          actor.profile,
          now,
          lastOrder(state) + 1,
        );
        entry.state = 'party';
        entry.seatedAt = now;
        state.entries[entry.id] = entry;
        log(state, now, `${entry.ign} joined the room`);
        break;
      }
      // The leader added this player by hand (or it's them on another account): joining claims that entry, keeping its place.
      const mine =
        handAddedEntry(state, actor.profile.ign) ??
        sameIgnEntry(state, actor.profile.ign, actor.userId);
      if (mine) {
        mine.userId = actor.userId;
        mine.ign = actor.profile.ign;
        mine.guild = actor.profile.guild;
        if (
          act.trainingMin != null &&
          Number.isInteger(act.trainingMin) &&
          act.trainingMin >= 1 &&
          act.trainingMin <= LIMITS.trainingMaxMin
        )
          mine.trainingMin = act.trainingMin;
        const w = canonType(state, act.want);
        if (w !== undefined && mine.state === 'waiting') mine.want = w;
        log(state, now, `${mine.ign} claimed their place`);
        autoCall(state, now, effects);
        break;
      }
      if (ignInUse(state, actor.profile.ign)) return fail('ign_taken');
      const want = canonType(state, act.want);
      if (want === undefined) return fail('bad_input');
      const entry = blankEntry(
        `u:${actor.userId}`,
        actor.profile,
        now,
        lastOrder(state) + 1,
      );
      entry.want = want;
      const trainingMinutes = act.trainingMin;
      if (trainingMinutes != null) {
        if (
          !Number.isInteger(trainingMinutes) ||
          trainingMinutes < 1 ||
          trainingMinutes > LIMITS.trainingMaxMin
        )
          return fail('bad_input');
        entry.trainingMin = trainingMinutes;
      }
      state.entries[entry.id] = entry;
      log(
        state,
        now,
        want === LEAD_WANT
          ? `${entry.ign} queued to lead (no spot)`
          : `${entry.ign} joined the line${want ? ` for ${want}` : ''}`,
      );
      autoCall(state, now, effects);
      break;
    }

    case 'set_want': {
      const e = entryOfUser(state, actor.userId);
      if (!e) return fail('not_in');
      if (e.state !== 'waiting') return fail('bad_input');
      const want = canonType(state, act.want);
      if (want === undefined) return fail('bad_input');
      e.want = want;
      log(state, now, `${e.ign} is now waiting for ${want ?? 'any spot'}`);
      break;
    }

    case 'leave': {
      const entry = entryOfUser(state, actor.userId);
      if (!entry) return fail('not_in');
      if (state.settings.room) {
        delete state.entries[entry.id];
        if (state.coLeads?.[actor.userId]) {
          const rest = {...state.coLeads};
          delete rest[actor.userId];
          state.coLeads = rest;
        }
        const awayNote = act.away ? ` after ${act.away} min away` : '';
        if (act.away)
          effects.push({
            e: 'notify',
            userIds: [actor.userId],
            note: {
              k: 'removed',
              queueId: state.id,
              mapName: state.settings.mapName,
              channel: state.settings.channel,
              room: state.settings.room.name,
              away: act.away,
            },
          });
        if (isOwner) {
          // The host left: whoever has been inside longest and is here takes over (someone away
          // only if nobody's here); an empty room closes.
          const next =
            insideRoom(state).find(x => x.userId && !x.awayAt) ??
            insideRoom(state).find(x => x.userId);
          if (next) {
            state.leaderId = next.userId!;
            state.leaderIgn = next.ign;
            log(
              state,
              now,
              `${entry.ign} left the room${awayNote}; ${next.ign} is the host now`,
            );
          } else {
            state.status = 'closed';
            log(state, now, `${entry.ign} left${awayNote} and the room closed`);
          }
        } else log(state, now, `${entry.ign} left the room${awayNote}`);
        break;
      }
      if (isOwner) return fail('leader_cannot_leave');
      delete state.entries[entry.id];
      log(
        state,
        now,
        entry.state === 'party'
          ? `${entry.ign} left the party`
          : `${entry.ign} left the line`,
      );
      autoCall(state, now, effects);
      break;
    }

    case 'colead_quit': {
      // A co-leader leaves the queue for good: stops co-leading and leaves the party or line.
      // (Plain "leave" / I'm done keeps a co-leader running the queue from outside the party.)
      if (isOwner) return fail('leader_cannot_leave');
      if (!isCoLeader(state, actor.userId)) return fail('not_in');
      const e = entryOfUser(state, actor.userId);
      const ign = state.coLeads?.[actor.userId] ?? e?.ign ?? 'A co-leader';
      const rest = {...(state.coLeads ?? {})};
      delete rest[actor.userId];
      state.coLeads = rest;
      if (e) delete state.entries[e.id];
      log(state, now, `${ign} stopped co-leading and left the queue`);
      autoCall(state, now, effects);
      break;
    }

    case 'extend': {
      // A player in the party: "Still training" adds time to their plan (from now, if it already ran out).
      const entry = entryOfUser(state, actor.userId);
      if (!entry || entry.state !== 'party' || !entry.seatedAt)
        return fail('not_in');
      const add = Math.floor(Number(act.minutes));
      if (!(add >= 1 && add <= LIMITS.trainingMaxMin)) return fail('bad_input');
      const sofar = Math.ceil((now - entry.seatedAt) / 60_000);
      entry.trainingMin = Math.min(
        LIMITS.trainingMaxMin,
        Math.max(entry.trainingMin ?? 0, sofar) + add,
      );
      log(state, now, `${entry.ign} is staying longer (+${add} min)`);
      break;
    }

    case 'call_next': {
      if (state.status !== 'open' && state.status !== 'paused')
        return fail('not_open');
      const r = callNext(state, now, act.slotId, undefined, lIgn);
      if (typeof r === 'string') return fail(r);
      effects.push(...calledNote(state, r.called, r.slot, lIgn));
      break;
    }

    case 'ack': {
      const entry = entryOfUser(state, actor.userId);
      if (!entry) return fail('not_in');
      if (entry.state !== 'called') return fail('not_called');
      entry.ack = true;
      log(state, now, `${entry.ign} is on the way`);
      // Auto-seat: "On my way" takes the spot straight away (if it's still free for them).
      if (state.settings.autoSeat && entry.calledSlot) {
        const holder = slotHolder(state, entry.calledSlot);
        if (!holder || holder.id === entry.id) {
          const tag = state.slots[entry.calledSlot]?.tag ?? '';
          entry.state = 'party';
          entry.slotId = entry.calledSlot;
          entry.seatedAt = now;
          entry.calledSlot = null;
          entry.onWayAt = now;
          log(state, now, `${entry.ign} was seated in ${tag} (auto-seat)`);
        }
      }
      break;
    }

    case 'seat': {
      const entry = entryById(act.entryId);
      if (!entry) return fail('bad_entry');
      // A waiting player can be seated straight from the line (dragged onto an open spot).
      const direct = entry.state === 'waiting';
      if (entry.state !== 'called' && !direct) return fail('not_called');
      if (direct && !act.slotId) return fail('bad_slot');
      const slotId = act.slotId ?? entry.calledSlot;
      const slot = slotId ? state.slots[slotId] : undefined;
      if (!slot) return fail('bad_slot');
      const holder = slotHolder(state, slot.id);
      if (holder && holder.id !== entry.id) return fail('slot_taken');
      if (direct && !freeSlots(state).some(x => x.id === slot.id))
        return fail('slot_taken');
      entry.state = 'party';
      entry.slotId = slot.id;
      entry.seatedAt = now;
      entry.calledSlot = null;
      if (direct) {
        // Tell them, like a call, so they know to head over.
        entry.calledAt = now;
        effects.push(...calledNote(state, entry, slot, lIgn));
        log(
          state,
          now,
          `${lIgn} seated ${entry.ign} in ${slot.tag} straight from the line`,
        );
        break;
      }
      log(
        state,
        now,
        `${lIgn} seated ${entry.ign} in ${slot.tag}${entry.fill ? ' (fill)' : ''}`,
      );
      break;
    }

    case 'leader_spot': {
      // Any leader can move themselves or another leader/co-leader between spots and "in the party, no spot".
      const userId = act.userId ?? state.leaderId;
      if (userId !== state.leaderId && !isCoLeader(state, userId))
        return fail('bad_input');
      const lead = entryOfUser(state, userId);
      if (!lead || lead.state !== 'party') return fail('not_party');
      if (act.slotId === null) {
        if (!lead.slotId) break;
        const tag = state.slots[lead.slotId]?.tag ?? 'their spot';
        lead.slotId = null;
        log(
          state,
          now,
          `${lead.ign} stepped out of ${tag} and stays in the party`,
        );
        autoCall(state, now, effects);
        break;
      }
      const targetSlot = state.slots[act.slotId];
      if (!targetSlot) return fail('bad_slot');
      if (lead.slotId === targetSlot.id) break;
      if (slotHolder(state, targetSlot.id)) return fail('slot_taken');
      lead.slotId = targetSlot.id;
      log(state, now, `${lead.ign} took ${targetSlot.tag}`);
      break;
    }

    case 'reserve': {
      const slot = state.slots[act.slotId];
      if (!slot) return fail('bad_slot');
      const guild = clean(act.guild ?? '', LIMITS.guildMax) || null;
      if ((slot.reservedGuild ?? null) === guild) break;
      slot.reservedGuild = guild;
      log(
        state,
        now,
        guild
          ? `${lIgn} reserved ${slot.tag} for ${guild} (they get called first)`
          : `${lIgn} removed the guild reserve from ${slot.tag}`,
      );
      autoCall(state, now, effects);
      break;
    }

    case 'seat_random': {
      const slot = state.slots[act.slotId];
      if (!slot) return fail('bad_slot');
      if (slotHolder(state, slot.id)) return fail('slot_taken');
      const taken = new Set(
        Object.values(state.entries)
          .filter(x => x.random)
          .map(x => x.ign),
      );
      let counter = 1;
      while (taken.has(counter === 1 ? 'Random' : `Random ${counter}`))
        counter++;
      const ign = counter === 1 ? 'Random' : `Random ${counter}`;
      const entry = blankEntry(
        `h:${ctx.newId()}`,
        {userId: null, ign, guild: null},
        now,
        0,
      );
      entry.state = 'party';
      entry.slotId = slot.id;
      entry.seatedAt = now;
      entry.addedBy = actor.userId;
      entry.random = true;
      state.entries[entry.id] = entry;
      if (state.ping && state.ping.slotId === slot.id) state.ping = null;
      log(state, now, `${lIgn} marked ${slot.tag} as taken by a random`);
      break;
    }

    case 'move_slot': {
      const entry = entryById(act.entryId);
      if (!entry) return fail('bad_entry');
      if (entry.state !== 'party' || !entry.slotId) return fail('not_party');
      const targetSlot = state.slots[act.slotId];
      if (!targetSlot) return fail('bad_slot');
      if (targetSlot.id === entry.slotId) break;
      const from = state.slots[entry.slotId];
      const other = slotHolder(state, targetSlot.id);
      if (other && other.state !== 'party') return fail('slot_taken'); // someone is on the way there
      if (other) {
        other.slotId = entry.slotId;
        log(
          state,
          now,
          `${lIgn} swapped ${entry.ign} (${targetSlot.tag}) and ${other.ign} (${from?.tag ?? ''})`,
        );
      } else {
        log(state, now, `${lIgn} moved ${entry.ign} to ${targetSlot.tag}`);
      }
      entry.slotId = targetSlot.id;
      break;
    }

    case 'no_show': {
      const entry = entryById(act.entryId);
      if (!entry) return fail('bad_entry');
      // Auto-seated on "On my way" but never arrived: still a no-show for a few minutes.
      const onWay =
        entry.state === 'party' &&
        !!entry.onWayAt &&
        now - entry.onWayAt < ON_WAY_MS &&
        !!entry.slotId;
      if (entry.state !== 'called' && !onWay) return fail('not_called');
      const slotId = onWay ? entry.slotId : entry.calledSlot;
      if (onWay) {
        entry.slotId = null;
        entry.seatedAt = null;
        entry.onWayAt = undefined;
      }
      const wasFill = entry.fill && entry.fillOrigin === 'subscribers';
      // A no-show is taken out of the queue (they can rejoin any time); the next player is called.
      delete state.entries[entry.id];
      log(
        state,
        now,
        wasFill
          ? `${entry.ign} didn’t show for the fill`
          : `${entry.ign} didn’t show and was taken out of the line`,
      );
      if (entry.userId && !wasFill)
        effects.push({
          e: 'notify',
          userIds: [entry.userId],
          note: {
            k: 'removed',
            queueId: state.id,
            mapName: state.settings.mapName,
            channel: state.settings.channel,
            ...(state.settings.room ? {room: state.settings.room.name} : {}),
            noShow: true,
          },
        });
      const r = callNext(state, now, slotId ?? undefined, entry.id, lIgn);
      if (typeof r !== 'string')
        effects.push(...calledNote(state, r.called, r.slot, lIgn));
      break;
    }

    case 'nudge': {
      const entry = entryById(act.entryId);
      if (!entry) return fail('bad_entry');
      if (!entry.userId) return fail('no_account');
      if (entry.nudgedAt && now - entry.nudgedAt < 30_000)
        return fail('rate_limited');
      entry.nudgedAt = now;
      log(state, now, `${lIgn} pinged ${entry.ign}`);
      const position =
        entry.state === 'waiting'
          ? waitingLine(state).findIndex(x => x.id === entry.id) + 1
          : null;
      const called =
        entry.state === 'called' && entry.calledSlot
          ? (state.slots[entry.calledSlot]?.tag ?? null)
          : null;
      effects.push({
        e: 'notify',
        userIds: [entry.userId],
        note: {
          k: 'nudge',
          queueId: state.id,
          mapName: state.settings.mapName,
          channel: state.settings.channel,
          leaderIgn: lIgn,
          pos: position,
          called,
        },
      });
      break;
    }

    case 'remove': {
      const entry = entryById(act.entryId);
      if (!entry) return fail('bad_entry');
      if (entry.userId === state.leaderId) return fail('leader_cannot_leave');
      delete state.entries[entry.id];
      log(state, now, `${lIgn} removed ${entry.ign}`);
      if (entry.userId)
        effects.push({
          e: 'notify',
          userIds: [entry.userId],
          note: {
            k: 'removed',
            queueId: state.id,
            mapName: state.settings.mapName,
            channel: state.settings.channel,
            ...(state.settings.room ? {room: state.settings.room.name} : {}),
          },
        });
      autoCall(state, now, effects);
      break;
    }

    case 'move': {
      const entry = entryById(act.entryId);
      if (!entry) return fail('bad_entry');
      if (entry.state !== 'waiting') return fail('not_waiting');
      const line = waitingLine(state).filter(x => x.id !== entry.id);
      const toIndex = Math.max(
        0,
        Math.min(line.length, Math.floor(act.toIndex)),
      );
      if (!Number.isFinite(toIndex)) return fail('bad_input');
      const before = line[toIndex - 1];
      const after = line[toIndex];
      entry.order =
        before && after
          ? (before.order + after.order) / 2
          : before
            ? before.order + 1
            : after
              ? after.order - 1
              : entry.order;
      log(state, now, `${lIgn} moved ${entry.ign} to #${toIndex + 1}`);
      break;
    }

    case 'add_player': {
      const ign = clean(act.ign, LIMITS.ignMax);
      if (!IGN_RE.test(ign)) return fail('bad_input');
      if (ignInUse(state, ign)) return fail('ign_taken');
      const guild = clean(act.guild ?? '', LIMITS.guildMax) || null;
      const spot = act.slotId ? spotCheck(state, act.slotId) : null;
      if (typeof spot === 'string') return fail(spot);
      const want = canonType(state, act.want);
      if (want === undefined) return fail('bad_input');
      const entry = blankEntry(
        `h:${ctx.newId()}`,
        {userId: null, ign, guild},
        now,
        lastOrder(state) + 1,
      );
      entry.want = want;
      entry.addedBy = actor.userId;
      state.entries[entry.id] = entry;
      if (spot) {
        seatNow(entry, spot, now);
        log(
          state,
          now,
          `${lIgn} added ${ign} by hand to the party in ${spot.tag}`,
        );
      } else log(state, now, `${lIgn} added ${ign} by hand`);
      break;
    }

    case 'add_member': {
      const profile = ctx.memberProfile;
      if (!profile || profile.userId !== act.userId) return fail('no_player');
      if (act.colead && act.outOfParty) {
        // A co-leader who runs the queue from outside the party.
        if (profile.userId === state.leaderId) return fail('bad_input');
        state.coLeads = {
          ...(state.coLeads ?? {}),
          [profile.userId]: profile.ign,
        };
        log(
          state,
          now,
          `${lIgn} made ${profile.ign} a co-leader (not in the party)`,
        );
        effects.push({
          e: 'notify',
          userIds: [profile.userId],
          note: {
            k: 'added',
            queueId: state.id,
            mapName: state.settings.mapName,
            channel: state.settings.channel,
            leaderIgn: lIgn,
            colead: true,
          },
        });
        break;
      }
      if (entryOfUser(state, profile.userId)) return fail('player_in');
      const pinfo = {
        userId: profile.userId,
        ign: profile.ign,
        guild: profile.guild,
      };
      // Already added by hand under the same IGN: link that entry to their account, keeping its place.
      const hand = handAddedEntry(state, profile.ign);
      const spot = act.slotId ? spotCheck(state, act.slotId) : null;
      if (typeof spot === 'string') return fail(spot);
      let entry: Entry;
      if (hand) {
        Object.assign(hand, pinfo);
        entry = hand;
        log(state, now, `${lIgn} linked ${profile.ign} to their account`);
      } else {
        if (ignInUse(state, profile.ign)) return fail('ign_taken');
        entry = blankEntry(
          `u:${profile.userId}`,
          pinfo,
          now,
          lastOrder(state) + 1,
        );
        entry.addedBy = actor.userId;
        const want = canonType(state, act.want);
        if (want === undefined) return fail('bad_input');
        entry.want = want;
        state.entries[entry.id] = entry;
        if (!spot) log(state, now, `${lIgn} added ${profile.ign} to the line`);
      }
      if (act.colead) {
        // A co-leader: in the party without taking a spot (so the party can be one bigger).
        state.coLeads = {
          ...(state.coLeads ?? {}),
          [profile.userId]: profile.ign,
        };
        if (entry.state !== 'party') {
          entry.state = 'party';
          entry.slotId = spot ? spot.id : null;
          entry.seatedAt = now;
          entry.calledSlot = null;
        }
        log(state, now, `${lIgn} made ${profile.ign} a co-leader`);
        effects.push({
          e: 'notify',
          userIds: [profile.userId],
          note: {
            k: 'added',
            queueId: state.id,
            mapName: state.settings.mapName,
            channel: state.settings.channel,
            leaderIgn: lIgn,
            colead: true,
          },
        });
        break;
      }
      if (spot && entry.state !== 'party') {
        seatNow(entry, spot, now);
        log(
          state,
          now,
          `${lIgn} added ${profile.ign} to the party in ${spot.tag}`,
        );
        effects.push(...calledNote(state, entry, spot, lIgn)); // "You're up", so they head over
      } else {
        effects.push({
          e: 'notify',
          userIds: [profile.userId],
          note: {
            k: 'added',
            queueId: state.id,
            mapName: state.settings.mapName,
            channel: state.settings.channel,
            leaderIgn: lIgn,
          },
        });
      }
      break;
    }

    case 'set_status': {
      if (!['open', 'paused', 'closed'].includes(act.status))
        return fail('bad_input');
      if (act.status === state.status) break;
      state.status = act.status;
      log(
        state,
        now,
        act.status === 'closed'
          ? `${lIgn} closed the queue`
          : act.status === 'paused'
            ? `${lIgn} paused the queue`
            : `${lIgn} reopened the queue`,
      );
      if (act.status === 'closed') {
        state.ping = null;
        effects.push({
          e: 'notify',
          userIds: pubUserIds(state, actor.userId),
          note: {
            k: 'closed',
            queueId: state.id,
            mapName: state.settings.mapName,
            channel: state.settings.channel,
            ...(state.settings.room ? {room: state.settings.room.name} : {}),
          },
        });
      }
      if (act.status === 'open') autoCall(state, now, effects);
      break;
    }

    case 'update': {
      const settings = state.settings;
      if (act.channel !== undefined) {
        const channel = Math.floor(Number(act.channel));
        if (!(channel >= 1 && channel <= LIMITS.channelMax))
          return fail('bad_input');
        if (channel !== settings.channel) {
          settings.channel = channel;
          log(state, now, `${lIgn} moved the queue to Ch ${channel}`);
          effects.push({
            e: 'notify',
            userIds: pubUserIds(state, actor.userId),
            note: {
              k: 'channel',
              queueId: state.id,
              mapName: settings.mapName,
              channel: channel,
            },
          });
        }
      }
      if (act.graceSec !== undefined) {
        const g = Math.floor(Number(act.graceSec));
        if (!(g >= LIMITS.graceMinSec && g <= LIMITS.graceMaxSec))
          return fail('bad_input');
        settings.graceSec = g;
      }
      if (act.note !== undefined)
        settings.note = clean(act.note, LIMITS.noteMax);
      if (act.autoCall !== undefined) settings.autoCall = !!act.autoCall;
      if (act.autoSeat !== undefined) settings.autoSeat = !!act.autoSeat;
      if (act.slots !== undefined) {
        if (
          !Array.isArray(act.slots) ||
          act.slots.length < 1 ||
          act.slots.length > LIMITS.slotsMax
        )
          return fail('bad_input');
        const next: Record<string, Slot> = {};
        let nextSlotNumber = Object.keys(state.slots).reduce(
          (m, id) => Math.max(m, Number(id.slice(1)) || 0),
          0,
        );
        act.slots.forEach((x, index) => {
          const id =
            x.id && state.slots[x.id] && !next[x.id]
              ? x.id
              : `s${++nextSlotNumber}`;
          next[id] = {
            id,
            idx: index,
            tag: clean(x.tag, LIMITS.tagMax) || `Spot ${index + 1}`,
            reservedGuild:
              clean(x.reservedGuild ?? '', LIMITS.guildMax) || null,
          };
        });
        for (const old of Object.keys(state.slots))
          if (!next[old] && slotHolder(state, old)) return fail('slot_held');
        if (state.ping && !next[state.ping.slotId]) state.ping = null;
        state.slots = next;
      }
      if (Object.keys(act).some(k => k !== 'a' && k !== 'channel'))
        log(state, now, `${lIgn} changed the queue settings`);
      autoCall(state, now, effects);
      break;
    }

    case 'transfer_leader': {
      const entry = entryById(act.entryId);
      if (!entry) return fail('bad_entry');
      if (entry.state !== 'party') return fail('not_party');
      if (!entry.userId) return fail('no_account');
      if (entry.userId === state.leaderId) break;
      state.leaderId = entry.userId;
      state.leaderIgn = entry.ign;
      if (state.coLeads?.[entry.userId]) {
        const rest = {...state.coLeads};
        delete rest[entry.userId];
        state.coLeads = rest;
      }
      log(
        state,
        now,
        state.settings.room
          ? `${lIgn} made ${entry.ign} the host`
          : `${lIgn} handed leadership to ${entry.ign}`,
      );
      break;
    }

    case 'room_update': {
      const room = state.settings.room;
      if (!room) return fail('bad_input');
      const next = {...room};
      if (act.name !== undefined) {
        const n = clean(act.name, LIMITS.roomNameMax);
        if (!n) return fail('bad_input');
        next.name = n;
      }
      if (act.size !== undefined) {
        next.size = roomSize(act.size);
        if (next.size && next.size < hereInRoom(state).length)
          return fail('room_too_small');
      }
      if (act.awayMin !== undefined) {
        if (!AWAY_CHOICES.includes(act.awayMin)) return fail('bad_input');
        next.awayMin = act.awayMin;
      }
      if (act.mapId !== undefined) {
        const m = act.mapId ? mapById(act.mapId) : null;
        if (act.mapId && !m) return fail('bad_input');
        state.settings = {
          ...state.settings,
          mapId: m?.id ?? '',
          mapName: m?.name ?? '',
        };
      }
      state.settings = {...state.settings, room: next};
      log(
        state,
        now,
        act.mapId !== undefined
          ? state.settings.mapName
            ? `${lIgn} set the map to ${state.settings.mapName}`
            : `${lIgn} cleared the map`
          : next.name !== room.name
            ? `${lIgn} renamed the room to “${next.name}”`
            : act.awayMin !== undefined
              ? `${lIgn} set away people to ${next.awayMin === null ? 'stay' : `leave after ${next.awayMin} min`}`
              : `${lIgn} set the room size to ${next.size ?? 'no limit'}`,
      );
      break;
    }

    case 'room_away': {
      // Only the room itself marks people away or back (from who has the overlay or site open
      // and whose EXP is coming in).
      if (actor.userId !== ROOM_SELF || !state.settings.room)
        return fail('not_leader');
      const e = entryById(act.entryId);
      if (!e || e.state !== 'party') return fail('bad_entry');
      if (act.since === null) delete e.awayAt;
      else e.awayAt = act.since;
      break;
    }

    case 'set_colead': {
      // By entry (someone in the queue) or by user id (a co-leader outside the party).
      const entry = act.entryId ? entryById(act.entryId) : undefined;
      if (act.entryId && !entry) return fail('bad_entry');
      const userId = entry ? entry.userId : (act.userId ?? null);
      if (!userId) return fail('no_account');
      if (userId === state.leaderId) return fail('bad_input');
      const ign = entry?.ign ?? state.coLeads?.[userId];
      if (!ign) return fail('bad_entry');
      if (act.on) {
        if (isCoLeader(state, userId)) break;
        state.coLeads = {...(state.coLeads ?? {}), [userId]: ign};
        // Waiting or called: they join the party without a spot.
        if (entry && entry.state !== 'party') {
          entry.state = 'party';
          entry.slotId = null;
          entry.seatedAt = now;
          entry.calledSlot = null;
          entry.calledAt = null;
        }
        log(state, now, `${lIgn} made ${ign} a co-leader`);
        effects.push({
          e: 'notify',
          userIds: [userId],
          note: {
            k: 'added',
            queueId: state.id,
            mapName: state.settings.mapName,
            channel: state.settings.channel,
            leaderIgn: lIgn,
            colead: true,
          },
        });
      } else {
        if (!isCoLeader(state, userId)) break;
        const rest = {...(state.coLeads ?? {})};
        delete rest[userId];
        state.coLeads = rest;
        if (entry) delete entry.colead;
        if (entry && entry.state === 'party' && !entry.slotId && !entry.away) {
          // They were in the party without a spot, which only leaders can do: back to the front of the line.
          const first = waitingLine(state)[0];
          entry.state = 'waiting';
          entry.seatedAt = null;
          entry.calledAt = null;
          entry.calledSlot = null;
          entry.ack = false;
          entry.order = first ? first.order - 1 : 1;
          log(
            state,
            now,
            `${ign} is no longer a co-leader: back at the front of the line`,
          );
        } else log(state, now, `${ign} is no longer a co-leader`);
      }
      break;
    }

    case 'leader_party': {
      const userId = act.userId;
      const isLead = userId === state.leaderId;
      if (!isLead && !isCoLeader(state, userId)) return fail('bad_input');
      const entry = entryOfUser(state, userId);
      const ign =
        entry?.ign ??
        (isLead ? state.leaderIgn : state.coLeads?.[userId]) ??
        '';
      if (act.inParty) {
        if (entry) {
          if (entry.state === 'party') break;
          entry.state = 'party';
          entry.slotId = null;
          entry.seatedAt = now;
          entry.calledSlot = null;
          entry.calledAt = null;
        } else {
          const guild =
            userId === actor.userId ? (actor.profile?.guild ?? null) : null;
          const n = blankEntry(
            `u:${userId}`,
            {userId: userId, ign, guild},
            now,
            0,
          );
          n.state = 'party';
          n.seatedAt = now;
          state.entries[n.id] = n;
        }
        log(state, now, `${ign} joined the party (no spot)`);
      } else {
        if (!entry) break;
        if (isLead) state.leaderIgn = entry.ign;
        else state.coLeads = {...(state.coLeads ?? {}), [userId]: entry.ign};
        delete state.entries[entry.id];
        log(
          state,
          now,
          `${ign} is out of the party and keeps running the queue`,
        );
        autoCall(state, now, effects);
      }
      break;
    }

    case 'cover_start': {
      const holder = entryById(act.entryId);
      if (!holder) return fail('bad_entry');
      if (
        holder.state !== 'party' ||
        !holder.slotId ||
        holder.random ||
        holder.covering ||
        holder.away
      )
        return fail('bad_input');
      const minutes = Math.floor(Number(act.minutes));
      if (!(minutes >= 1 && minutes <= 240)) return fail('bad_input');
      const slot = state.slots[holder.slotId];
      const until = now + minutes * 60_000;
      let cover: Entry;
      if (act.fromEntryId) {
        const c = entryById(act.fromEntryId);
        if (!c || c.state !== 'waiting') return fail('bad_entry');
        cover = c;
        cover.covering = {forId: holder.id, until, fromLine: true};
      } else {
        const ign = clean(act.ign ?? '', LIMITS.ignMax);
        if (!IGN_RE.test(ign)) return fail('bad_input');
        if (ignInUse(state, ign)) return fail('ign_taken');
        cover = blankEntry(
          `h:${ctx.newId()}`,
          {userId: null, ign, guild: null},
          now,
          0,
        );
        cover.addedBy = actor.userId;
        cover.covering = {forId: holder.id, until};
        state.entries[cover.id] = cover;
      }
      holder.away = {slotId: slot.id, until, coverId: cover.id};
      holder.slotId = null;
      cover.state = 'party';
      cover.slotId = slot.id;
      cover.seatedAt = now;
      cover.calledAt = now;
      cover.calledSlot = null;
      log(
        state,
        now,
        `${lIgn}: ${cover.ign} covers ${slot.tag} for ${holder.ign} (${minutes} min)`,
      );
      if (cover.userId) effects.push(...calledNote(state, cover, slot, lIgn));
      break;
    }

    case 'swap': {
      const out = entryById(act.outEntryId);
      const incoming = entryById(act.inEntryId);
      if (!out || !incoming || out.id === incoming.id) return fail('bad_entry');
      if (out.state !== 'party' || !out.slotId) return fail('not_party');
      if (out.userId === state.leaderId) return fail('leader_cannot_leave');
      if (incoming.state !== 'waiting' && incoming.state !== 'called')
        return fail('bad_entry');
      const slot = state.slots[out.slotId];
      delete state.entries[out.id];
      incoming.state = 'party';
      incoming.slotId = slot.id;
      incoming.seatedAt = now;
      incoming.calledAt = now;
      incoming.calledSlot = null;
      incoming.ack = false;
      log(
        state,
        now,
        `${lIgn} swapped ${out.ign} out for ${incoming.ign} in ${slot.tag}`,
      );
      effects.push(...calledNote(state, incoming, slot, lIgn));
      break;
    }

    case 'set_training': {
      const entry = entryById(act.entryId);
      if (!entry) return fail('bad_entry');
      if (act.minutes === null) {
        entry.trainingMin = null;
        log(state, now, `${lIgn} cleared ${entry.ign}'s training time`);
        break;
      }
      const minutes = Math.floor(Number(act.minutes));
      if (!(minutes >= 1 && minutes <= LIMITS.trainingMaxMin))
        return fail('bad_input');
      const before = entry.trainingMin;
      entry.trainingMin = minutes;
      log(
        state,
        now,
        before
          ? `${lIgn} changed ${entry.ign}'s training time to ${minutes} min`
          : `${lIgn} set ${entry.ign}'s training time to ${minutes} min`,
      );
      break;
    }

    case 'cover_end': {
      const entry = entryById(act.entryId);
      if (!entry) return fail('bad_entry');
      const holder = entry.away
        ? entry
        : entry.covering
          ? entryById(entry.covering.forId)
          : undefined;
      const cover = entry.covering
        ? entry
        : entry.away
          ? entryById(entry.away.coverId)
          : undefined;
      if (!holder && !cover) return fail('bad_input');
      endCover(state, now, holder, cover, lIgn);
      break;
    }

    case 'ping_fill': {
      const slot = state.slots[act.slotId];
      if (!slot) return fail('bad_slot');
      if (slotHolder(state, slot.id)) return fail('slot_taken');
      if (!['line', 'subscribers', 'both'].includes(act.audience))
        return fail('bad_input');
      const ping = {
        id: ctx.newId(),
        slotId: slot.id,
        audience: act.audience,
        sentAt: now,
        expiresAt: now + LIMITS.pingTtlMs,
      };
      state.ping = ping;
      const who =
        act.audience === 'both'
          ? 'the line and subscribers'
          : act.audience === 'line'
            ? 'the line'
            : 'subscribers';
      log(state, now, `${lIgn} pinged ${who} to fill ${slot.tag}`);
      // Only people in line who'd take this kind of spot are pinged.
      const lineUserIds =
        act.audience === 'subscribers'
          ? []
          : waitingLine(state)
              .filter(e => wantsSlot(e, slot))
              .map(e => e.userId)
              .filter((u): u is string => !!u);
      effects.push({
        e: 'fill_ping',
        audience: act.audience,
        lineUserIds,
        note: {
          k: 'fill_ping',
          queueId: state.id,
          pingId: ping.id,
          mapName: state.settings.mapName,
          channel: state.settings.channel,
          slotTag: slot.tag,
          expiresAt: ping.expiresAt,
          leaderIgn: lIgn,
        },
      });
      break;
    }

    case 'cancel_ping': {
      if (!state.ping) return fail('no_ping');
      const id = state.ping.id;
      state.ping = null;
      effects.push({
        e: 'notify',
        userIds: [],
        note: {k: 'ping_over', queueId: state.id, pingId: id},
      });
      break;
    }

    case 'accept_fill': {
      const ping = previous.ping;
      if (!ping || ping.id !== act.pingId) return fail('no_ping');
      if (ping.expiresAt <= now) return fail('ping_expired');
      if (slotHolder(state, ping.slotId)) return fail('slot_taken');
      const slot = state.slots[ping.slotId];
      let entry = entryOfUser(state, actor.userId);
      if (entry) {
        if (
          entry.state !== 'waiting' ||
          ping.audience === 'subscribers' ||
          !wantsSlot(entry, slot)
        )
          return fail('not_eligible');
        entry.fillOrigin = 'line';
      } else {
        if (ping.audience === 'line' || !ctx.isSubscriber)
          return fail('not_eligible');
        if (!actor.profile) return fail('no_profile');
        const old =
          handAddedEntry(state, actor.profile.ign) ??
          sameIgnEntry(state, actor.profile.ign, actor.userId);
        if (old && old.state !== 'waiting') return fail('ign_taken');
        if (old) delete state.entries[old.id]; // the same person: the fill replaces their old line spot
        entry = blankEntry(
          `u:${actor.userId}`,
          actor.profile,
          now,
          lastOrder(state) + 1,
        );
        entry.fillOrigin = 'subscribers';
        state.entries[entry.id] = entry;
      }
      entry.state = 'called';
      entry.calledAt = now;
      entry.calledSlot = slot.id;
      entry.fill = true;
      entry.ack = true; // Accepting is the same as "On my way".
      state.ping = null;
      log(state, now, `${entry.ign} took the fill for ${slot.tag}`);
      effects.push(...calledNote(state, entry, slot, lIgn));
      effects.push({
        e: 'notify',
        userIds: [],
        note: {k: 'ping_over', queueId: state.id, pingId: ping.id},
      });
      break;
    }

    case 'remove_from_party': {
      const entry = entryById(act.entryId);
      if (!entry) return fail('bad_entry');
      if (entry.state !== 'party') return fail('not_party');
      if (entry.userId === state.leaderId) return fail('leader_cannot_leave');
      const tag =
        entry.slotId && state.slots[entry.slotId]
          ? state.slots[entry.slotId].tag
          : 'their spot';
      if (act.reason === 'swap') {
        toBack(state, entry);
        log(
          state,
          now,
          `${lIgn} swapped ${entry.ign} out of ${tag}, back of the line`,
        );
      } else if (act.reason === 'done' || act.reason === 'removed') {
        delete state.entries[entry.id];
        log(
          state,
          now,
          act.reason === 'done'
            ? `${entry.ign} finished in ${tag}`
            : `${lIgn} removed ${entry.ign} from the party`,
        );
        if (act.reason === 'removed' && entry.userId)
          effects.push({
            e: 'notify',
            userIds: [entry.userId],
            note: {
              k: 'removed',
              queueId: state.id,
              mapName: state.settings.mapName,
              channel: state.settings.channel,
              ...(state.settings.room ? {room: state.settings.room.name} : {}),
            },
          });
      } else return fail('bad_input');
      autoCall(state, now, effects);
      break;
    }

    case 'promote_fill': {
      const e = entryById(act.entryId);
      if (!e) return fail('bad_entry');
      if (!e.fill) return fail('not_fill');
      e.fill = false;
      e.fillOrigin = null;
      log(state, now, `${lIgn} kept ${e.ign} in the party`);
      break;
    }

    case 'release_fill': {
      const entry = entryById(act.entryId);
      if (!entry) return fail('bad_entry');
      if (!entry.fill) return fail('not_fill');
      if (entry.fillOrigin === 'subscribers') {
        delete state.entries[entry.id];
        log(state, now, `${lIgn} released ${entry.ign} (fill)`);
      } else {
        toBack(state, entry);
        log(
          state,
          now,
          `${lIgn} released ${entry.ign} (fill), back of the line`,
        );
      }
      autoCall(state, now, effects);
      break;
    }

    default:
      // An action this server doesn't know: the app was updated and this connection is older or newer.
      return fail('outdated');
  }

  state.updatedAt = now;
  fixCovers(state);
  noteSessions(previous, state, now);
  return {ok: true, state: state, effects};
}
