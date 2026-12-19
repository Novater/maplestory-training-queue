import { activePing, calledEntries, entryOfUser, isCoLeader, handAddedEntry, leaderIgnOf, linePosition, partyEntries, seatedEntries, spotTypes, waitingLine, wantsSlot } from './engine';
import type { MemberView, PartyMember, Presence, QueueState, QueueSummary } from './types';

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
      slotTag: e.slotId && s.slots[e.slotId] ? s.slots[e.slotId].tag : e.userId && isCoLeader(s, e.userId) ? 'co-leader' : 'in party, no spot',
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
      slotTag: e.calledSlot && s.slots[e.calledSlot] ? s.slots[e.calledSlot].tag : '',
      seatedAt: null, // on the way
      trainingMin: e.trainingMin,
      fill: e.fill,
      leader: false,
    };
  }
  return out;
}

/** What a member or spectator sees: their own place, not the whole line (V3). */
export function memberView(s: QueueState, v: ViewerCtx): MemberView {
  const me = entryOfUser(s, v.userId) ?? null;
  const line = waitingLine(s);
  const party = seatedEntries(s).length;
  const extra = partyEntries(s).length - party;
  const called = calledEntries(s).length;
  const ping = activePing(s, v.now);
  let pingFor: MemberView['ping'] = null;
  if (ping) {
    const eligible =
      (me && me.state === 'waiting' && ping.audience !== 'subscribers' && !!s.slots[ping.slotId] && wantsSlot(me, s.slots[ping.slotId])) ||
      (!me && v.isSubscriber && ping.audience !== 'line');
    if (eligible) pingFor = { ...ping, slotTag: s.slots[ping.slotId]?.tag ?? '' };
  }
  const handAdded = !me && v.ign ? handAddedEntry(s, v.ign) : undefined;
  return {
    id: s.id,
    status: s.status,
    settings: s.settings,
    leaderIgn: leaderIgnOf(s),
    claim: handAdded ? { state: handAdded.state, pos: handAdded.state === 'waiting' ? line.findIndex((e) => e.id === handAdded.id) + 1 : null } : null,
    counts: { slots: Object.keys(s.slots).length, party, called, waiting: line.length, extra },
    me,
    myPos: me && me.state === 'waiting' ? linePosition(s, me) : null,
    types: spotTypes(s),
    myCalledTag: me && me.state === 'called' && me.calledSlot ? s.slots[me.calledSlot]?.tag ?? null : null,
    ping: pingFor,
    party: v.watchParty ? partyList(s) : null,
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
  presence: Presence = { overlay: [], app: [] },
): { role: 'leader'; state: QueueState; subscribers: number; presence: Presence } | { role: 'member'; state: MemberView } {
  // presence: who can see alerts right now (user ids), for the leader.
  if (v.userId === s.leaderId || isCoLeader(s, v.userId)) return { role: 'leader', state: s, subscribers, presence };
  return { role: 'member', state: memberView(s, v) };
}

export const VIEW_DIFF_DEPTH = 3;
