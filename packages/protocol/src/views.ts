import {
  slotHolder,
  sortedSlots,
  activePing,
  calledEntries,
  entryOfUser,
  isCoLeader,
  handAddedEntry,
  leaderIgnOf,
  linePosition,
  partyEntries,
  seatedEntries,
  spotTypes,
  waitingLine,
  wantsSlot,
  inSlotGuild,
  insideRoom,
} from './engine';
import type {
  Board,
  Eta,
  MemberView,
  OnStatus,
  PartyMember,
  Presence,
  QueueState,
  QueueSummary,
} from './types';

export interface ViewerCtx {
  userId: string;
  /** The viewer's IGN, to offer a hand-added entry with that name. */
  ign?: string | null;
  /** "Who's training" open on this socket. */
  watchParty: boolean;
  isSubscriber: boolean;
  now: number;
}

/** The party list for "Who's training". */
export function partyList(state: QueueState): Record<string, PartyMember> {
  const out: Record<string, PartyMember> = {};
  for (const entry of partyEntries(state)) {
    out[entry.id] = {
      ign: entry.ign,
      guild: entry.guild,
      slotTag:
        entry.slotId && state.slots[entry.slotId]
          ? state.slots[entry.slotId].tag
          : entry.userId && isCoLeader(state, entry.userId)
            ? 'co-leader'
            : 'in party, no spot',
      seatedAt: entry.seatedAt,
      trainingMin: entry.trainingMin,
      fill: entry.fill,
      leader: entry.userId === state.leaderId,
    };
  }
  for (const entry of calledEntries(state)) {
    out[entry.id] = {
      ign: entry.ign,
      guild: entry.guild,
      slotTag:
        entry.calledSlot && state.slots[entry.calledSlot]
          ? state.slots[entry.calledSlot].tag
          : '',
      seatedAt: null, // on the way
      trainingMin: entry.trainingMin,
      fill: entry.fill,
      leader: false,
    };
  }
  return out;
}

/** When nobody set a training time and the queue has no history yet, assume about this long. */
export const ASSUMED_TRAINING_MIN = 120;
/** Calling someone, them walking over, and the odd no-show: added per hand-over. */
export const HANDOVER_MIN = 3;
/** When someone's time is up but they're still training, assume they leave about this much later. */
export const OVERTIME_MIN = 15;

/** The training time to assume for someone who didn't set one: this queue's real average once known. */
export function assumedMin(s: QueueState): number {
  return s.sessions && s.sessions.n >= 3
    ? s.sessions.avgMin
    : ASSUMED_TRAINING_MIN;
}

/**
 * Estimated time each waiting player gets called: each spot frees when its player's training
 * time is up (this queue's average if unset; a little later if they're running over; a called
 * player's time counts from their arrival). Each hand-over adds a few minutes. Guild members take
 * spots reserved for their guild first; then people take the first free spot they'd accept, in line order.
 */
export function lineEtas(state: QueueState, now: number): Record<string, Eta> {
  const minute = 60_000;
  const guess = assumedMin(state);
  const free = sortedSlots(state).map(slot => {
    const holder = slotHolder(state, slot.id);
    if (!holder) return {sl: slot, at: now, approx: false};
    if (holder.state === 'called') {
      const start = Math.max(now, (holder.calledAt ?? now) + 2 * minute);
      return {
        sl: slot,
        at: start + (holder.trainingMin ?? guess) * minute,
        approx: !holder.trainingMin,
      };
    }
    const away = holder.covering
      ? state.entries[holder.covering.forId]
      : undefined;
    const p = away ?? holder;
    const end = (p.seatedAt ?? now) + (p.trainingMin ?? guess) * minute;
    if (end <= now)
      return {sl: slot, at: now + OVERTIME_MIN * minute, approx: true};
    return {sl: slot, at: end, approx: !p.trainingMin};
  });
  const out: Record<string, Eta> = {};
  const line = waitingLine(state);
  const take = (e: (typeof line)[number], f: (typeof free)[number]) => {
    out[e.id] = {at: Math.ceil(f.at / minute) * minute, approx: f.approx};
    f.at = f.at + (HANDOVER_MIN + (e.trainingMin ?? guess)) * minute;
    f.approx = f.approx || !e.trainingMin;
  };
  // Guild members go first for spots reserved for their guild, then everyone takes the rest in line order.
  const first = new Set<string>();
  for (const entry of line) {
    let best: (typeof free)[number] | null = null;
    for (const freeSlot of free)
      if (
        inSlotGuild(entry, freeSlot.sl) &&
        wantsSlot(entry, freeSlot.sl) &&
        (!best || freeSlot.at < best.at)
      )
        best = freeSlot;
    if (best) {
      first.add(entry.id);
      take(entry, best);
    }
  }
  for (const e of line) {
    if (first.has(e.id)) continue;
    let best: (typeof free)[number] | null = null;
    for (const f of free)
      if (wantsSlot(e, f.sl) && (!best || f.at < best.at)) best = f;
    if (best) take(e, best);
  }
  return out;
}

/** The board everyone in a queue can see, read-only. */
export function boardFor(
  state: QueueState,
  viewer: string,
  now = Date.now(),
  presence?: Presence,
): Board {
  const etas = lineEtas(state, now);
  const sets = presence
    ? {
        ov: new Set(presence.overlay),
        app: new Set(presence.app),
        dc: new Set(presence.discord ?? []),
      }
    : null;
  // Who has what open (not for you, and not for players added by hand).
  const onOf = (userId: string | null): {on?: OnStatus} =>
    !sets || !userId || userId === viewer
      ? {}
      : {
          on: sets.ov.has(userId)
            ? 'overlay'
            : sets.app.has(userId)
              ? 'app'
              : sets.dc.has(userId)
                ? 'discord'
                : 'off',
        };
  const memberOf = (u: string | null) => ({
    ...(u && u === viewer ? {me: true as const} : {}),
    ...onOf(u),
  });
  const slots = sortedSlots(state).map(slot => {
    const holder = slotHolder(state, slot.id);
    const guildReservation = slot.reservedGuild
      ? {guild: slot.reservedGuild}
      : {};
    if (!holder)
      return {id: slot.id, tag: slot.tag, ...guildReservation, who: null};
    const away = holder.covering
      ? state.entries[holder.covering.forId]
      : undefined;
    return {
      id: slot.id,
      tag: slot.tag,
      ...guildReservation,
      who: {
        eid: holder.id,
        ign: holder.ign,
        guild: holder.guild,
        ...memberOf(holder.userId),
        state:
          holder.state === 'called' ? ('called' as const) : ('party' as const),
        since: holder.state === 'called' ? holder.calledAt : holder.seatedAt,
        ...(holder.userId === state.leaderId ? {leader: true as const} : {}),
        ...(holder.userId && isCoLeader(state, holder.userId)
          ? {colead: true as const}
          : {}),
        ...(holder.fill ? {fill: true as const} : {}),
        ...(!holder.userId ? {hand: true as const} : {}),
        ...(holder.covering
          ? {covering: {forIgn: away?.ign ?? '', until: holder.covering.until}}
          : {}),
        ...(holder.trainingMin ? {trainingMin: holder.trainingMin} : {}),
      },
    };
  });
  const line = waitingLine(state).map(e => ({
    ign: e.ign,
    guild: e.guild,
    joinedAt: e.joinedAt,
    want: e.want ?? null,
    ...memberOf(e.userId),
    ...(!e.userId ? {hand: true as const} : {}),
    ...(etas[e.id] ? {eta: etas[e.id]} : {}),
  }));
  const leaders: Board['leaders'] = [];
  const addLeader = (
    userId: string,
    ign: string,
    role: 'leader' | 'co-leader',
  ) => {
    const entry = entryOfUser(state, userId);
    const spot = entry?.slotId ? state.slots[entry.slotId]?.tag : undefined; // also listed in their spot
    leaders.push({
      ign: entry?.ign ?? ign,
      guild: entry?.guild ?? null,
      role,
      inParty: !!entry && entry.state === 'party',
      ...memberOf(userId),
      ...(spot ? {spot} : {}),
      ...(entry && entry.state === 'party' ? {eid: entry.id} : {}),
    });
  };
  addLeader(state.leaderId, leaderIgnOf(state), 'leader');
  for (const [userId, ign] of Object.entries(state.coLeads ?? {}))
    addLeader(userId, ign, 'co-leader');
  if (state.settings.room) {
    const inside = insideRoom(state).map(e => ({
      eid: e.id,
      ign: e.ign,
      guild: e.guild,
      since: e.seatedAt,
      ...memberOf(e.userId),
      ...(e.userId === state.leaderId ? {host: true as const} : {}),
      ...(e.awayAt ? {away: e.awayAt} : {}),
    }));
    return {slots, line, leaders, inside};
  }
  return {slots, line, leaders};
}

/** What a member or spectator sees: their own place, plus the board read-only. */
export function memberView(
  state: QueueState,
  viewer: ViewerCtx,
  presence?: Presence,
): MemberView {
  const me = entryOfUser(state, viewer.userId) ?? null;
  const line = waitingLine(state);
  const party = seatedEntries(state).length;
  const extra = partyEntries(state).length - party;
  const called = calledEntries(state).length;
  const ping = activePing(state, viewer.now);
  let pingFor: MemberView['ping'] = null;
  if (ping) {
    const eligible =
      (me &&
        me.state === 'waiting' &&
        ping.audience !== 'subscribers' &&
        !!state.slots[ping.slotId] &&
        wantsSlot(me, state.slots[ping.slotId])) ||
      (!me && viewer.isSubscriber && ping.audience !== 'line');
    if (eligible)
      pingFor = {...ping, slotTag: state.slots[ping.slotId]?.tag ?? ''};
  }
  const handAdded =
    !me && viewer.ign ? handAddedEntry(state, viewer.ign) : undefined;
  return {
    id: state.id,
    status: state.status,
    settings: state.settings,
    leaderIgn: leaderIgnOf(state),
    claim: handAdded
      ? {
          state: handAdded.state,
          pos:
            handAdded.state === 'waiting'
              ? line.findIndex(e => e.id === handAdded.id) + 1
              : null,
        }
      : null,
    counts: {
      slots: Object.keys(state.slots).length,
      party,
      called,
      waiting: line.length,
      extra,
    },
    me,
    myPos: me && me.state === 'waiting' ? linePosition(state, me) : null,
    myEta:
      me && me.state === 'waiting'
        ? (lineEtas(state, viewer.now)[me.id] ?? null)
        : null,
    types: spotTypes(state),
    myCalledTag:
      me && me.state === 'called' && me.calledSlot
        ? (state.slots[me.calledSlot]?.tag ?? null)
        : null,
    ping: pingFor,
    party: viewer.watchParty ? partyList(state) : null,
    board: boardFor(state, viewer.userId, viewer.now, presence),
    updatedAt: state.updatedAt,
  };
}

export function summary(state: QueueState): QueueSummary {
  return {
    id: state.id,
    world: state.settings.world,
    channel: state.settings.channel,
    mapId: state.settings.mapId,
    mapName: state.settings.mapName,
    leaderIgn: leaderIgnOf(state),
    status: state.status,
    slots: Object.keys(state.slots).length,
    party: seatedEntries(state).length,
    waiting: waitingLine(state).length,
    updatedAt: state.updatedAt,
    types: spotTypes(state),
    ...(state.settings.room
      ? {
          room: state.settings.room,
          party: insideRoom(state).length,
          away: insideRoom(state).filter(e => e.awayAt).length,
        }
      : {}),
  };
}

/** Guild → seats held, for the channel-wide guild limit. */
export function guildSeatCounts(s: QueueState): Record<string, number> {
  const out: Record<string, number> = {};
  if (s.status === 'closed') return out;
  for (const e of seatedEntries(s)) {
    if (!e.guild) continue;
    const g = e.guild.toLowerCase();
    out[g] = (out[g] ?? 0) + 1;
  }
  return out;
}

/** What one socket sees, as one tree. Deltas are diffs of this tree (depth 3). */
export function projectFor(
  state: QueueState,
  viewer: ViewerCtx,
  subscribers: number,
  presence: Presence = {overlay: [], app: []},
):
  | {role: 'leader'; state: QueueState; subscribers: number; presence: Presence}
  | {role: 'member'; state: MemberView} {
  // presence: who can see alerts right now (user ids), for the leader.
  if (viewer.userId === state.leaderId || isCoLeader(state, viewer.userId))
    return {role: 'leader', state: state, subscribers, presence};
  return {role: 'member', state: memberView(state, viewer, presence)};
}

export const VIEW_DIFF_DEPTH = 3;
