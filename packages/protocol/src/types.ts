// Shared data shapes for the queue, used by the server (queue object) and both clients.

export type QueueStatus = 'open' | 'paused' | 'closed';
export type EntryState = 'waiting' | 'called' | 'party';
export type FillAudience = 'line' | 'subscribers' | 'both';
export type PartyRemoveReason = 'done' | 'swap' | 'removed';

/** A player's profile, copied into an entry when they join. */
export interface Profile {
  userId: string;
  ign: string;
  guild: string | null;
}

export interface Slot {
  id: string;
  /** Position on the map, used for ordering slots. */
  idx: number;
  /** e.g. "Octo spot 1". */
  tag: string;
  /** Only this guild may sit here, or null. */
  reservedGuild: string | null;
}

export interface Entry {
  id: string;
  /** Account id if the player joined themselves; null if the leader added them by hand. */
  userId: string | null;
  ign: string;
  guild: string | null;
  state: EntryState;
  /** Sort key for the waiting line. Fractional so a move changes one entry only. */
  order: number;
  joinedAt: number;
  calledAt: number | null;
  /** Slot this entry was called to, while called. */
  calledSlot: string | null;
  seatedAt: number | null;
  /** Rooms: when this person went away (no overlay or site open, no EXP), set by the room itself. */
  awayAt?: number;
  /** Slot held while in the party. */
  slotId: string | null;
  ack: boolean;
  skips: number;
  addedBy: string | null;
  trainingMin: number | null;
  /** Seated or called from a fill ping. */
  fill: boolean;
  fillOrigin: 'line' | 'subscribers' | null;
  /** A "random": someone in the spot who isn't from the queue; a placeholder. */
  random?: true;
  /** The spot type this player is waiting for (e.g. "Octo"); null or missing = any spot. */
  want?: string | null;
  /** Co-leader: in the party (usually without a spot) with the leader's controls. */
  colead?: true;
  /** How they joined, if not through the app: 'discord' = the Discord bot (they get calls by DM). */
  via?: 'discord';
  /** When the leader last pinged them (one ping per 30 seconds). */
  nudgedAt?: number;
  /** Temporarily away: someone is covering their spot until `until`; they keep their place. */
  away?: {slotId: string; until: number; coverId: string};
  /** Covering a spot for someone who is away, until `until`. fromLine: came from the waiting line. */
  covering?: {forId: string; until: number; fromLine?: true};
  /** Seated automatically on "On my way" at this time (they may not be there yet). */
  onWayAt?: number;
}

export interface QueueSettings {
  world: string;
  channel: number;
  mapId: string;
  mapName: string;
  note: string;
  graceSec: number;
  autoCall: boolean;
  /** Seat a called player as soon as they tap "On my way". On by default for new queues. */
  autoSeat?: boolean;
  /** A room, not a queue: no spots or waiting line; anyone can walk in (up to `size`, if set). */
  room?: RoomInfo;
}

export interface RoomInfo {
  name: string;
  /** Most people here (away people don't count), or null for no limit. */
  size: number | null;
  /** Minutes someone can be away before they're moved out: 10, 20 (the default when unset), 60, or null for never. */
  awayMin?: number | null;
}
/** How long someone can be away from a room before they're moved out (minutes, or null: never). */
export const awayLimit = (r: RoomInfo): number | null =>
  r.awayMin === undefined ? 20 : r.awayMin;

export interface FillPing {
  id: string;
  slotId: string;
  audience: FillAudience;
  sentAt: number;
  expiresAt: number;
}

export interface LogItem {
  at: number;
  text: string;
}

/** Full state of one queue. Held by the queue object; the leader's client sees all of it. */
export interface QueueState {
  id: string;
  status: QueueStatus;
  leaderId: string;
  /** The leader's IGN, kept here because the leader may be out of the party (no entry). */
  leaderIgn?: string;
  /** Co-leaders (user id → IGN). They may be in the party or not. */
  coLeads?: Record<string, string>;
  settings: QueueSettings;
  slots: Record<string, Slot>;
  entries: Record<string, Entry>;
  /** Last 30 events, keyed by sequence number so a delta adds and drops one key. */
  log: Record<string, LogItem>;
  logSeq: number;
  ping: FillPing | null;
  /** Average real session length in this queue (rolling, last ~10), for wait estimates. */
  sessions?: {n: number; avgMin: number};
  createdAt: number;
  updatedAt: number;
}

/** One row of the "Who's training" list. */
export interface PartyMember {
  ign: string;
  guild: string | null;
  slotTag: string;
  seatedAt: number | null;
  trainingMin: number | null;
  fill: boolean;
  leader: boolean;
}

/** What a member or spectator receives: their own position and little else (V3). */
export interface MemberView {
  id: string;
  status: QueueStatus;
  settings: QueueSettings;
  leaderIgn: string;
  /** party: seated in a spot; extra: in the party without a spot (e.g. a leader who buffs). */
  counts: {
    slots: number;
    party: number;
    called: number;
    waiting: number;
    extra: number;
  };
  /** Spot types you can queue for. */
  types: string[];
  me: Entry | null;
  /** 1-based place in the waiting line, or null. */
  myPos: number | null;
  /** When you're likely to get a spot (while waiting). */
  myEta?: Eta | null;
  /** Called-to slot tag, when the player is called. */
  myCalledTag: string | null;
  /** A hand-added entry with this viewer's IGN, which they can claim by joining. */
  claim: {state: EntryState; pos: number | null} | null;
  /** An open fill ping this viewer may accept. */
  ping: (FillPing & {slotTag: string}) | null;
  /** Only present while the viewer has "Who's training" open (V9). */
  party: Record<string, PartyMember> | null;
  /** The whole board, read-only: spots, the waiting line and leaders (names and times only). */
  board: Board;
  updatedAt: number;
}

/** Lobby card for one open queue. */
export interface QueueSummary {
  id: string;
  world: string;
  channel: number;
  mapId: string;
  mapName: string;
  leaderIgn: string;
  status: QueueStatus;
  slots: number;
  party: number;
  waiting: number;
  updatedAt: number;
  /** Spot types players can queue for (from the spot names). */
  types?: string[];
  /** A room (then `party` is how many are inside). */
  room?: RoomInfo;
  /** Rooms: how many of `party` are away. */
  away?: number;
}

/** For the leader: who has the overlay open on the queue, and who has the site open anywhere. */
/** A read-only copy of the queue for members (no account ids). */
/** What someone has open, so others know if they'll see alerts: the overlay, the site, Discord DMs, or nothing. */
export type OnStatus = 'overlay' | 'app' | 'discord' | 'off';
export interface BoardPerson {
  ign: string;
  guild: string | null;
  me?: true;
  /** Not for players added by hand. */ on?: OnStatus;
}
export interface BoardSlot {
  id: string;
  tag: string;
  /** Guild that gets called first for this spot (reserved), if any. */
  guild?: string;
  who:
    | null
    | (BoardPerson & {
        /** The entry id (EXP rows are keyed by it). */
        eid: string;
        state: 'party' | 'called';
        /** Seated since (party) or called at (called). */
        since: number | null;
        leader?: true;
        colead?: true;
        fill?: true;
        hand?: true;
        /** Covering for this player (who is away) until `until`. */
        covering?: {forIgn: string; until: number};
        /** Expected training time (minutes from `since`), if set. */
        trainingMin?: number;
      });
}
export interface BoardLine extends BoardPerson {
  joinedAt: number;
  want: string | null;
  hand?: true;
  eta?: Eta;
}
/** Estimated time someone gets a spot. approx: based partly on assumed training times. */
export interface Eta {
  at: number;
  approx: boolean;
}
export interface BoardLeader extends BoardPerson {
  role: 'leader' | 'co-leader';
  inParty: boolean;
  /** Entry id while in the party. */ eid?: string;
  /** Their spot, if they're training in one (also listed in the party). */ spot?: string;
}
/** Someone inside a room. */
export interface BoardInside extends BoardPerson {
  eid: string;
  since: number | null;
  host?: true;
  /** When they went away (rooms move people out after a while). */ away?: number;
}
export interface Board {
  slots: BoardSlot[];
  line: BoardLine[];
  leaders: BoardLeader[];
  /** Rooms: everyone inside, longest first. */ inside?: BoardInside[];
}

/** overlay/app: who can see alerts now; discord: who else the Discord bot can reach by DM. */
export interface Presence {
  overlay: string[];
  app: string[];
  discord?: string[];
}

export interface MapPreset {
  id: string;
  name: string;
  slots: {tag: string}[];
}
