// Client-side state for one queue socket: the last state the server confirmed,
// plus our own actions not yet confirmed, replayed on top so they show at once.

import {applyOps} from './diff';
import {apply, entryOfUser} from './engine';
import type {Action, ErrorCode, ServerMessage} from './messages';
import type {MemberView, Presence, Profile, QueueState} from './types';

export type Shown =
  | {
      role: 'leader';
      state: QueueState;
      subscribers: number;
      presence?: Presence;
    }
  | {role: 'member'; state: MemberView};

interface Pending {
  seq: number;
  act: Action;
}

export class QueueSync {
  private confirmed: Shown | null = null;
  private v = 0;
  private pending: Pending[] = [];
  private seq = 0;
  /** server clock minus local clock, measured at the last snapshot. */
  clockOffset = 0;

  constructor(
    private me: {userId: string; profile: Profile | null},
    private clock: () => number = Date.now,
  ) {}

  get version() {
    return this.v;
  }
  get ready() {
    return this.confirmed !== null;
  }
  get pendingCount() {
    return this.pending.length;
  }
  serverNow() {
    return this.clock() + this.clockOffset;
  }

  /**
   * Feed a server message. Returns 'resync' when the client missed a delta and must
   * ask for a fresh snapshot, an error code when one of our actions was rejected.
   */
  receive(message: ServerMessage): {
    resync?: true;
    rejected?: ErrorCode;
    changed: boolean;
  } {
    switch (message.t) {
      case 'snap':
        this.v = message.v;
        this.clockOffset = message.now - this.clock();
        this.confirmed =
          message.role === 'leader'
            ? {
                role: 'leader',
                state: message.state,
                subscribers: message.subscribers,
                presence: message.presence ?? {overlay: [], app: []},
              }
            : {role: 'member', state: message.state};
        return {changed: true};
      case 'delta': {
        if (!this.confirmed || message.from !== this.v)
          return {resync: true, changed: false};
        this.v = message.v;
        // Ops are paths into the whole view ({ role, state, subscribers }), see projectFor.
        this.confirmed = applyOps(this.confirmed, message.ops);
        return {changed: true};
      }
      case 'ack': {
        // The confirmed state already includes this action: stop predicting it on top.
        const before = this.pending.length;
        this.pending = this.pending.filter(p => p.seq !== message.seq);
        return {changed: this.pending.length !== before};
      }
      case 'nack':
        this.pending = this.pending.filter(p => p.seq !== message.seq);
        return {rejected: message.error, changed: true};
      default:
        return {changed: false};
    }
  }

  /** Record an action as sent; returns its sequence number for the wire message. */
  act(act: Action): number {
    this.seq += 1;
    this.pending.push({seq: this.seq, act});
    return this.seq;
  }

  /** Forget one pending action that was never sent (undo). */
  cancel(sequence: number) {
    this.pending = this.pending.filter(p => p.seq !== sequence);
  }

  /** Drop pending actions, e.g. after a reconnect (the server never saw them). */
  clearPending() {
    this.pending = [];
  }

  /** Confirmed state with our pending actions applied on top. */
  shown(): Shown | null {
    if (!this.confirmed) return null;
    let current = this.confirmed;
    for (const p of this.pending) current = this.predict(current, p.act);
    return current;
  }

  private predict(current: Shown, act: Action): Shown {
    const now = this.serverNow();
    if (current.role === 'leader') {
      const r = apply(current.state, this.me, act, {
        now,
        newId: () => `tmp${Math.random().toString(36).slice(2, 8)}`,
        isSubscriber: false,
      });
      return r.ok ? {...current, state: r.state} : current;
    }
    // Members get a small, safe prediction of their own actions.
    const view = current.state;
    switch (act.a) {
      case 'join':
        if (view.claim) return current; // claiming a hand-added entry: wait for the server
        if (view.me || view.status !== 'open' || !this.me.profile)
          return current;
        return {
          role: 'member',
          state: {
            ...view,
            myPos: view.counts.waiting + 1,
            counts: {...view.counts, waiting: view.counts.waiting + 1},
            me: {
              id: `u:${this.me.userId}`,
              userId: this.me.userId,
              ign: this.me.profile.ign,
              guild: this.me.profile.guild,
              state: 'waiting',
              order: Infinity,
              joinedAt: now,
              calledAt: null,
              calledSlot: null,
              seatedAt: null,
              slotId: null,
              ack: false,
              skips: 0,
              addedBy: null,
              trainingMin: act.trainingMin ?? null,
              fill: false,
              fillOrigin: null,
            },
          },
        };
      case 'leave':
        if (!view.me) return current;
        return {
          role: 'member',
          state: {
            ...view,
            me: null,
            myPos: null,
            myCalledTag: null,
            counts: {
              ...view.counts,
              waiting:
                view.counts.waiting - (view.me.state === 'waiting' ? 1 : 0),
            },
          },
        };
      case 'ack':
        if (!view.me || view.me.state !== 'called') return current;
        return {role: 'member', state: {...view, me: {...view.me, ack: true}}};
      case 'accept_fill':
        return {role: 'member', state: {...view, ping: null}};
      default:
        return current;
    }
  }
}

/** Is this user in the queue shown? Works for either view. */
export function myEntry(shown: Shown | null, userId: string) {
  if (!shown) return null;
  return shown.role === 'leader'
    ? (entryOfUser(shown.state, userId) ?? null)
    : shown.state.me;
}
