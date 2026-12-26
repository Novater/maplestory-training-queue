import type {
  Presence,
  FillAudience,
  MemberView,
  PartyRemoveReason,
  QueueState,
  QueueStatus,
  QueueSummary,
  Slot,
} from './types';
import type {Operation} from './diff';
import type {ExpSummary, ExpView, RawRead} from './exp';

/** Actions a client sends to its queue object. */
export type Action =
  | {a: 'join'; trainingMin?: number | null; want?: string | null}
  /** Change the spot type you're waiting for, keeping your place. */
  | {a: 'set_want'; want: string | null}
  | {
      a: 'leave';
      /** Set by the room itself when it moves someone out who was away this many minutes. */ away?: number;
    }
  /** Rooms only, and only from the room itself: someone went away (since), or came back (null). */
  | {a: 'room_away'; entryId: string; since: number | null}
  /** A co-leader leaves the queue for good (stops co-leading, out of the party or line). */
  | {a: 'colead_quit'}
  /** Leader: ping a player (an alert in their app, and a Discord DM if linked). */
  | {a: 'nudge'; entryId: string}
  | {a: 'call_next'; slotId?: string}
  | {a: 'ack'}
  | {a: 'seat'; entryId: string; slotId?: string}
  /** Leader takes a free spot (slotId) or steps out of theirs and stays in the party (null). */
  /** Move a leader or co-leader (default: the leader) into a spot, or off their spot (null) staying in the party. */
  | {a: 'leader_spot'; slotId: string | null; userId?: string}
  /** Mark an open slot as taken by a random (someone not from the queue). */
  | {a: 'seat_random'; slotId: string}
  /** Move a seated player to another slot; swaps if someone is seated there. */
  | {a: 'move_slot'; entryId: string; slotId: string}
  | {a: 'no_show'; entryId: string}
  | {a: 'remove'; entryId: string}
  | {a: 'move'; entryId: string; toIndex: number}
  | {
      a: 'add_player';
      ign: string;
      guild?: string | null;
      slotId?: string;
      want?: string | null;
    }
  /** Add a registered player: the queue object looks up their profile; the client's copy is ignored. */
  | {
      a: 'add_member';
      userId: string;
      slotId?: string;
      colead?: boolean;
      outOfParty?: boolean;
      want?: string | null;
    }
  /** Put a leader or co-leader in the party (no spot) or take them out; they keep running the queue. */
  | {a: 'leader_party'; userId: string; inParty: boolean}
  /** Make a player in the queue a co-leader, or stop. Only the leader. */
  | {a: 'set_colead'; entryId?: string; userId?: string; on: boolean}
  /** Someone covers a seated player's spot for a while: a waiting player (fromEntryId) or a name. */
  | {
      a: 'cover_start';
      entryId: string;
      minutes: number;
      fromEntryId?: string;
      ign?: string;
    }
  /** End a cover (pass either person's entry): the player gets their spot back. */
  | {a: 'cover_end'; entryId: string}
  /** Swap a seated player out (they leave the party) for someone in the line, into the same spot. */
  | {a: 'swap'; outEntryId: string; inEntryId: string}
  /** Set or change someone's expected training time, in minutes from when they were seated (null clears). */
  | {a: 'set_training'; entryId: string; minutes: number | null}
  | {a: 'set_status'; status: QueueStatus}
  | {
      a: 'update';
      channel?: number;
      graceSec?: number;
      note?: string;
      autoCall?: boolean;
      autoSeat?: boolean;
      slots?: Array<Pick<Slot, 'tag' | 'reservedGuild'> & {id?: string}>;
    }
  | {a: 'reserve'; slotId: string; guild: string | null}
  | {a: 'extend'; minutes: number}
  | {a: 'transfer_leader'; entryId: string}
  /** Rooms: rename or resize (size null = no limit). */
  | {
      a: 'room_update';
      name?: string;
      size?: number | null;
      awayMin?: number | null;
      /** The room's map (a map id from MAPS, or '' for none). */ mapId?: string;
    }
  | {a: 'ping_fill'; slotId: string; audience: FillAudience}
  | {a: 'cancel_ping'}
  | {a: 'accept_fill'; pingId: string}
  | {a: 'remove_from_party'; entryId: string; reason: PartyRemoveReason}
  | {a: 'promote_fill'; entryId: string}
  | {a: 'release_fill'; entryId: string};

export type ActionName = Action['a'];

/** Client → queue object. */
export type ClientMessage =
  | {t: 'act'; seq: number; act: Action}
  | {t: 'sync'}
  | {t: 'watch_party'; on: boolean}
  /** EXP sharing: raw text read off the game (r), the game window was lost, or sharing turned off. */
  | {
      t: 'exp';
      r?: RawRead;
      lost?: true;
      off?: true;
      /** The player says the level is wrong: start over from this reading. */ fix?: true;
      /** Pause, resume, or start a new session. */ hold?: true;
      resume?: true;
      reset?: true;
      /** End session: save it, send its report link, and stop. */ end?: true;
      /** Where the player is training (a map id from MAPS, read off the minimap or picked), or '' in town. Wins over the room's map. */ map?: string;
      /** Who's in the in-game party (see partyRoster), '' when no party bars are showing. */ party?: string;
    }
  | {t: 'ping'};

/** Queue object → client. */
export type ServerMessage =
  | {
      t: 'snap';
      v: number;
      now: number;
      role: 'leader';
      state: QueueState;
      subscribers: number;
      presence?: Presence;
    }
  | {t: 'snap'; v: number; now: number; role: 'member'; state: MemberView}
  | {t: 'delta'; from: number; v: number; ops: Operation[]}
  | {t: 'ack'; seq: number}
  | {t: 'nack'; seq: number; error: ErrorCode}
  | {t: 'pong'; now?: number}
  /** Checked EXP for party rows, by entry id (null: not sharing). `full` replaces everything. */
  | {t: 'exp'; rows: Record<string, ExpView | null>; full?: true}
  /** Your session summary, when you leave the party. */
  | {
      t: 'exp_done';
      sum: ExpSummary;
      /** Ended by Reset (or a long pause), not by leaving: shown as a one-line recap. */ reset?: true;
    }
  /** To the player sharing: why their readings aren't shown yet ('' once they are). */
  | {t: 'exp_note'; why: string}
  | {t: 'gone'};

/** Lobby object → client. */
export type LobbyMessage =
  | {t: 'lobby'; queues: QueueSummary[]}
  | {t: 'put'; q: QueueSummary}
  | {t: 'del'; id: string};

/** Notifications that reach a player through their inbox, from any queue. */
export type InboxNote =
  | {
      k: 'called';
      queueId: string;
      mapName: string;
      channel: number;
      slotTag: string;
      calledAt: number;
      graceSec: number;
      leaderIgn: string;
      fill: boolean;
    }
  | {
      k: 'fill_ping';
      queueId: string;
      pingId: string;
      mapName: string;
      channel: number;
      slotTag: string;
      expiresAt: number;
      leaderIgn: string;
    }
  | {k: 'ping_over'; queueId: string; pingId: string}
  | {
      k: 'nudge';
      queueId: string;
      mapName: string;
      channel: number;
      leaderIgn: string;
      pos: number | null;
      called: string | null;
    }
  | {k: 'channel'; queueId: string; mapName: string; channel: number}
  | {
      k: 'closed';
      queueId: string;
      mapName: string;
      channel: number;
      room?: string;
    }
  | {
      k: 'removed';
      queueId: string;
      mapName: string;
      channel: number;
      noShow?: boolean;
      room?: string;
      /** Moved out of a room after this many minutes away. */ away?: number;
    }
  | {
      k: 'added';
      queueId: string;
      mapName: string;
      channel: number;
      leaderIgn: string;
      colead?: boolean;
    };

export type InboxMessage =
  | {t: 'note'; id: string; at: number; note: InboxNote}
  | {t: 'pong'; now?: number}
  /** Your own EXP while you're not in a room (key 'solo'; null: no session). */
  | {t: 'exp'; rows: Record<string, ExpView | null>; full?: true}
  | {t: 'exp_done'; sum: ExpSummary; reset?: true}
  | {t: 'exp_note'; why: string};

export type ErrorCode =
  | 'room_full'
  | 'room_too_small'
  | 'not_open'
  | 'closed'
  | 'already_in'
  | 'not_in'
  | 'not_leader'
  | 'not_called'
  | 'no_free_slot'
  | 'no_waiting'
  | 'no_waiting_for_spot'
  | 'slot_taken'
  | 'slot_reserved'
  | 'guild_limit'
  | 'bad_slot'
  | 'bad_entry'
  | 'not_waiting'
  | 'not_party'
  | 'ign_taken'
  | 'bad_input'
  | 'no_player'
  | 'player_in'
  | 'slot_held'
  | 'leader_cannot_leave'
  | 'no_account'
  | 'no_ping'
  | 'ping_expired'
  | 'not_eligible'
  | 'not_fill'
  | 'rate_limited'
  | 'outdated'
  | 'no_profile';

export const ERROR_TEXT: Record<ErrorCode, string> = {
  room_full: 'This room is full.',
  room_too_small: 'More people are inside than that size.',
  not_open: 'The queue isn’t taking new players right now.',
  closed: 'This queue is closed.',
  already_in: 'You’re already in this queue.',
  no_player: 'That player isn’t registered on this world.',
  player_in: 'That player is already in this queue.',
  not_in: 'You’re not in this queue.',
  not_leader: 'Only the leader can do that.',
  not_called: 'That player hasn’t been called.',
  no_free_slot: 'Every party spot is taken or has someone on the way.',
  no_waiting: 'Nobody is waiting.',
  no_waiting_for_spot:
    'Nobody in line is waiting for this kind of spot. Ping for a fill, or drag someone in.',
  slot_taken: 'That party spot is taken.',
  slot_reserved: 'That party spot is reserved for another guild.',
  guild_limit: 'That guild is at its spot limit on this channel.',
  bad_slot: 'That party spot doesn’t exist.',
  bad_entry: 'That player isn’t in the queue any more.',
  not_waiting: 'That player isn’t waiting.',
  not_party: 'That player isn’t in the party.',
  ign_taken: 'Someone with that IGN is already in this queue.',
  bad_input: 'Check the values and try again.',
  slot_held: 'Someone is in that party spot; free it first.',
  leader_cannot_leave: 'Hand leadership to someone or close the queue first.',
  no_account: 'That player added by hand has no account to lead with.',
  no_ping: 'That fill ping is over.',
  ping_expired: 'That fill ping has expired.',
  not_eligible: 'That ping wasn’t sent to you.',
  not_fill: 'That player isn’t a fill.',
  rate_limited: 'Too many actions; wait a moment.',
  outdated:
    'The app was just updated. Reload the page (or reopen the overlay) and try again.',
  no_profile: 'Set up your profile first.',
};

export const LIMITS = {
  noteMax: 200,
  ignMax: 12,
  guildMax: 24,
  logMax: 30,
  channelMax: 40,
  graceMinSec: 60,
  graceMaxSec: 600,
  pingTtlMs: 120_000,
  slotsMax: 8,
  tagMax: 24,
  trainingMaxMin: 1440,
  actionsPerMinute: 30,
  roomNameMax: 32,
  roomSizeMax: 30,
};

/** Game-style IGN: letters and digits only, 2–12 characters. */
export const IGN_RE = /^[A-Za-z0-9]{2,12}$/;
