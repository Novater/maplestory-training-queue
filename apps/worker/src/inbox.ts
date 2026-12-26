// One object per player. Any queue can drop a note here (you're called, fill ping,
// channel changed, queue closed); it goes out over the one socket the player keeps open.

import {DurableObject} from 'cloudflare:workers';
import {
  type ClientMessage,
  EXP_END_IDLE_MS,
  EXP_HOLD_MAX_MS,
  EXP_PAUSE_MS,
  type ExpSummary,
  type ExpTrack,
  type InboxMessage,
  type InboxNote,
  expFreshTrack,
  expHold,
  expMap,
  expPlace,
  mapById,
  expRecord,
  expResume,
  expSummary,
  expView,
  newTrack,
  trackRead,
} from '@tq/protocol';
import {expParty, setExpMinute} from '@tq/protocol';
import {saveSession} from './sessions';
import type {Env, Viewer} from './env';
import {randomId} from './env';
import {logError} from './log';

/** Notes newer than this are replayed to a socket that connects late. */
const REPLAY_MS = 5 * 60_000;
/** "You left a room after being away": people see it when they come back, often much later. */
const AWAY_REPLAY_MS = 12 * 3_600_000;
const replayFor = (n: InboxNote) =>
  n.k === 'removed' && n.away ? AWAY_REPLAY_MS : REPLAY_MS;
const KEEP = 20;

interface Stored {
  id: string;
  at: number;
  note: InboxNote;
}

/** How long a session handed to a room may stay away before readings start a new one here. */
const MOVED_MS = 20_000;

export class InboxObject extends DurableObject<Env> {
  private notes: Stored[] | null = null;
  // Your EXP session while you're not in a room: the same track a room keeps, just for you.
  // Joining a room takes it (/exp/take); leaving gives it back (/exp/give).
  private track: ExpTrack | null | undefined;
  private uid: string | null = null;
  private moved = 0;
  private lastRead = 0;
  private fixAt = 0;
  private why = '';
  private flushT: ReturnType<typeof setTimeout> | null = null;
  private sweepT: ReturnType<typeof setTimeout> | null = null;
  private savedAt = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    if (env.EXP_MINUTE_MS) setExpMinute(Number(env.EXP_MINUTE_MS)); // test servers only
    super(ctx, env);
    // Heartbeats are answered without waking the object (WebSocket hibernation).
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'),
    );
  }

  private async list(): Promise<Stored[]> {
    if (!this.notes)
      this.notes = (await this.ctx.storage.get<Stored[]>('notes')) ?? [];
    return this.notes;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/exp/take' && request.method === 'POST') {
      // A room takes your session: it travels with you, and readings go to the room now.
      const t = await this.loadTrack();
      this.track = null;
      this.moved = Date.now();
      await this.saveTrack();
      this.sendAll({t: 'exp', rows: {solo: null}, full: true});
      return Response.json({track: t});
    }
    if (url.pathname === '/exp/give' && request.method === 'POST') {
      const {track, userId} = (await request.json()) as {
        track: ExpTrack | null;
        userId?: string;
      };
      if (userId) this.uid = userId;
      const mine = await this.loadTrack();
      // Back from the room, unless a newer session started here meanwhile.
      if (track && (!mine || mine.lastMsg < track.lastMsg)) {
        expPlace(track, Date.now(), '');
        this.track = track;
      }
      this.moved = 0;
      await this.saveTrack();
      this.flush();
      this.armSweep();
      return new Response('ok');
    }
    if (url.pathname === '/note' && request.method === 'POST') {
      const note = (await request.json()) as InboxNote;
      const item: Stored = {id: randomId(10), at: Date.now(), note};
      const notes = [...(await this.list()), item].slice(-KEEP);
      this.notes = notes;
      await this.ctx.storage.put('notes', notes);
      const message = JSON.stringify({
        t: 'note',
        ...item,
      } satisfies InboxMessage);
      for (const ws of this.ctx.getWebSockets())
        try {
          ws.send(message);
        } catch {
          /* closing */
        }
      return new Response('ok');
    }
    if (url.pathname === '/online')
      return Response.json({online: this.ctx.getWebSockets().length > 0});
    if (url.pathname === '/ws') {
      if (request.headers.get('upgrade') !== 'websocket')
        return new Response('expected websocket', {status: 426});
      const userId =
        (JSON.parse(request.headers.get('x-viewer') ?? '{}') as Partial<Viewer>)
          .userId ?? null;
      const pair = new WebSocketPair();
      const first = this.ctx.getWebSockets().length === 0;
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({uid: userId});
      if (userId) this.uid = userId;
      const track = await this.loadTrack();
      if (track)
        pair[1].send(
          JSON.stringify({
            t: 'exp',
            rows: {solo: expView(track, Date.now(), true)},
            full: true,
          } satisfies InboxMessage),
        );
      if (first && userId) this.ctx.waitUntil(this.announce(userId, true));
      const now = Date.now();
      for (const n of await this.list())
        if (now - n.at < replayFor(n.note))
          pair[1].send(
            JSON.stringify({t: 'note', ...n} satisfies InboxMessage),
          );
      return new Response(null, {status: 101, webSocket: pair[0]});
    }
    return new Response('not found', {status: 404});
  }

  // ---------- your own EXP (the same rules a room uses; see QueueObject.onExp) ----------

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (typeof data !== 'string') return;
    let message: ClientMessage;
    try {
      message = JSON.parse(data) as ClientMessage;
    } catch {
      return;
    }
    if (message.t !== 'exp') return;
    const now = Date.now();
    if (!this.uid)
      this.uid =
        (ws.deserializeAttachment() as {uid?: string} | null)?.uid ?? null;
    // In a room: its own track is the one that counts. (If it never comes back, start over here.)
    if (this.moved && now - this.moved < MOVED_MS) return;
    this.moved = 0;
    let track = await this.loadTrack();
    if (message.off || message.end) {
      if (!track) return;
      const sum = expSummary(track, now);
      this.keep(sum, track);
      this.track = null;
      await this.saveTrack();
      this.flush();
      // End session: the summary with its report link.
      if (sum) this.sendAll({t: 'exp_done', sum}); // End or Stop sharing: the overlay shows where its report is
      return;
    }
    if (message.hold || message.resume || message.reset) {
      if (!track) return;
      if (
        message.reset ||
        (message.resume && track.held && now - track.held > EXP_HOLD_MAX_MS)
      )
        await this.restart(now, true);
      else if (message.hold) expHold(track, now);
      else expResume(track, now);
      await this.saveTrack();
      this.flush();
      this.armSweep();
      return;
    }
    if (
      message.fix &&
      message.r?.lv.length === 1 &&
      /^\d{1,3}$/.test(message.r.lv[0])
    ) {
      if (now - this.fixAt < 10_000) return;
      this.fixAt = now;
      this.track = track = newTrack(now);
      this.lastRead = 0;
    }
    if (now - this.lastRead < 800) return;
    this.lastRead = now;
    if (!track) this.track = track = newTrack(now);
    if (track.held && message.r) {
      if (now - track.held > EXP_HOLD_MAX_MS) {
        await this.restart(now, true);
        track = this.track!;
      } else expResume(track, now);
    }
    const before = track.cur ? {lv: track.cur.lv, d: track.death?.at} : null;
    let changed: boolean;
    if (message.lost) {
      changed = !track.lost;
      track.lost = true;
      track.lastMsg = now;
    } else changed = trackRead(track, message.r ?? null, now);
    if (track.first)
      expMap(track, now, mapById(message.map)?.id ?? '', message.map === '');
    if (track.first && message.party !== undefined)
      expParty(track, now, message.party);
    await this.armIdleEnd(track.lastMsg);
    if (changed) this.mark();
    const reason =
      track.cur && !track.why?.startsWith('the EXP number')
        ? ''
        : (track.why ?? '');
    if (reason !== this.why) {
      this.why = reason;
      this.sendAll({t: 'exp_note', why: reason});
    }
    const isMilestone =
      !before || before.lv !== track.cur?.lv || before.d !== track.death?.at;
    if (isMilestone || now - this.savedAt > 30_000) await this.saveTrack();
    this.armSweep();
  }

  private async loadTrack(): Promise<ExpTrack | null> {
    if (this.track === undefined)
      this.track = (await this.ctx.storage.get<ExpTrack>('exp')) ?? null;
    return this.track;
  }
  private async saveTrack() {
    if (this.track) await this.ctx.storage.put('exp', this.track);
    else await this.ctx.storage.delete('exp');
    this.savedAt = Date.now();
  }
  private sendAll(m: InboxMessage) {
    const s = JSON.stringify(m);
    for (const ws of this.ctx.getWebSockets())
      try {
        ws.send(s);
      } catch {
        /* closing */
      }
  }
  /** Your card, at most once a second. */
  private mark() {
    if (!this.flushT) this.flushT = setTimeout(() => this.flush(), 1000);
  }
  private flush() {
    if (this.flushT) {
      clearTimeout(this.flushT);
      this.flushT = null;
    }
    const t = this.track;
    this.sendAll({
      t: 'exp',
      rows: {solo: t ? expView(t, Date.now(), true) : null},
      full: true,
    });
  }
  /** While you're sharing, the rate moves with time: refresh every 2 s (and go "paused" when readings stop). */
  private armSweep() {
    if (this.sweepT) return;
    this.sweepT = setTimeout(() => {
      this.sweepT = null;
      const t = this.track;
      if (!t?.cur || this.moved) return;
      this.flush();
      if (Date.now() - t.lastMsg <= EXP_PAUSE_MS) this.armSweep();
    }, 2_000);
  }
  /** End the session by itself after a long quiet spell (the alarm survives the object sleeping). */
  private idleAt = 0;
  private async armIdleEnd(last: number) {
    const at = last + this.idleMs();
    if (at - this.idleAt < 60_000) return; // armed recently enough
    this.idleAt = at;
    if (this.uid) await this.ctx.storage.put('uid', this.uid);
    await this.ctx.storage.setAlarm(at);
  }
  private idleMs() {
    return Number(this.env.EXP_IDLE_MS ?? '') || EXP_END_IDLE_MS;
  }
  async alarm() {
    const track = this.track ?? (this.track = await this.loadTrack());
    if (!track?.cur) return;
    const now = Date.now();
    if (now - track.lastMsg < this.idleMs()) {
      await this.ctx.storage.setAlarm(track.lastMsg + this.idleMs());
      return;
    }
    this.uid ??= (await this.ctx.storage.get<string>('uid')) ?? null;
    const sum = expSummary(track, now);
    this.keep(sum, track);
    this.track = null;
    await this.saveTrack();
    this.flush();
    if (sum) this.sendAll({t: 'exp_done', sum});
  }

  /** Reset, or back from a very long pause: the old session is kept, and a new one starts. */
  private async restart(now: number, recap: boolean) {
    const t = this.track;
    const sum = t ? expSummary(t, now) : null;
    this.keep(sum, t ?? undefined);
    this.track = expFreshTrack(t ?? undefined, now);
    await this.saveTrack();
    this.flush();
    if (sum && recap) this.sendAll({t: 'exp_done', sum, reset: true});
  }
  /** A finished session (a minute or more) goes into your history, with its report link. */
  private keep(sum: ExpSummary | null, t?: ExpTrack) {
    if (!sum || !this.uid) return;
    sum.id = saveSession(this.env, p => this.ctx.waitUntil(p), {
      uid: this.uid,
      sum,
      rec: t ? expRecord(t) : {mn: [], sm: [], pl: []},
      place: '',
    });
  }

  async webSocketClose(ws: WebSocket) {
    const userId = (ws.deserializeAttachment() as {uid?: string} | null)?.uid;
    if (userId && this.ctx.getWebSockets().filter(x => x !== ws).length === 0)
      await this.announce(userId, false);
  }

  /** Tell the open queues this player is in whether they have the app open (for the leader's view). */
  private async announce(userId: string, online: boolean) {
    const rows = await this.env.DB.prepare(
      "SELECT m.queue_id AS id FROM queue_members m JOIN queues q ON q.id = m.queue_id WHERE m.user_id = ? AND q.status != 'closed'",
    )
      .bind(userId)
      .all<{id: string}>();
    await Promise.all(
      rows.results.map(r =>
        this.env.QUEUE.get(this.env.QUEUE.idFromName(r.id))
          .fetch('https://queue/presence', {
            method: 'POST',
            body: JSON.stringify({userId, online}),
          })
          .catch(logError('presence')),
      ),
    );
  }
}
