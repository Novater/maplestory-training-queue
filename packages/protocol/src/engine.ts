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
  s: QueueState,
  ign: string,
  userId: string,
): Entry | undefined =>
  Object.values(s.entries).find(
    e =>
      !e.random &&
      e.userId !== userId &&
      e.userId !== s.leaderId &&
      e.ign.toLowerCase() === ign.toLowerCase(),
  );

/** IGN already used by a real player in this queue (randoms don't count). */
const ignInUse = (s: QueueState, ign: string) =>
  Object.values(s.entries).some(
    e => !e.random && e.ign.toLowerCase() === ign.toLowerCase(),
  );

export const freeSlots = (s: QueueState): Slot[] =>
  sortedSlots(s).filter(sl => !slotHolder(s, sl.id));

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
  Object.values(s.slots).find(sl => inSlotGuild(e, sl))?.reservedGuild ?? null;

/** Who Call next would call, and to which spot, without calling (for labels like "Call Lumen"). */
export function nextToCall(
  s: QueueState,
  slotId?: string,
): {entry: Entry; slot: Slot} | null {
  const line = waitingLine(s);
  const free = freeSlots(s);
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
export function linePosition(s: QueueState, e: Entry): number {
  const line = waitingLine(s);
  const i = line.findIndex(x => x.id === e.id);
  if (i < 0) return 0;
  const lead = (x: Entry) => x.want === LEAD_WANT;
  const competes = (x: Entry) =>
    lead(e) || lead(x)
      ? lead(e) && lead(x)
      : !e.want || !x.want || x.want.toLowerCase() === e.want.toLowerCase();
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
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .trim()
        .slice(0, max)
    : '';

function blankEntry(
  id: string,
  p: Omit<Profile, 'userId'> & {userId: string | null},
  now: number,
  order: number,
): Entry {
  return {
    id,
    userId: p.userId,
    ign: p.ign,
    guild: p.guild,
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

function toBack(s: QueueState, e: Entry) {
  e.state = 'waiting';
  e.order = lastOrder(s) + 1;
  e.calledAt = null;
  e.calledSlot = null;
  e.seatedAt = null;
  e.slotId = null;
  e.onWayAt = undefined;
  e.ack = false;
  e.fill = false;
  e.fillOrigin = null;
}

function calledNote(
  s: QueueState,
  e: Entry,
  slot: Slot,
  leaderIgn: string,
): Effect[] {
  if (!e.userId) return [];
  return [
    {
      e: 'notify',
      userIds: [e.userId],
      note: {
        k: 'called',
        queueId: s.id,
        mapName: s.settings.mapName,
        channel: s.settings.channel,
        slotTag: slot.tag,
        calledAt: e.calledAt!,
        graceSec: s.settings.graceSec,
        leaderIgn,
        fill: e.fill,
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
  s: QueueState,
  now: number,
  slotId?: string,
  skipEntryId?: string,
  by = leaderIgnOf(s),
): {called: Entry; slot: Slot} | ErrorCode {
  const free = freeSlots(s);
  if (!free.length) return 'no_free_slot';
  const line = waitingLine(s).filter(e => e.id !== skipEntryId);
  let slot: Slot | undefined;
  let next: Entry | undefined;
  if (slotId) {
    slot = free.find(x => x.id === slotId);
    if (!slot) return s.slots[slotId] ? 'slot_taken' : 'bad_slot';
    if (!line.length) return 'no_waiting';
    // A spot reserved for a guild calls that guild's first member, else the line as usual.
    next =
      line.find(e => wantsSlot(e, slot!) && inSlotGuild(e, slot!)) ??
      line.find(e => wantsSlot(e, slot!));
    if (!next) return 'no_waiting_for_spot';
  } else {
    if (!line.length) return 'no_waiting';
    // Reserved spots first: the first member of that guild waiting for it.
    for (const sl of free.filter(x => x.reservedGuild)) {
      const g = line.find(e => wantsSlot(e, sl) && inSlotGuild(e, sl));
      if (g) {
        next = g;
        slot = sl;
        break;
      }
    }
    // Otherwise the first person in line who wants a free spot; non-members get unreserved spots first.
    if (!next) {
      for (const e of line) {
        const fit = free.filter(x => wantsSlot(e, x));
        const sl =
          fit.find(x => !x.reservedGuild || inSlotGuild(e, x)) ?? fit[0];
        if (sl) {
          next = e;
          slot = sl;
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
  log(s, now, `${by} called ${next.ign} to ${slot.tag}`);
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

/** Can this player take this open spot? (Free, and not reserved for another guild.) */
function spotCheck(
  s: QueueState,
  slotId: string,
  guild: string | null,
  ctx: EngineCtx,
  excludeEntry?: string,
): Slot | ErrorCode {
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
  opts: {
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
  const room = opts.room
    ? {
        name:
          clean(opts.room.name, LIMITS.roomNameMax) || `${leader.ign}’s room`,
        size: roomSize(opts.room.size),
      }
    : null;
  const slots: Record<string, Slot> = {};
  if (!room) {
    preset.slots.slice(0, LIMITS.slotsMax).forEach((p, idx) => {
      const sid = `s${idx + 1}`;
      slots[sid] = {
        id: sid,
        idx,
        tag: clean(p.tag, LIMITS.tagMax) || `Spot ${idx + 1}`,
        reservedGuild: null,
      };
    });
    if (!Object.keys(slots).length)
      slots.s1 = {id: 's1', idx: 0, tag: 'Spot 1', reservedGuild: null};
  }
  const settings: QueueSettings = {
    world: opts.world,
    channel: opts.channel,
    mapId: preset.id,
    mapName: preset.name,
    note: clean(opts.note ?? '', LIMITS.noteMax),
    graceSec: opts.graceSec ?? 180,
    autoCall: room ? false : opts.autoCall !== false,
    autoSeat: true,
    ...(room ? {room} : {}),
  };
  const leaderEntry = blankEntry(`u:${leader.userId}`, leader, now, 0);
  leaderEntry.state = 'party';
  leaderEntry.slotId = room || opts.leaderTakesSpot === false ? null : 's1';
  leaderEntry.seatedAt = now;
  const s: QueueState = {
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
      !room && opts.leaderInParty === false
        ? {}
        : {[leaderEntry.id]: leaderEntry},
    log: {},
    logSeq: 0,
    ping: null,
    createdAt: now,
    updatedAt: now,
  };
  log(
    s,
    now,
    room
      ? `${leader.ign} opened the room “${room.name}” on Ch ${opts.channel}`
      : `${leader.ign} opened the queue on Ch ${opts.channel}`,
  );
  return s;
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
  s: QueueState,
  now: number,
  holder: Entry | undefined,
  cover: Entry | undefined,
  by: string,
) {
  if (holder?.away) {
    const slotId = holder.away.slotId;
    delete holder.away;
    if (s.slots[slotId] && (!cover || cover.slotId === slotId))
      holder.slotId = slotId;
  }
  if (cover?.covering) {
    const fromLine = cover.covering.fromLine;
    delete cover.covering;
    if (fromLine) {
      // Back to the front of the line, where they were.
      const first = waitingLine(s)[0];
      cover.state = 'waiting';
      cover.slotId = null;
      cover.seatedAt = null;
      cover.calledAt = null;
      cover.calledSlot = null;
      cover.order = first ? first.order - 1 : 1;
    } else delete s.entries[cover.id];
  }
  if (holder)
    log(
      s,
      now,
      `${by} ended the cover: ${holder.ign} is back${cover ? ` (${cover.ign} covered)` : ''}`,
    );
}

/** After any change: a cover whose partner left ends cleanly (the away player gets the spot back if it's free). */
function fixCovers(s: QueueState) {
  for (const e of Object.values(s.entries)) {
    if (e.away) {
      const c = s.entries[e.away.coverId];
      if (!c || c.slotId !== e.away.slotId || !c.covering) {
        const slotId = e.away.slotId;
        delete e.away;
        if (s.slots[slotId] && !slotHolder(s, slotId) && e.state === 'party')
          e.slotId = slotId;
      }
    }
    if (e.covering) {
      const h = s.entries[e.covering.forId];
      if (!h || !h.away || h.away.coverId !== e.id || e.state !== 'party')
        delete e.covering;
    }
  }
  // Nobody is left "in the party" with no spot by accident (e.g. their cover left and the spot
  // was refilled): only the leader and co-leaders sit in the party without a spot. Anyone else
  // goes back to the front of the line, so they show up and keep their turn.
  if (s.settings.room) return; // a room has no spots: everyone inside is "in the party"
  for (const e of Object.values(s.entries)) {
    if (
      e.state !== 'party' ||
      e.slotId ||
      e.away ||
      e.colead ||
      e.random ||
      e.userId === s.leaderId
    )
      continue;
    if (e.userId && s.coLeads?.[e.userId]) continue;
    const first = waitingLine(s)[0];
    e.state = 'waiting';
    e.seatedAt = null;
    e.calledAt = null;
    e.calledSlot = null;
    e.ack = false;
    e.order = first ? first.order - 1 : 1;
    log(
      s,
      s.updatedAt,
      `${e.ign} had no spot in the party: back at the front of the line`,
    );
  }
}

/** Actions only the leader (not a co-leader) can take. */
const OWNER_ONLY = new Set<Action['a']>(['transfer_leader', 'set_colead']);

/** Is this user a co-leader of the queue? */
export const isCoLeader = (s: QueueState, userId: string): boolean =>
  !!s.coLeads?.[userId] || !!entryOfUser(s, userId)?.colead;

/** Learn how long people really train here: each queue player who leaves a spot after 10+ minutes counts. */
function noteSessions(prev: QueueState, s: QueueState, now: number) {
  for (const p of Object.values(prev.entries)) {
    if (
      p.state !== 'party' ||
      !p.slotId ||
      !p.seatedAt ||
      p.fill ||
      p.covering ||
      !p.userId
    )
      continue;
    const n = s.entries[p.id];
    if (n && n.state === 'party' && n.seatedAt === p.seatedAt) continue; // still training
    const min = (now - p.seatedAt) / 60_000;
    if (min < 10 || min > 24 * 60) continue;
    const k = Math.min((s.sessions?.n ?? 0) + 1, 10);
    const avg = s.sessions
      ? s.sessions.avgMin + (min - s.sessions.avgMin) / k
      : min;
    s.sessions = {n: (s.sessions?.n ?? 0) + 1, avgMin: Math.round(avg)};
  }
}

export function apply(
  prev: QueueState,
  actor: Actor,
  act: Action,
  ctx: EngineCtx,
): Result {
  const now = ctx.now;
  const isOwner = actor.userId === prev.leaderId;
  // Co-leaders share the leader's controls, except the ones only the leader has.
  const isLeader = isOwner || isCoLeader(prev, actor.userId);
  if (LEADER_ONLY.has(act.a) && !isLeader) return fail('not_leader');
  if (OWNER_ONLY.has(act.a) && !isOwner) return fail('not_leader');
  if (act.a === 'set_status' && act.status === 'closed' && !isOwner)
    return fail('not_leader');
  if (act.a === 'add_member' && act.colead && !isOwner)
    return fail('not_leader');
  if (prev.status === 'closed') return fail('closed');

  const s: QueueState = structuredClone(prev);
  // Drop an expired ping as part of any change.
  if (s.ping && s.ping.expiresAt <= now) s.ping = null;
  const effects: Effect[] = [];
  // Who did it, for the log and notices: the leader, or the co-leader acting.
  const lIgn = isOwner || !actor.profile ? leaderIgnOf(s) : actor.profile.ign;
  const ent = (id: string) => s.entries[id];

  switch (act.a) {
    case 'join': {
      if (s.status !== 'open') return fail('not_open');
      if (!actor.profile) return fail('no_profile');
      if (entryOfUser(s, actor.userId)) return fail('already_in');
      if (s.settings.room) {
        // A room: walk straight in, if there's space.
        const size = s.settings.room.size;
        if (size && hereInRoom(s).length >= size) return fail('room_full');
        if (ignInUse(s, actor.profile.ign)) return fail('ign_taken');
        const e = blankEntry(
          `u:${actor.userId}`,
          actor.profile,
          now,
          lastOrder(s) + 1,
        );
        e.state = 'party';
        e.seatedAt = now;
        s.entries[e.id] = e;
        log(s, now, `${e.ign} joined the room`);
        break;
      }
      // The leader added this player by hand (or it's them on another account): joining claims that entry, keeping its place.
      const mine =
        handAddedEntry(s, actor.profile.ign) ??
        sameIgnEntry(s, actor.profile.ign, actor.userId);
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
        const w = canonType(s, act.want);
        if (w !== undefined && mine.state === 'waiting') mine.want = w;
        log(s, now, `${mine.ign} claimed their place`);
        autoCall(s, now, effects);
        break;
      }
      if (ignInUse(s, actor.profile.ign)) return fail('ign_taken');
      const want = canonType(s, act.want);
      if (want === undefined) return fail('bad_input');
      const e = blankEntry(
        `u:${actor.userId}`,
        actor.profile,
        now,
        lastOrder(s) + 1,
      );
      e.want = want;
      const tm = act.trainingMin;
      if (tm != null) {
        if (!Number.isInteger(tm) || tm < 1 || tm > LIMITS.trainingMaxMin)
          return fail('bad_input');
        e.trainingMin = tm;
      }
      s.entries[e.id] = e;
      log(
        s,
        now,
        want === LEAD_WANT
          ? `${e.ign} queued to lead (no spot)`
          : `${e.ign} joined the line${want ? ` for ${want}` : ''}`,
      );
      autoCall(s, now, effects);
      break;
    }

    case 'set_want': {
      const e = entryOfUser(s, actor.userId);
      if (!e) return fail('not_in');
      if (e.state !== 'waiting') return fail('bad_input');
      const want = canonType(s, act.want);
      if (want === undefined) return fail('bad_input');
      e.want = want;
      log(s, now, `${e.ign} is now waiting for ${want ?? 'any spot'}`);
      break;
    }

    case 'leave': {
      const e = entryOfUser(s, actor.userId);
      if (!e) return fail('not_in');
      if (s.settings.room) {
        delete s.entries[e.id];
        if (s.coLeads?.[actor.userId]) {
          const rest = {...s.coLeads};
          delete rest[actor.userId];
          s.coLeads = rest;
        }
        const why = act.away ? ` after ${act.away} min away` : '';
        if (act.away)
          effects.push({
            e: 'notify',
            userIds: [actor.userId],
            note: {
              k: 'removed',
              queueId: s.id,
              mapName: s.settings.mapName,
              channel: s.settings.channel,
              room: s.settings.room.name,
              away: act.away,
            },
          });
        if (isOwner) {
          // The host left: whoever has been inside longest and is here takes over (someone away
          // only if nobody's here); an empty room closes.
          const next =
            insideRoom(s).find(x => x.userId && !x.awayAt) ??
            insideRoom(s).find(x => x.userId);
          if (next) {
            s.leaderId = next.userId!;
            s.leaderIgn = next.ign;
            log(
              s,
              now,
              `${e.ign} left the room${why}; ${next.ign} is the host now`,
            );
          } else {
            s.status = 'closed';
            log(s, now, `${e.ign} left${why} and the room closed`);
          }
        } else log(s, now, `${e.ign} left the room${why}`);
        break;
      }
      if (isOwner) return fail('leader_cannot_leave');
      delete s.entries[e.id];
      log(
        s,
        now,
        e.state === 'party'
          ? `${e.ign} left the party`
          : `${e.ign} left the line`,
      );
      autoCall(s, now, effects);
      break;
    }

    case 'colead_quit': {
      // A co-leader leaves the queue for good: stops co-leading and leaves the party or line.
      // (Plain "leave" / I'm done keeps a co-leader running the queue from outside the party.)
      if (isOwner) return fail('leader_cannot_leave');
      if (!isCoLeader(s, actor.userId)) return fail('not_in');
      const e = entryOfUser(s, actor.userId);
      const ign = s.coLeads?.[actor.userId] ?? e?.ign ?? 'A co-leader';
      const rest = {...(s.coLeads ?? {})};
      delete rest[actor.userId];
      s.coLeads = rest;
      if (e) delete s.entries[e.id];
      log(s, now, `${ign} stopped co-leading and left the queue`);
      autoCall(s, now, effects);
      break;
    }

    case 'extend': {
      // A player in the party: "Still training" adds time to their plan (from now, if it already ran out).
      const e = entryOfUser(s, actor.userId);
      if (!e || e.state !== 'party' || !e.seatedAt) return fail('not_in');
      const add = Math.floor(Number(act.minutes));
      if (!(add >= 1 && add <= LIMITS.trainingMaxMin)) return fail('bad_input');
      const sofar = Math.ceil((now - e.seatedAt) / 60_000);
      e.trainingMin = Math.min(
        LIMITS.trainingMaxMin,
        Math.max(e.trainingMin ?? 0, sofar) + add,
      );
      log(s, now, `${e.ign} is staying longer (+${add} min)`);
      break;
    }

    case 'call_next': {
      if (s.status !== 'open' && s.status !== 'paused') return fail('not_open');
      const r = callNext(s, now, act.slotId, undefined, lIgn);
      if (typeof r === 'string') return fail(r);
      effects.push(...calledNote(s, r.called, r.slot, lIgn));
      break;
    }

    case 'ack': {
      const e = entryOfUser(s, actor.userId);
      if (!e) return fail('not_in');
      if (e.state !== 'called') return fail('not_called');
      e.ack = true;
      log(s, now, `${e.ign} is on the way`);
      // Auto-seat: "On my way" takes the spot straight away (if it's still free for them).
      if (s.settings.autoSeat && e.calledSlot) {
        const holder = slotHolder(s, e.calledSlot);
        if (!holder || holder.id === e.id) {
          const tag = s.slots[e.calledSlot]?.tag ?? '';
          e.state = 'party';
          e.slotId = e.calledSlot;
          e.seatedAt = now;
          e.calledSlot = null;
          e.onWayAt = now;
          log(s, now, `${e.ign} was seated in ${tag} (auto-seat)`);
        }
      }
      break;
    }

    case 'seat': {
      const e = ent(act.entryId);
      if (!e) return fail('bad_entry');
      // A waiting player can be seated straight from the line (dragged onto an open spot).
      const direct = e.state === 'waiting';
      if (e.state !== 'called' && !direct) return fail('not_called');
      if (direct && !act.slotId) return fail('bad_slot');
      const slotId = act.slotId ?? e.calledSlot;
      const slot = slotId ? s.slots[slotId] : undefined;
      if (!slot) return fail('bad_slot');
      const holder = slotHolder(s, slot.id);
      if (holder && holder.id !== e.id) return fail('slot_taken');
      if (direct && !freeSlots(s).some(x => x.id === slot.id))
        return fail('slot_taken');
      e.state = 'party';
      e.slotId = slot.id;
      e.seatedAt = now;
      e.calledSlot = null;
      if (direct) {
        // Tell them, like a call, so they know to head over.
        e.calledAt = now;
        effects.push(...calledNote(s, e, slot, lIgn));
        log(
          s,
          now,
          `${lIgn} seated ${e.ign} in ${slot.tag} straight from the line`,
        );
        break;
      }
      log(
        s,
        now,
        `${lIgn} seated ${e.ign} in ${slot.tag}${e.fill ? ' (fill)' : ''}`,
      );
      break;
    }

    case 'leader_spot': {
      // Any leader can move themselves or another leader/co-leader between spots and "in the party, no spot".
      const uid = act.userId ?? s.leaderId;
      if (uid !== s.leaderId && !isCoLeader(s, uid)) return fail('bad_input');
      const lead = entryOfUser(s, uid);
      if (!lead || lead.state !== 'party') return fail('not_party');
      if (act.slotId === null) {
        if (!lead.slotId) break;
        const tag = s.slots[lead.slotId]?.tag ?? 'their spot';
        lead.slotId = null;
        log(s, now, `${lead.ign} stepped out of ${tag} and stays in the party`);
        autoCall(s, now, effects);
        break;
      }
      const to = s.slots[act.slotId];
      if (!to) return fail('bad_slot');
      if (lead.slotId === to.id) break;
      if (slotHolder(s, to.id)) return fail('slot_taken');
      lead.slotId = to.id;
      log(s, now, `${lead.ign} took ${to.tag}`);
      break;
    }

    case 'reserve': {
      const slot = s.slots[act.slotId];
      if (!slot) return fail('bad_slot');
      const g = clean(act.guild ?? '', LIMITS.guildMax) || null;
      if ((slot.reservedGuild ?? null) === g) break;
      slot.reservedGuild = g;
      log(
        s,
        now,
        g
          ? `${lIgn} reserved ${slot.tag} for ${g} (they get called first)`
          : `${lIgn} removed the guild reserve from ${slot.tag}`,
      );
      autoCall(s, now, effects);
      break;
    }

    case 'seat_random': {
      const slot = s.slots[act.slotId];
      if (!slot) return fail('bad_slot');
      if (slotHolder(s, slot.id)) return fail('slot_taken');
      const taken = new Set(
        Object.values(s.entries)
          .filter(x => x.random)
          .map(x => x.ign),
      );
      let n = 1;
      while (taken.has(n === 1 ? 'Random' : `Random ${n}`)) n++;
      const ign = n === 1 ? 'Random' : `Random ${n}`;
      const e = blankEntry(
        `h:${ctx.newId()}`,
        {userId: null, ign, guild: null},
        now,
        0,
      );
      e.state = 'party';
      e.slotId = slot.id;
      e.seatedAt = now;
      e.addedBy = actor.userId;
      e.random = true;
      s.entries[e.id] = e;
      if (s.ping && s.ping.slotId === slot.id) s.ping = null;
      log(s, now, `${lIgn} marked ${slot.tag} as taken by a random`);
      break;
    }

    case 'move_slot': {
      const e = ent(act.entryId);
      if (!e) return fail('bad_entry');
      if (e.state !== 'party' || !e.slotId) return fail('not_party');
      const to = s.slots[act.slotId];
      if (!to) return fail('bad_slot');
      if (to.id === e.slotId) break;
      const from = s.slots[e.slotId];
      const other = slotHolder(s, to.id);
      if (other && other.state !== 'party') return fail('slot_taken'); // someone is on the way there
      if (other) {
        other.slotId = e.slotId;
        log(
          s,
          now,
          `${lIgn} swapped ${e.ign} (${to.tag}) and ${other.ign} (${from?.tag ?? ''})`,
        );
      } else {
        log(s, now, `${lIgn} moved ${e.ign} to ${to.tag}`);
      }
      e.slotId = to.id;
      break;
    }

    case 'no_show': {
      const e = ent(act.entryId);
      if (!e) return fail('bad_entry');
      // Auto-seated on "On my way" but never arrived: still a no-show for a few minutes.
      const onWay =
        e.state === 'party' &&
        !!e.onWayAt &&
        now - e.onWayAt < ON_WAY_MS &&
        !!e.slotId;
      if (e.state !== 'called' && !onWay) return fail('not_called');
      const slotId = onWay ? e.slotId : e.calledSlot;
      if (onWay) {
        e.slotId = null;
        e.seatedAt = null;
        e.onWayAt = undefined;
      }
      const wasFill = e.fill && e.fillOrigin === 'subscribers';
      // A no-show is taken out of the queue (they can rejoin any time); the next player is called.
      delete s.entries[e.id];
      log(
        s,
        now,
        wasFill
          ? `${e.ign} didn’t show for the fill`
          : `${e.ign} didn’t show and was taken out of the line`,
      );
      if (e.userId && !wasFill)
        effects.push({
          e: 'notify',
          userIds: [e.userId],
          note: {
            k: 'removed',
            queueId: s.id,
            mapName: s.settings.mapName,
            channel: s.settings.channel,
            ...(s.settings.room ? {room: s.settings.room.name} : {}),
            noShow: true,
          },
        });
      const r = callNext(s, now, slotId ?? undefined, e.id, lIgn);
      if (typeof r !== 'string')
        effects.push(...calledNote(s, r.called, r.slot, lIgn));
      break;
    }

    case 'nudge': {
      const e = ent(act.entryId);
      if (!e) return fail('bad_entry');
      if (!e.userId) return fail('no_account');
      if (e.nudgedAt && now - e.nudgedAt < 30_000) return fail('rate_limited');
      e.nudgedAt = now;
      log(s, now, `${lIgn} pinged ${e.ign}`);
      const pos =
        e.state === 'waiting'
          ? waitingLine(s).findIndex(x => x.id === e.id) + 1
          : null;
      const called =
        e.state === 'called' && e.calledSlot
          ? (s.slots[e.calledSlot]?.tag ?? null)
          : null;
      effects.push({
        e: 'notify',
        userIds: [e.userId],
        note: {
          k: 'nudge',
          queueId: s.id,
          mapName: s.settings.mapName,
          channel: s.settings.channel,
          leaderIgn: lIgn,
          pos,
          called,
        },
      });
      break;
    }

    case 'remove': {
      const e = ent(act.entryId);
      if (!e) return fail('bad_entry');
      if (e.userId === s.leaderId) return fail('leader_cannot_leave');
      delete s.entries[e.id];
      log(s, now, `${lIgn} removed ${e.ign}`);
      if (e.userId)
        effects.push({
          e: 'notify',
          userIds: [e.userId],
          note: {
            k: 'removed',
            queueId: s.id,
            mapName: s.settings.mapName,
            channel: s.settings.channel,
            ...(s.settings.room ? {room: s.settings.room.name} : {}),
          },
        });
      autoCall(s, now, effects);
      break;
    }

    case 'move': {
      const e = ent(act.entryId);
      if (!e) return fail('bad_entry');
      if (e.state !== 'waiting') return fail('not_waiting');
      const line = waitingLine(s).filter(x => x.id !== e.id);
      const to = Math.max(0, Math.min(line.length, Math.floor(act.toIndex)));
      if (!Number.isFinite(to)) return fail('bad_input');
      const before = line[to - 1];
      const after = line[to];
      e.order =
        before && after
          ? (before.order + after.order) / 2
          : before
            ? before.order + 1
            : after
              ? after.order - 1
              : e.order;
      log(s, now, `${lIgn} moved ${e.ign} to #${to + 1}`);
      break;
    }

    case 'add_player': {
      const ign = clean(act.ign, LIMITS.ignMax);
      if (!IGN_RE.test(ign)) return fail('bad_input');
      if (ignInUse(s, ign)) return fail('ign_taken');
      const guild = clean(act.guild ?? '', LIMITS.guildMax) || null;
      const spot = act.slotId ? spotCheck(s, act.slotId, guild, ctx) : null;
      if (typeof spot === 'string') return fail(spot);
      const want = canonType(s, act.want);
      if (want === undefined) return fail('bad_input');
      const e = blankEntry(
        `h:${ctx.newId()}`,
        {userId: null, ign, guild},
        now,
        lastOrder(s) + 1,
      );
      e.want = want;
      e.addedBy = actor.userId;
      s.entries[e.id] = e;
      if (spot) {
        seatNow(e, spot, now);
        log(s, now, `${lIgn} added ${ign} by hand to the party in ${spot.tag}`);
      } else log(s, now, `${lIgn} added ${ign} by hand`);
      break;
    }

    case 'add_member': {
      const p = ctx.memberProfile;
      if (!p || p.userId !== act.userId) return fail('no_player');
      if (act.colead && act.outOfParty) {
        // A co-leader who runs the queue from outside the party.
        if (p.userId === s.leaderId) return fail('bad_input');
        s.coLeads = {...(s.coLeads ?? {}), [p.userId]: p.ign};
        log(s, now, `${lIgn} made ${p.ign} a co-leader (not in the party)`);
        effects.push({
          e: 'notify',
          userIds: [p.userId],
          note: {
            k: 'added',
            queueId: s.id,
            mapName: s.settings.mapName,
            channel: s.settings.channel,
            leaderIgn: lIgn,
            colead: true,
          },
        });
        break;
      }
      if (entryOfUser(s, p.userId)) return fail('player_in');
      const pinfo = {userId: p.userId, ign: p.ign, guild: p.guild};
      // Already added by hand under the same IGN: link that entry to their account, keeping its place.
      const hand = handAddedEntry(s, p.ign);
      const spot = act.slotId
        ? spotCheck(s, act.slotId, p.guild, ctx, hand?.id)
        : null;
      if (typeof spot === 'string') return fail(spot);
      let e: Entry;
      if (hand) {
        Object.assign(hand, pinfo);
        e = hand;
        log(s, now, `${lIgn} linked ${p.ign} to their account`);
      } else {
        if (ignInUse(s, p.ign)) return fail('ign_taken');
        e = blankEntry(`u:${p.userId}`, pinfo, now, lastOrder(s) + 1);
        e.addedBy = actor.userId;
        const want = canonType(s, act.want);
        if (want === undefined) return fail('bad_input');
        e.want = want;
        s.entries[e.id] = e;
        if (!spot) log(s, now, `${lIgn} added ${p.ign} to the line`);
      }
      if (act.colead) {
        // A co-leader: in the party without taking a spot (so the party can be one bigger).
        s.coLeads = {...(s.coLeads ?? {}), [p.userId]: p.ign};
        if (e.state !== 'party') {
          e.state = 'party';
          e.slotId = spot ? spot.id : null;
          e.seatedAt = now;
          e.calledSlot = null;
        }
        log(s, now, `${lIgn} made ${p.ign} a co-leader`);
        effects.push({
          e: 'notify',
          userIds: [p.userId],
          note: {
            k: 'added',
            queueId: s.id,
            mapName: s.settings.mapName,
            channel: s.settings.channel,
            leaderIgn: lIgn,
            colead: true,
          },
        });
        break;
      }
      if (spot && e.state !== 'party') {
        seatNow(e, spot, now);
        log(s, now, `${lIgn} added ${p.ign} to the party in ${spot.tag}`);
        effects.push(...calledNote(s, e, spot, lIgn)); // "You're up", so they head over
      } else {
        effects.push({
          e: 'notify',
          userIds: [p.userId],
          note: {
            k: 'added',
            queueId: s.id,
            mapName: s.settings.mapName,
            channel: s.settings.channel,
            leaderIgn: lIgn,
          },
        });
      }
      break;
    }

    case 'set_status': {
      if (!['open', 'paused', 'closed'].includes(act.status))
        return fail('bad_input');
      if (act.status === s.status) break;
      s.status = act.status;
      log(
        s,
        now,
        act.status === 'closed'
          ? `${lIgn} closed the queue`
          : act.status === 'paused'
            ? `${lIgn} paused the queue`
            : `${lIgn} reopened the queue`,
      );
      if (act.status === 'closed') {
        s.ping = null;
        effects.push({
          e: 'notify',
          userIds: pubUserIds(s, actor.userId),
          note: {
            k: 'closed',
            queueId: s.id,
            mapName: s.settings.mapName,
            channel: s.settings.channel,
            ...(s.settings.room ? {room: s.settings.room.name} : {}),
          },
        });
      }
      if (act.status === 'open') autoCall(s, now, effects);
      break;
    }

    case 'update': {
      const st = s.settings;
      if (act.channel !== undefined) {
        const ch = Math.floor(Number(act.channel));
        if (!(ch >= 1 && ch <= LIMITS.channelMax)) return fail('bad_input');
        if (ch !== st.channel) {
          st.channel = ch;
          log(s, now, `${lIgn} moved the queue to Ch ${ch}`);
          effects.push({
            e: 'notify',
            userIds: pubUserIds(s, actor.userId),
            note: {
              k: 'channel',
              queueId: s.id,
              mapName: st.mapName,
              channel: ch,
            },
          });
        }
      }
      if (act.graceSec !== undefined) {
        const g = Math.floor(Number(act.graceSec));
        if (!(g >= LIMITS.graceMinSec && g <= LIMITS.graceMaxSec))
          return fail('bad_input');
        st.graceSec = g;
      }
      if (act.note !== undefined) st.note = clean(act.note, LIMITS.noteMax);
      if (act.autoCall !== undefined) st.autoCall = !!act.autoCall;
      if (act.autoSeat !== undefined) st.autoSeat = !!act.autoSeat;
      if (act.slots !== undefined) {
        if (
          !Array.isArray(act.slots) ||
          act.slots.length < 1 ||
          act.slots.length > LIMITS.slotsMax
        )
          return fail('bad_input');
        const next: Record<string, Slot> = {};
        let k = Object.keys(s.slots).reduce(
          (m, id) => Math.max(m, Number(id.slice(1)) || 0),
          0,
        );
        act.slots.forEach((x, idx) => {
          const id = x.id && s.slots[x.id] && !next[x.id] ? x.id : `s${++k}`;
          next[id] = {
            id,
            idx,
            tag: clean(x.tag, LIMITS.tagMax) || `Spot ${idx + 1}`,
            reservedGuild:
              clean(x.reservedGuild ?? '', LIMITS.guildMax) || null,
          };
        });
        for (const old of Object.keys(s.slots))
          if (!next[old] && slotHolder(s, old)) return fail('slot_held');
        if (s.ping && !next[s.ping.slotId]) s.ping = null;
        s.slots = next;
      }
      if (Object.keys(act).some(k => k !== 'a' && k !== 'channel'))
        log(s, now, `${lIgn} changed the queue settings`);
      autoCall(s, now, effects);
      break;
    }

    case 'transfer_leader': {
      const e = ent(act.entryId);
      if (!e) return fail('bad_entry');
      if (e.state !== 'party') return fail('not_party');
      if (!e.userId) return fail('no_account');
      if (e.userId === s.leaderId) break;
      s.leaderId = e.userId;
      s.leaderIgn = e.ign;
      if (s.coLeads?.[e.userId]) {
        const rest = {...s.coLeads};
        delete rest[e.userId];
        s.coLeads = rest;
      }
      log(
        s,
        now,
        s.settings.room
          ? `${lIgn} made ${e.ign} the host`
          : `${lIgn} handed leadership to ${e.ign}`,
      );
      break;
    }

    case 'room_update': {
      const r = s.settings.room;
      if (!r) return fail('bad_input');
      const next = {...r};
      if (act.name !== undefined) {
        const n = clean(act.name, LIMITS.roomNameMax);
        if (!n) return fail('bad_input');
        next.name = n;
      }
      if (act.size !== undefined) {
        next.size = roomSize(act.size);
        if (next.size && next.size < hereInRoom(s).length)
          return fail('room_too_small');
      }
      if (act.awayMin !== undefined) {
        if (!AWAY_CHOICES.includes(act.awayMin)) return fail('bad_input');
        next.awayMin = act.awayMin;
      }
      if (act.mapId !== undefined) {
        const m = act.mapId ? mapById(act.mapId) : null;
        if (act.mapId && !m) return fail('bad_input');
        s.settings = {
          ...s.settings,
          mapId: m?.id ?? '',
          mapName: m?.name ?? '',
        };
      }
      s.settings = {...s.settings, room: next};
      log(
        s,
        now,
        act.mapId !== undefined
          ? s.settings.mapName
            ? `${lIgn} set the map to ${s.settings.mapName}`
            : `${lIgn} cleared the map`
          : next.name !== r.name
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
      if (actor.userId !== ROOM_SELF || !s.settings.room)
        return fail('not_leader');
      const e = ent(act.entryId);
      if (!e || e.state !== 'party') return fail('bad_entry');
      if (act.since === null) delete e.awayAt;
      else e.awayAt = act.since;
      break;
    }

    case 'set_colead': {
      // By entry (someone in the queue) or by user id (a co-leader outside the party).
      const e = act.entryId ? ent(act.entryId) : undefined;
      if (act.entryId && !e) return fail('bad_entry');
      const uid = e ? e.userId : (act.userId ?? null);
      if (!uid) return fail('no_account');
      if (uid === s.leaderId) return fail('bad_input');
      const ign = e?.ign ?? s.coLeads?.[uid];
      if (!ign) return fail('bad_entry');
      if (act.on) {
        if (isCoLeader(s, uid)) break;
        s.coLeads = {...(s.coLeads ?? {}), [uid]: ign};
        // Waiting or called: they join the party without a spot.
        if (e && e.state !== 'party') {
          e.state = 'party';
          e.slotId = null;
          e.seatedAt = now;
          e.calledSlot = null;
          e.calledAt = null;
        }
        log(s, now, `${lIgn} made ${ign} a co-leader`);
        effects.push({
          e: 'notify',
          userIds: [uid],
          note: {
            k: 'added',
            queueId: s.id,
            mapName: s.settings.mapName,
            channel: s.settings.channel,
            leaderIgn: lIgn,
            colead: true,
          },
        });
      } else {
        if (!isCoLeader(s, uid)) break;
        const rest = {...(s.coLeads ?? {})};
        delete rest[uid];
        s.coLeads = rest;
        if (e) delete e.colead;
        if (e && e.state === 'party' && !e.slotId && !e.away) {
          // They were in the party without a spot, which only leaders can do: back to the front of the line.
          const first = waitingLine(s)[0];
          e.state = 'waiting';
          e.seatedAt = null;
          e.calledAt = null;
          e.calledSlot = null;
          e.ack = false;
          e.order = first ? first.order - 1 : 1;
          log(
            s,
            now,
            `${ign} is no longer a co-leader: back at the front of the line`,
          );
        } else log(s, now, `${ign} is no longer a co-leader`);
      }
      break;
    }

    case 'leader_party': {
      const uid = act.userId;
      const isLead = uid === s.leaderId;
      if (!isLead && !isCoLeader(s, uid)) return fail('bad_input');
      const e = entryOfUser(s, uid);
      const ign = e?.ign ?? (isLead ? s.leaderIgn : s.coLeads?.[uid]) ?? '';
      if (act.inParty) {
        if (e) {
          if (e.state === 'party') break;
          e.state = 'party';
          e.slotId = null;
          e.seatedAt = now;
          e.calledSlot = null;
          e.calledAt = null;
        } else {
          const guild =
            uid === actor.userId ? (actor.profile?.guild ?? null) : null;
          const n = blankEntry(`u:${uid}`, {userId: uid, ign, guild}, now, 0);
          n.state = 'party';
          n.seatedAt = now;
          s.entries[n.id] = n;
        }
        log(s, now, `${ign} joined the party (no spot)`);
      } else {
        if (!e) break;
        if (isLead) s.leaderIgn = e.ign;
        else s.coLeads = {...(s.coLeads ?? {}), [uid]: e.ign};
        delete s.entries[e.id];
        log(s, now, `${ign} is out of the party and keeps running the queue`);
        autoCall(s, now, effects);
      }
      break;
    }

    case 'cover_start': {
      const holder = ent(act.entryId);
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
      const slot = s.slots[holder.slotId];
      const until = now + minutes * 60_000;
      let cover: Entry;
      if (act.fromEntryId) {
        const c = ent(act.fromEntryId);
        if (!c || c.state !== 'waiting') return fail('bad_entry');
        cover = c;
        cover.covering = {forId: holder.id, until, fromLine: true};
      } else {
        const ign = clean(act.ign ?? '', LIMITS.ignMax);
        if (!IGN_RE.test(ign)) return fail('bad_input');
        if (ignInUse(s, ign)) return fail('ign_taken');
        cover = blankEntry(
          `h:${ctx.newId()}`,
          {userId: null, ign, guild: null},
          now,
          0,
        );
        cover.addedBy = actor.userId;
        cover.covering = {forId: holder.id, until};
        s.entries[cover.id] = cover;
      }
      holder.away = {slotId: slot.id, until, coverId: cover.id};
      holder.slotId = null;
      cover.state = 'party';
      cover.slotId = slot.id;
      cover.seatedAt = now;
      cover.calledAt = now;
      cover.calledSlot = null;
      log(
        s,
        now,
        `${lIgn}: ${cover.ign} covers ${slot.tag} for ${holder.ign} (${minutes} min)`,
      );
      if (cover.userId) effects.push(...calledNote(s, cover, slot, lIgn));
      break;
    }

    case 'swap': {
      const out = ent(act.outEntryId);
      const inn = ent(act.inEntryId);
      if (!out || !inn || out.id === inn.id) return fail('bad_entry');
      if (out.state !== 'party' || !out.slotId) return fail('not_party');
      if (out.userId === s.leaderId) return fail('leader_cannot_leave');
      if (inn.state !== 'waiting' && inn.state !== 'called')
        return fail('bad_entry');
      const slot = s.slots[out.slotId];
      delete s.entries[out.id];
      inn.state = 'party';
      inn.slotId = slot.id;
      inn.seatedAt = now;
      inn.calledAt = now;
      inn.calledSlot = null;
      inn.ack = false;
      log(
        s,
        now,
        `${lIgn} swapped ${out.ign} out for ${inn.ign} in ${slot.tag}`,
      );
      effects.push(...calledNote(s, inn, slot, lIgn));
      break;
    }

    case 'set_training': {
      const e = ent(act.entryId);
      if (!e) return fail('bad_entry');
      if (act.minutes === null) {
        e.trainingMin = null;
        log(s, now, `${lIgn} cleared ${e.ign}'s training time`);
        break;
      }
      const m = Math.floor(Number(act.minutes));
      if (!(m >= 1 && m <= LIMITS.trainingMaxMin)) return fail('bad_input');
      const before = e.trainingMin;
      e.trainingMin = m;
      log(
        s,
        now,
        before
          ? `${lIgn} changed ${e.ign}'s training time to ${m} min`
          : `${lIgn} set ${e.ign}'s training time to ${m} min`,
      );
      break;
    }

    case 'cover_end': {
      const e = ent(act.entryId);
      if (!e) return fail('bad_entry');
      const holder = e.away
        ? e
        : e.covering
          ? ent(e.covering.forId)
          : undefined;
      const cover = e.covering ? e : e.away ? ent(e.away.coverId) : undefined;
      if (!holder && !cover) return fail('bad_input');
      endCover(s, now, holder, cover, lIgn);
      break;
    }

    case 'ping_fill': {
      const slot = s.slots[act.slotId];
      if (!slot) return fail('bad_slot');
      if (slotHolder(s, slot.id)) return fail('slot_taken');
      if (!['line', 'subscribers', 'both'].includes(act.audience))
        return fail('bad_input');
      const ping = {
        id: ctx.newId(),
        slotId: slot.id,
        audience: act.audience,
        sentAt: now,
        expiresAt: now + LIMITS.pingTtlMs,
      };
      s.ping = ping;
      const who =
        act.audience === 'both'
          ? 'the line and subscribers'
          : act.audience === 'line'
            ? 'the line'
            : 'subscribers';
      log(s, now, `${lIgn} pinged ${who} to fill ${slot.tag}`);
      // Only people in line who'd take this kind of spot are pinged.
      const lineUserIds =
        act.audience === 'subscribers'
          ? []
          : waitingLine(s)
              .filter(e => wantsSlot(e, slot))
              .map(e => e.userId)
              .filter((u): u is string => !!u);
      effects.push({
        e: 'fill_ping',
        audience: act.audience,
        lineUserIds,
        note: {
          k: 'fill_ping',
          queueId: s.id,
          pingId: ping.id,
          mapName: s.settings.mapName,
          channel: s.settings.channel,
          slotTag: slot.tag,
          expiresAt: ping.expiresAt,
          leaderIgn: lIgn,
        },
      });
      break;
    }

    case 'cancel_ping': {
      if (!s.ping) return fail('no_ping');
      const id = s.ping.id;
      s.ping = null;
      effects.push({
        e: 'notify',
        userIds: [],
        note: {k: 'ping_over', queueId: s.id, pingId: id},
      });
      break;
    }

    case 'accept_fill': {
      const ping = prev.ping;
      if (!ping || ping.id !== act.pingId) return fail('no_ping');
      if (ping.expiresAt <= now) return fail('ping_expired');
      if (slotHolder(s, ping.slotId)) return fail('slot_taken');
      const slot = s.slots[ping.slotId];
      let e = entryOfUser(s, actor.userId);
      if (e) {
        if (
          e.state !== 'waiting' ||
          ping.audience === 'subscribers' ||
          !wantsSlot(e, slot)
        )
          return fail('not_eligible');
        e.fillOrigin = 'line';
      } else {
        if (ping.audience === 'line' || !ctx.isSubscriber)
          return fail('not_eligible');
        if (!actor.profile) return fail('no_profile');
        const old =
          handAddedEntry(s, actor.profile.ign) ??
          sameIgnEntry(s, actor.profile.ign, actor.userId);
        if (old && old.state !== 'waiting') return fail('ign_taken');
        if (old) delete s.entries[old.id]; // the same person: the fill replaces their old line spot
        e = blankEntry(
          `u:${actor.userId}`,
          actor.profile,
          now,
          lastOrder(s) + 1,
        );
        e.fillOrigin = 'subscribers';
        s.entries[e.id] = e;
      }
      e.state = 'called';
      e.calledAt = now;
      e.calledSlot = slot.id;
      e.fill = true;
      e.ack = true; // Accepting is the same as "On my way".
      s.ping = null;
      log(s, now, `${e.ign} took the fill for ${slot.tag}`);
      effects.push(...calledNote(s, e, slot, lIgn));
      effects.push({
        e: 'notify',
        userIds: [],
        note: {k: 'ping_over', queueId: s.id, pingId: ping.id},
      });
      break;
    }

    case 'remove_from_party': {
      const e = ent(act.entryId);
      if (!e) return fail('bad_entry');
      if (e.state !== 'party') return fail('not_party');
      if (e.userId === s.leaderId) return fail('leader_cannot_leave');
      const tag =
        e.slotId && s.slots[e.slotId] ? s.slots[e.slotId].tag : 'their spot';
      if (act.reason === 'swap') {
        toBack(s, e);
        log(s, now, `${lIgn} swapped ${e.ign} out of ${tag}, back of the line`);
      } else if (act.reason === 'done' || act.reason === 'removed') {
        delete s.entries[e.id];
        log(
          s,
          now,
          act.reason === 'done'
            ? `${e.ign} finished in ${tag}`
            : `${lIgn} removed ${e.ign} from the party`,
        );
        if (act.reason === 'removed' && e.userId)
          effects.push({
            e: 'notify',
            userIds: [e.userId],
            note: {
              k: 'removed',
              queueId: s.id,
              mapName: s.settings.mapName,
              channel: s.settings.channel,
              ...(s.settings.room ? {room: s.settings.room.name} : {}),
            },
          });
      } else return fail('bad_input');
      autoCall(s, now, effects);
      break;
    }

    case 'promote_fill': {
      const e = ent(act.entryId);
      if (!e) return fail('bad_entry');
      if (!e.fill) return fail('not_fill');
      e.fill = false;
      e.fillOrigin = null;
      log(s, now, `${lIgn} kept ${e.ign} in the party`);
      break;
    }

    case 'release_fill': {
      const e = ent(act.entryId);
      if (!e) return fail('bad_entry');
      if (!e.fill) return fail('not_fill');
      if (e.fillOrigin === 'subscribers') {
        delete s.entries[e.id];
        log(s, now, `${lIgn} released ${e.ign} (fill)`);
      } else {
        toBack(s, e);
        log(s, now, `${lIgn} released ${e.ign} (fill), back of the line`);
      }
      autoCall(s, now, effects);
      break;
    }

    default:
      // An action this server doesn't know: the app was updated and this connection is older or newer.
      return fail('outdated');
  }

  s.updatedAt = now;
  fixCovers(s);
  noteSessions(prev, s, now);
  return {ok: true, state: s, effects};
}
