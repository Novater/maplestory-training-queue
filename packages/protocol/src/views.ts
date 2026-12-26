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
export function partyList(s: QueueState): Record<string, PartyMember> {
  const out: Record<string, PartyMember> = {};
  for (const e of partyEntries(s)) {
    out[e.id] = {
      ign: e.ign,
      guild: e.guild,
      slotTag:
        e.slotId && s.slots[e.slotId]
          ? s.slots[e.slotId].tag
          : e.userId && isCoLeader(s, e.userId)
            ? 'co-leader'
            : 'in party, no spot',
      seatedAt: e.seatedAt,
      trainingMin: e.trainingMin,
      fill: e.fill,
      leader: e.userId === s.leaderId,
    };
  }
  for (const e of calledEntries(s)) {
    out[e.id] = {
      ign: e.ign,
      guild: e.guild,
      slotTag:
        e.calledSlot && s.slots[e.calledSlot] ? s.slots[e.calledSlot].tag : '',
      seatedAt: null, // on the way
      trainingMin: e.trainingMin,
      fill: e.fill,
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
export function lineEtas(s: QueueState, now: number): Record<string, Eta> {
  const minute = 60_000;
  const guess = assumedMin(s);
  const free = sortedSlots(s).map(sl => {
    const h = slotHolder(s, sl.id);
    if (!h) return {sl, at: now, approx: false};
    if (h.state === 'called') {
      const start = Math.max(now, (h.calledAt ?? now) + 2 * minute);
      return {
        sl,
        at: start + (h.trainingMin ?? guess) * minute,
        approx: !h.trainingMin,
      };
    }
    const away = h.covering ? s.entries[h.covering.forId] : undefined;
    const p = away ?? h;
    const end = (p.seatedAt ?? now) + (p.trainingMin ?? guess) * minute;
    if (end <= now) return {sl, at: now + OVERTIME_MIN * minute, approx: true};
    return {sl, at: end, approx: !p.trainingMin};
  });
  const out: Record<string, Eta> = {};
  const line = waitingLine(s);
  const take = (e: (typeof line)[number], f: (typeof free)[number]) => {
    out[e.id] = {at: Math.ceil(f.at / minute) * minute, approx: f.approx};
    f.at = f.at + (HANDOVER_MIN + (e.trainingMin ?? guess)) * minute;
    f.approx = f.approx || !e.trainingMin;
  };
  // Guild members go first for spots reserved for their guild, then everyone takes the rest in line order.
  const first = new Set<string>();
  for (const e of line) {
    let best: (typeof free)[number] | null = null;
    for (const f of free)
      if (
        inSlotGuild(e, f.sl) &&
        wantsSlot(e, f.sl) &&
        (!best || f.at < best.at)
      )
        best = f;
    if (best) {
      first.add(e.id);
      take(e, best);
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
  s: QueueState,
  viewer: string,
  now = Date.now(),
  presence?: Presence,
): Board {
  const etas = lineEtas(s, now);
  const sets = presence
    ? {
        ov: new Set(presence.overlay),
        app: new Set(presence.app),
        dc: new Set(presence.discord ?? []),
      }
    : null;
  // Who has what open (not for you, and not for players added by hand).
  const onOf = (u: string | null): {on?: OnStatus} =>
    !sets || !u || u === viewer
      ? {}
      : {
          on: sets.ov.has(u)
            ? 'overlay'
            : sets.app.has(u)
              ? 'app'
              : sets.dc.has(u)
                ? 'discord'
                : 'off',
        };
  const me = (u: string | null) => ({
    ...(u && u === viewer ? {me: true as const} : {}),
    ...onOf(u),
  });
  const slots = sortedSlots(s).map(sl => {
    const h = slotHolder(s, sl.id);
    const g = sl.reservedGuild ? {guild: sl.reservedGuild} : {};
    if (!h) return {id: sl.id, tag: sl.tag, ...g, who: null};
    const away = h.covering ? s.entries[h.covering.forId] : undefined;
    return {
      id: sl.id,
      tag: sl.tag,
      ...g,
      who: {
        eid: h.id,
        ign: h.ign,
        guild: h.guild,
        ...me(h.userId),
        state: h.state === 'called' ? ('called' as const) : ('party' as const),
        since: h.state === 'called' ? h.calledAt : h.seatedAt,
        ...(h.userId === s.leaderId ? {leader: true as const} : {}),
        ...(h.userId && isCoLeader(s, h.userId) ? {colead: true as const} : {}),
        ...(h.fill ? {fill: true as const} : {}),
        ...(!h.userId ? {hand: true as const} : {}),
        ...(h.covering
          ? {covering: {forIgn: away?.ign ?? '', until: h.covering.until}}
          : {}),
        ...(h.trainingMin ? {trainingMin: h.trainingMin} : {}),
      },
    };
  });
  const line = waitingLine(s).map(e => ({
    ign: e.ign,
    guild: e.guild,
    joinedAt: e.joinedAt,
    want: e.want ?? null,
    ...me(e.userId),
    ...(!e.userId ? {hand: true as const} : {}),
    ...(etas[e.id] ? {eta: etas[e.id]} : {}),
  }));
  const leaders: Board['leaders'] = [];
  const addLeader = (u: string, ign: string, role: 'leader' | 'co-leader') => {
    const e = entryOfUser(s, u);
    const spot = e?.slotId ? s.slots[e.slotId]?.tag : undefined; // also listed in their spot
    leaders.push({
      ign: e?.ign ?? ign,
      guild: e?.guild ?? null,
      role,
      inParty: !!e && e.state === 'party',
      ...me(u),
      ...(spot ? {spot} : {}),
      ...(e && e.state === 'party' ? {eid: e.id} : {}),
    });
  };
  addLeader(s.leaderId, leaderIgnOf(s), 'leader');
  for (const [u, ign] of Object.entries(s.coLeads ?? {}))
    addLeader(u, ign, 'co-leader');
  if (s.settings.room) {
    const inside = insideRoom(s).map(e => ({
      eid: e.id,
      ign: e.ign,
      guild: e.guild,
      since: e.seatedAt,
      ...me(e.userId),
      ...(e.userId === s.leaderId ? {host: true as const} : {}),
      ...(e.awayAt ? {away: e.awayAt} : {}),
    }));
    return {slots, line, leaders, inside};
  }
  return {slots, line, leaders};
}

/** What a member or spectator sees: their own place, plus the board read-only. */
export function memberView(
  s: QueueState,
  v: ViewerCtx,
  presence?: Presence,
): MemberView {
  const me = entryOfUser(s, v.userId) ?? null;
  const line = waitingLine(s);
  const party = seatedEntries(s).length;
  const extra = partyEntries(s).length - party;
  const called = calledEntries(s).length;
  const ping = activePing(s, v.now);
  let pingFor: MemberView['ping'] = null;
  if (ping) {
    const eligible =
      (me &&
        me.state === 'waiting' &&
        ping.audience !== 'subscribers' &&
        !!s.slots[ping.slotId] &&
        wantsSlot(me, s.slots[ping.slotId])) ||
      (!me && v.isSubscriber && ping.audience !== 'line');
    if (eligible) pingFor = {...ping, slotTag: s.slots[ping.slotId]?.tag ?? ''};
  }
  const handAdded = !me && v.ign ? handAddedEntry(s, v.ign) : undefined;
  return {
    id: s.id,
    status: s.status,
    settings: s.settings,
    leaderIgn: leaderIgnOf(s),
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
      slots: Object.keys(s.slots).length,
      party,
      called,
      waiting: line.length,
      extra,
    },
    me,
    myPos: me && me.state === 'waiting' ? linePosition(s, me) : null,
    myEta:
      me && me.state === 'waiting' ? (lineEtas(s, v.now)[me.id] ?? null) : null,
    types: spotTypes(s),
    myCalledTag:
      me && me.state === 'called' && me.calledSlot
        ? (s.slots[me.calledSlot]?.tag ?? null)
        : null,
    ping: pingFor,
    party: v.watchParty ? partyList(s) : null,
    board: boardFor(s, v.userId, v.now, presence),
    updatedAt: s.updatedAt,
  };
}

export function summary(s: QueueState): QueueSummary {
  return {
    id: s.id,
    world: s.settings.world,
    channel: s.settings.channel,
    mapId: s.settings.mapId,
    mapName: s.settings.mapName,
    leaderIgn: leaderIgnOf(s),
    status: s.status,
    slots: Object.keys(s.slots).length,
    party: seatedEntries(s).length,
    waiting: waitingLine(s).length,
    updatedAt: s.updatedAt,
    types: spotTypes(s),
    ...(s.settings.room
      ? {
          room: s.settings.room,
          party: insideRoom(s).length,
          away: insideRoom(s).filter(e => e.awayAt).length,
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
  s: QueueState,
  v: ViewerCtx,
  subscribers: number,
  presence: Presence = {overlay: [], app: []},
):
  | {role: 'leader'; state: QueueState; subscribers: number; presence: Presence}
  | {role: 'member'; state: MemberView} {
  // presence: who can see alerts right now (user ids), for the leader.
  if (v.userId === s.leaderId || isCoLeader(s, v.userId))
    return {role: 'leader', state: s, subscribers, presence};
  return {role: 'member', state: memberView(s, v, presence)};
}

export const VIEW_DIFF_DEPTH = 3;
