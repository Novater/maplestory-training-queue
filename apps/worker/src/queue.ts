// One Durable Object per queue. It handles one message at a time, so ordering and
// slot rules need no locks. State is held in memory, saved to the object's own SQLite
// storage in the same step as each change, and sent out as small per-viewer deltas.

import {DurableObject} from 'cloudflare:workers';
import {
  type Action,
  type Entry,
  type Presence,
  type ClientMessage,
  type Effect,
  type ErrorCode,
  type InboxNote,
  LIMITS,
  type MapPreset,
  type Profile,
  type QueueState,
  type ServerMessage,
  VIEW_DIFF_DEPTH,
  apply,
  createQueue,
  entryOfUser,
  diff,
  type ExpTrack,
  expSummary,
  expView,
  newTrack,
  trackRead,
  EXP_PAUSE_MS,
  type ExpSummary,
  EXP_HOLD_MAX_MS,
  EXP_END_IDLE_MS,
  expHold,
  roomPresence,
  expFreshTrack,
  expResume,
  expPlace,
  expMap,
  mapById,
  expRecord,
  guildSeatCounts,
  projectFor,
  summary,
  insideRoom,
  awayLimit,
  ROOM_SELF,
} from '@tq/protocol';
import {expParty, setExpMinute} from '@tq/protocol';
import {roomRow} from './rooms';
import type {Env, Viewer} from './env';
import {randomId} from './env';
import {
  type Lang,
  boardMessage,
  roomMessage,
  botReady,
  botSettings,
  calledDm,
  discordLinks,
  discordLinksAll,
  dm,
  edit,
  fillPost,
  post,
  row,
  timeUpDm,
  textFor,
} from './discord';
import {logError} from './log';
import {saveSession} from './sessions';

/** A Discord DM or post the bot may edit later. */
interface Sent {
  ch: string;
  msg: string;
}
/** A "you're up" DM, edited when the player is seated, marked no-show or leaves. */
interface CallDm extends Sent {
  userId: string;
  lang: Lang;
  channel: number;
  slotTag: string;
}

interface Attachment extends Viewer {
  watchParty: boolean;
  isSubscriber: boolean;
  /** Last version this socket was sent; deltas say which version they build on. */
  sentV: number;
  role: 'leader' | 'member';
  /** Connected from the overlay (shown to the leader as "using the overlay"). */
  overlay?: boolean;
}

const CLOSED_KEEP_MS = 7 * 86_400_000;
const HEARTBEAT_MS = 30 * 60_000;
/** Gone (no overlay or site open, no EXP) this many minutes before someone shows as away. */
const AWAY_GRACE_MIN = 3;

export class QueueObject extends DurableObject<Env> {
  private state: QueueState | null = null;
  private v = 0;
  private subscribers = 0;
  /** Players' app-open state from their alerts connection (refreshed when the leader connects). */
  private appOpen = new Map<string, boolean>();
  /** Who got the current fill ping, so they can be told when it's over. */
  private pingTargets: string[] = [];
  private rate = new Map<WebSocket, number[]>();
  // ---- Discord ----
  /** Players here who linked Discord (the bot can DM them). */
  private discordLinked = new Set<string>();
  /** Players who joined through the bot: told by DM when they're removed or the queue closes. */
  private viaDiscord: string[] = [];
  private callDms: Record<string, CallDm> = {};
  /** Time's-up DMs already sent, per entry: "seatedAt:trainingMin" (extending re-arms it). */
  private timeUps: Record<string, string> = {};
  private fillSent: {pingId: string; posts: Sent[]} | null = null;
  private board: Sent | null = null;
  private boardPending = false;
  /** When the queue last told the lobby it is still here (see heartbeat). */
  private lastBeat = 0;
  private closedAt: number | null = null;
  /** Rooms: when each person inside was last seen gone (not yet marked away). Lost on restart, which only restarts the grace. */
  private goneSince = new Map<string, number>();
  private sweeping = false;
  // ---- EXP sharing (kept per party entry; saved every so often, never in the queue state) ----
  private exp = new Map<string, ExpTrack>();
  private expSaved = new Map<string, number>();
  private expDirty = new Set<string>();
  private expTimer: ReturnType<typeof setTimeout> | null = null;
  private expSweep: ReturnType<typeof setTimeout> | null = null;
  private expLast = new Map<WebSocket, number>();
  private expFixAt = new Map<string, number>();
  private expQuiet = new Set<string>();
  private expWhy = new Map<WebSocket, string>();

  constructor(ctx: DurableObjectState, env: Env) {
    if (env.EXP_MINUTE_MS) setExpMinute(Number(env.EXP_MINUTE_MS)); // test servers only
    super(ctx, env);
    // Heartbeats are answered without waking the object (WebSocket hibernation).
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'),
    );
    void ctx.blockConcurrencyWhile(async () => {
      const sql = ctx.storage.sql;
      sql.exec(
        'CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)',
      );
      sql.exec(
        'CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY, v TEXT NOT NULL)',
      );
      sql.exec(
        'CREATE TABLE IF NOT EXISTS exp (id TEXT PRIMARY KEY, v TEXT NOT NULL)',
      );
      this.load();
      for (const row of sql.exec<{id: string; v: string}>(
        'SELECT id, v FROM exp',
      ))
        this.exp.set(row.id, JSON.parse(row.v));
    });
  }

  // ---------- storage ----------

  private load() {
    const meta: Record<string, unknown> = {};
    for (const row of this.ctx.storage.sql.exec<{k: string; v: string}>(
      'SELECT k, v FROM meta',
    ))
      meta[row.k] = JSON.parse(row.v);
    if (!meta.id) return;
    const entries: QueueState['entries'] = {};
    for (const row of this.ctx.storage.sql.exec<{id: string; v: string}>(
      'SELECT id, v FROM entries',
    ))
      entries[row.id] = JSON.parse(row.v);
    const {
      _v,
      _subs,
      _pingTargets,
      _dj,
      _dms,
      _fill,
      _board,
      _closedAt,
      _tu,
      ...rest
    } = meta;
    this.timeUps = (_tu as Record<string, string>) ?? {};
    this.viaDiscord = (_dj as string[]) ?? [];
    this.callDms = (_dms as Record<string, CallDm>) ?? {};
    this.fillSent = (_fill as typeof this.fillSent) ?? null;
    this.board = (_board as Sent | null) ?? null;
    this.closedAt = (_closedAt as number | null) ?? null;
    this.state = {
      ...(rest as Omit<QueueState, 'entries'>),
      entries,
    } as QueueState;
    this.v = (_v as number) ?? 0;
    this.subscribers = (_subs as number) ?? 0;
    this.pingTargets = (_pingTargets as string[]) ?? [];
  }

  /** Save only what changed: one row per changed entry, one per changed top-level field. */
  private save(previous: QueueState | null, next: QueueState) {
    const sql = this.ctx.storage.sql;
    const put = (k: string, v: unknown) =>
      sql.exec(
        'INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)',
        k,
        JSON.stringify(v),
      );
    for (const operation of diff(previous ?? {}, next, 2)) {
      const [top, key] = operation.p;
      if (top === 'entries' && key) {
        if ('d' in operation) sql.exec('DELETE FROM entries WHERE id = ?', key);
        else
          sql.exec(
            'INSERT OR REPLACE INTO entries (id, v) VALUES (?, ?)',
            key,
            JSON.stringify(next.entries[key]),
          );
      } else if (top === 'entries') {
        sql.exec('DELETE FROM entries');
        for (const [id, e] of Object.entries(next.entries))
          sql.exec(
            'INSERT INTO entries (id, v) VALUES (?, ?)',
            id,
            JSON.stringify(e),
          );
      } else {
        put(top, (next as unknown as Record<string, unknown>)[top]);
      }
    }
    put('_v', this.v);
    put('_pingTargets', this.pingTargets);
  }
  private putMeta(k: string, v: unknown) {
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)',
      k,
      JSON.stringify(v),
    );
  }

  // ---------- HTTP from the Worker ----------

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/init' && request.method === 'POST') {
      if (this.state) return new Response('exists', {status: 409});
      const payload = (await request.json()) as {
        id: string;
        leader: Profile;
        preset: MapPreset;
        world: string;
        channel: number;
        note?: string;
        leaderTakesSpot?: boolean;
        leaderInParty?: boolean;
        autoCall?: boolean;
        room?: {name: string; size: number | null};
      };
      const state = createQueue(
        payload.id,
        payload.leader,
        payload.preset,
        {
          world: payload.world,
          channel: payload.channel,
          note: payload.note,
          leaderTakesSpot: payload.leaderTakesSpot !== false,
          leaderInParty: payload.leaderInParty !== false,
          autoCall: payload.autoCall !== false,
          room: payload.room,
        },
        {now: Date.now(), newId: () => randomId(8)},
      );
      this.v = 1;
      this.save(null, state);
      this.state = state;
      await this.afterChange(null, state);
      // A new room: its host brings the session they were tracking on their own (as when joining one).
      if (state.settings.room)
        for (const e of Object.values(state.entries))
          if (e.userId && e.state === 'party' && !this.exp.has(e.id))
            await this.expTakeFrom(e.id, e.userId);
      return Response.json(summary(state));
    }
    if (url.pathname === '/presence' && request.method === 'POST') {
      const payload = (await request.json()) as {
        userId: string;
        online: boolean;
      };
      if (this.state) {
        const previous = this.presence();
        this.appOpen.set(payload.userId, !!payload.online);
        this.broadcast(
          this.state,
          this.state,
          Date.now(),
          this.subscribers,
          previous,
        );
        if (payload.online && this.state.settings.room)
          this.ctx.waitUntil(this.roomSweep().catch(logError('room sweep')));
      }
      return new Response('ok');
    }
    if (url.pathname === '/subscribers' && request.method === 'POST') {
      const payload = (await request.json()) as {
        userId: string;
        on: boolean;
        count: number;
      };
      const previousSubscribers = this.subscribers;
      this.subscribers = payload.count;
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)',
        '_subs',
        JSON.stringify(payload.count),
      );
      for (const ws of this.ctx.getWebSockets()) {
        const attachment = ws.deserializeAttachment() as Attachment;
        if (attachment.userId === payload.userId) {
          attachment.isSubscriber = payload.on;
          ws.serializeAttachment(attachment);
        }
      }
      if (this.state)
        this.broadcast(this.state, this.state, Date.now(), previousSubscribers);
      return new Response('ok');
    }
    if (url.pathname === '/act' && request.method === 'POST') {
      // An action from the Discord bot, on behalf of a player. Same rules and the same live
      // updates to every open overlay as an action sent from the app.
      if (!this.state) return Response.json({ok: false, error: 'no_queue'});
      const payload = (await request.json()) as {
        userId: string;
        profile: Profile | null;
        act: Action;
        via?: 'discord';
      };
      const result = await this.run(
        {userId: payload.userId, profile: payload.profile},
        payload.act,
        Date.now(),
        false,
        payload.via,
      );
      return Response.json(
        result.ok
          ? {ok: true, view: this.viewFor(payload.userId, payload.profile)}
          : {ok: false, error: result.error},
      );
    }
    if (url.pathname === '/status') {
      if (!this.state) return Response.json({ok: false, error: 'no_queue'});
      const b = (await request.json()) as {
        userId: string;
        profile: Profile | null;
      };
      return Response.json({ok: true, view: this.viewFor(b.userId, b.profile)});
    }
    if (url.pathname === '/summary') {
      return this.state
        ? Response.json(summary(this.state))
        : new Response('not found', {status: 404});
    }
    if (url.pathname === '/ws') {
      if (request.headers.get('upgrade') !== 'websocket')
        return new Response('expected websocket', {status: 426});
      if (!this.state) return new Response('not found', {status: 404});
      const viewer = JSON.parse(request.headers.get('x-viewer')!) as Viewer;
      const isSubscriber = request.headers.get('x-subscriber') === '1';
      const pair = new WebSocketPair();
      const attachment: Attachment = {
        ...viewer,
        watchParty: false,
        isSubscriber,
        sentV: 0,
        role: 'member',
        overlay: request.headers.get('x-client') === 'overlay',
      };
      const previous = this.presence();
      this.ctx.acceptWebSocket(pair[1]);
      if (this.state?.settings.room)
        this.ctx.waitUntil(this.roomSweep().catch(logError('room sweep')));
      await this.armHeartbeat();
      this.sendSnap(pair[1], attachment, Date.now());
      this.broadcast(
        this.state,
        this.state,
        Date.now(),
        this.subscribers,
        previous,
      );
      // The leader just connected: check who has the app open.
      if (attachment.userId === this.state.leaderId)
        this.ctx.waitUntil(
          this.checkApps(
            Object.values(this.state.entries)
              .map(e => e.userId)
              .filter((u): u is string => !!u),
          ),
        );
      return new Response(null, {status: 101, webSocket: pair[0]});
    }
    return new Response('not found', {status: 404});
  }

  // ---------- sockets ----------

  private send(ws: WebSocket, message: ServerMessage) {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      /* socket closing */
    }
  }

  private sendSnap(ws: WebSocket, attachment: Attachment, now: number) {
    const state = this.state!;
    const proj = projectFor(
      state,
      {
        userId: attachment.userId,
        ign: attachment.profile?.ign ?? null,
        watchParty: attachment.watchParty,
        isSubscriber: attachment.isSubscriber,
        now,
      },
      this.subscribers,
      this.presence(),
    );
    attachment.role = proj.role;
    attachment.sentV = this.v;
    ws.serializeAttachment(attachment);
    this.send(
      ws,
      proj.role === 'leader'
        ? {
            t: 'snap',
            v: this.v,
            now,
            role: 'leader',
            state: proj.state,
            subscribers: this.subscribers,
            presence: proj.presence,
          }
        : {t: 'snap', v: this.v, now, role: 'member', state: proj.state},
    );
    if (this.exp.size && this.expSees(attachment))
      this.send(ws, {
        t: 'exp',
        rows: this.expRows([...this.exp.keys()], attachment.userId, now),
        full: true,
      });
  }

  /** Send each socket the diff of what it can see. Members only get their own slice. */
  /**
   * Who can see alerts right now: overlay = the overlay open on this queue; app = the site open
   * anywhere (this queue's page, or any tab via the alerts connection). Ignores a closing socket.
   */
  private presence(except?: WebSocket): Presence {
    const overlay = new Set<string>();
    const appOpenIds = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const attachment = ws.deserializeAttachment() as Attachment | null;
      if (!attachment) continue;
      if (attachment.overlay) overlay.add(attachment.userId);
      else appOpenIds.add(attachment.userId);
    }
    for (const [userId, on] of this.appOpen) if (on) appOpenIds.add(userId);
    for (const u of overlay) appOpenIds.delete(u);
    const discord = [...this.discordLinked]
      .filter(u => !overlay.has(u) && !appOpenIds.has(u))
      .sort();
    return {
      overlay: [...overlay].sort(),
      app: [...appOpenIds].sort(),
      ...(discord.length ? {discord} : {}),
    };
  }

  /** Ask players' alerts connections whether they have the app open. */
  private async checkApps(userIds: string[]) {
    const todo = [...new Set(userIds)];
    if (!todo.length || !this.state) return;
    const results = await Promise.all(
      todo.map(async u => {
        try {
          const r = await this.env.INBOX.get(
            this.env.INBOX.idFromName(u),
          ).fetch('https://inbox/online');
          return [u, ((await r.json()) as {online: boolean}).online] as const;
        } catch {
          return [u, false] as const;
        }
      }),
    );
    const links = botReady(this.env)
      ? await discordLinks(this.env, todo).catch(() => new Map())
      : new Map();
    if (!this.state) return;
    const previous = this.presence();
    for (const [userId, on] of results) this.appOpen.set(userId, on);
    for (const userId of todo) {
      if (links.has(userId)) this.discordLinked.add(userId);
      else this.discordLinked.delete(userId);
    }
    this.broadcast(
      this.state,
      this.state,
      Date.now(),
      this.subscribers,
      previous,
    );
  }

  private broadcast(
    previous: QueueState,
    next: QueueState,
    now: number,
    previousSubscribers = this.subscribers,
    previousPresence?: Presence,
    except?: WebSocket,
  ) {
    const presence = this.presence(except);
    const before0 = previousPresence ?? presence;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const attachment = ws.deserializeAttachment() as Attachment | null;
      if (!attachment) continue;
      const viewerContext = {
        userId: attachment.userId,
        ign: attachment.profile?.ign ?? null,
        watchParty: attachment.watchParty,
        isSubscriber: attachment.isSubscriber,
        now,
      };
      const before = projectFor(
        previous,
        viewerContext,
        previousSubscribers,
        before0,
      );
      const after = projectFor(next, viewerContext, this.subscribers, presence);
      if (before.role !== after.role || attachment.role !== after.role) {
        this.sendSnap(ws, attachment, now);
        continue;
      }
      const operations = diff(before, after, VIEW_DIFF_DEPTH);
      if (!operations.length) continue;
      this.send(ws, {
        t: 'delta',
        from: attachment.sentV,
        v: this.v,
        ops: operations,
      });
      attachment.sentV = this.v;
      ws.serializeAttachment(attachment);
    }
  }

  private limited(ws: WebSocket, now: number): boolean {
    const times = (this.rate.get(ws) ?? []).filter(t => now - t < 60_000);
    times.push(now);
    this.rate.set(ws, times);
    return times.length > LIMITS.actionsPerMinute;
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== 'string' || raw.length > 4096) return;
    let message: ClientMessage;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    const attachment = ws.deserializeAttachment() as Attachment;
    const now = Date.now();
    if (!this.state) {
      this.send(ws, {t: 'gone'});
      return;
    }

    switch (message.t) {
      case 'ping':
        this.send(ws, {t: 'pong', now});
        return;
      case 'sync':
        this.sendSnap(ws, attachment, now);
        return;
      case 'watch_party': {
        const presenceBefore = this.presence();
        const previousProjection = projectFor(
          this.state,
          {...attachment, ign: attachment.profile?.ign ?? null, now},
          this.subscribers,
          presenceBefore,
        );
        attachment.watchParty = !!message.on;
        const nextProj = projectFor(
          this.state,
          {...attachment, ign: attachment.profile?.ign ?? null, now},
          this.subscribers,
          presenceBefore,
        );
        const operations = diff(previousProjection, nextProj, VIEW_DIFF_DEPTH);
        if (operations.length) {
          this.send(ws, {
            t: 'delta',
            from: attachment.sentV,
            v: this.v,
            ops: operations,
          });
        }
        attachment.sentV = this.v;
        ws.serializeAttachment(attachment);
        return;
      }
      case 'exp':
        this.onExp(ws, attachment, message, now);
        return;
      case 'act': {
        if (this.limited(ws, now)) {
          this.send(ws, {t: 'nack', seq: message.seq, error: 'rate_limited'});
          return;
        }
        await this.act(ws, attachment, message.seq, message.act, now);
        return;
      }
    }
  }

  private async act(
    ws: WebSocket,
    attachment: Attachment,
    sequence: number,
    act: Action,
    now: number,
  ) {
    const result = await this.run(
      {userId: attachment.userId, profile: attachment.profile},
      act,
      now,
      attachment.isSubscriber,
      undefined,
      ws,
      sequence,
    );
    if (!result.ok)
      this.send(ws, {t: 'nack', seq: sequence, error: result.error});
  }

  /** Run one action: check the rules, save, send every viewer their update, then side effects. */
  private async run(
    actor: {userId: string; profile: Profile | null},
    act: Action,
    now: number,
    subscriberHint: boolean,
    via?: 'discord',
    ws?: WebSocket,
    sequence?: number,
  ): Promise<{ok: true} | {ok: false; error: ErrorCode}> {
    // Look up the facts the rules need before running them.
    let isSubscriber = subscriberHint;
    if (act?.a === 'accept_fill')
      isSubscriber = await this.isSubscriber(actor.userId);
    let memberProfile: Profile | null = null;
    if (act?.a === 'add_member' && typeof act.userId === 'string')
      memberProfile = await this.env.DB.prepare(
        'SELECT id AS userId, ign, guild FROM users WHERE id = ? AND world = ? AND ign IS NOT NULL',
      )
        .bind(act.userId, this.state!.settings.world)
        .first<Profile>();
    // Re-read: another message may have changed the queue while we waited on the database.
    const base = this.state!;
    const result = apply(base, actor, act, {
      now,
      newId: () => randomId(8),
      isSubscriber,
      memberProfile,
    });
    if (!result.ok) return {ok: false, error: result.error};
    let next = result.state;
    const previousPresence = this.presence(); // before marking anyone reachable on Discord, so the change is sent
    if (via) {
      // Joined through the bot: mark the entry so the leader sees they're reached on Discord.
      const e = entryOfUser(next, actor.userId);
      if (e && e.via !== via)
        next = {...next, entries: {...next.entries, [e.id]: {...e, via}}};
      if (!this.viaDiscord.includes(actor.userId)) {
        this.viaDiscord.push(actor.userId);
        this.putMeta('_dj', this.viaDiscord);
      }
      this.discordLinked.add(actor.userId);
    }
    this.v += 1;
    const effects = result.effects;
    this.save(base, next);
    this.state = next;
    // EXP sessions that just ended: the summary goes out before the overlay hears they left.
    // In a room your session is yours, not the room's: leaving hands it back, and it carries on.
    for (const id of [...this.exp.keys()]) {
      const e = next.entries[id];
      const userId = base.entries[id]?.userId;
      if (!e || e.state !== 'party' || next.status === 'closed') {
        if (next.settings.room && userId) this.expGiveBack(id, userId);
        else this.expEnd(id, true, userId);
      }
    }
    // Walked into a room: bring the session you were training on your own.
    if (next.settings.room && next.status !== 'closed')
      for (const entry of Object.values(next.entries))
        if (
          entry.userId &&
          entry.state === 'party' &&
          base.entries[entry.id]?.state !== 'party' &&
          !this.exp.has(entry.id)
        )
          await this.expTakeFrom(entry.id, entry.userId);
    this.broadcast(base, next, now, this.subscribers, previousPresence);
    if (ws && sequence !== undefined) this.send(ws, {t: 'ack', seq: sequence});
    await this.runEffects(effects);
    await this.afterChange(base, next);
    const joined = Object.values(next.entries)
      .filter(e => e.userId && !base.entries[e.id])
      .map(e => e.userId!);
    if (joined.length) this.ctx.waitUntil(this.checkApps(joined));
    return {ok: true};
  }

  /** What the bot tells a player about their place (the same view the overlay shows them). */
  private viewFor(userId: string, profile: Profile | null) {
    const now = Date.now();
    return projectFor(
      this.state!,
      {
        userId,
        ign: profile?.ign ?? null,
        watchParty: false,
        isSubscriber: false,
        now,
      },
      this.subscribers,
      this.presence(),
    );
  }

  // ---------- EXP sharing ----------

  /** Everyone viewing this queue sees the EXP rows (the party list is visible to them too). */
  private expSees(attachment: Attachment): boolean {
    return !!this.state && !!attachment;
  }
  private expRows(ids: string[], viewer: string, now: number) {
    const rows: Record<string, ReturnType<typeof expView>> = {};
    for (const id of ids) {
      const t = this.exp.get(id);
      rows[id] = t
        ? expView(
            t,
            now,
            this.state?.entries[id]?.userId === viewer,
            !!this.state?.settings.room,
          )
        : null;
    }
    return rows;
  }

  private onExp(
    ws: WebSocket,
    attachment: Attachment,
    message: Extract<ClientMessage, {t: 'exp'}>,
    now: number,
  ) {
    const state = this.state!;
    const entry = entryOfUser(state, attachment.userId);
    if (!entry || entry.state !== 'party' || state.status === 'closed') return;
    if (message.off) {
      this.expEnd(entry.id, true, attachment.userId);
      return;
    } // Stop sharing: saved, and the player is told
    // End session: saved, and the player gets the summary with its report link.
    if (message.end) {
      this.expEnd(entry.id, true, attachment.userId);
      return;
    }
    // Pause, resume, new session (the player's own buttons).
    if (message.hold || message.resume || message.reset) {
      const existingTrack = this.exp.get(entry.id);
      if (!existingTrack) return;
      if (
        message.reset ||
        (message.resume &&
          existingTrack.held &&
          now - existingTrack.held > EXP_HOLD_MAX_MS)
      )
        this.expRestart(entry.id, attachment.userId, now);
      else if (message.hold) expHold(existingTrack, now);
      else expResume(existingTrack, now);
      this.expMark(entry.id);
      this.expSave(entry.id);
      this.expArmSweep();
      return;
    }
    // The player corrected their level: start the session over from this reading (once per 10 s).
    if (
      message.fix &&
      message.r?.lv.length === 1 &&
      /^\d{1,3}$/.test(message.r.lv[0])
    ) {
      if (now - (this.expFixAt.get(entry.id) ?? 0) < 10_000) return;
      this.expFixAt.set(entry.id, now);
      this.exp.set(entry.id, newTrack(now));
      this.expLast.delete(ws);
    }
    // At most one reading every 0.8 s per connection (the overlay reads once a second).
    if (now - (this.expLast.get(ws) ?? 0) < 800) return;
    this.expLast.set(ws, now);
    let track = this.exp.get(entry.id);
    if (!track) {
      track = newTrack(now);
      this.exp.set(entry.id, track);
    }
    if (!track.pl?.length && track.first) this.expHere(track, now);
    // The map: where the player's overlay says they are (read off their minimap, or picked), else the room's.
    if (track.first)
      expMap(
        track,
        now,
        message.map !== undefined
          ? (mapById(message.map)?.id ?? '')
          : (mapById(state.settings.mapId)?.id ?? ''),
        message.map === '',
      );
    if (track.first && message.party !== undefined)
      expParty(track, now, message.party);
    // Readings while paused (the overlay was reloaded, or shared again): that's a resume.
    if (track.held && message.r) {
      if (now - track.held > EXP_HOLD_MAX_MS) {
        this.expRestart(entry.id, attachment.userId, now);
        track = this.exp.get(entry.id)!;
      } else expResume(track, now);
    }
    const before = track.cur ? {lv: track.cur.lv, d: track.death?.at} : null;
    let changed: boolean;
    if (message.lost) {
      changed = !track.lost;
      track.lost = true;
      track.lastMsg = now;
    } else changed = trackRead(track, message.r ?? null, now);
    if (changed) this.expMark(entry.id);
    // Tell the player why nothing shows yet (or that it's fine now), when that changes.
    const reason =
      track.cur && !track.why?.startsWith('the EXP number')
        ? ''
        : (track.why ?? '');
    if (this.expWhy.get(ws) !== reason) {
      this.expWhy.set(ws, reason);
      this.send(ws, {t: 'exp_note', why: reason});
    }
    // Saved every 30 s, and at once on level-ups and deaths.
    const isMilestone =
      !before || before.lv !== track.cur?.lv || before.d !== track.death?.at;
    if (isMilestone || now - (this.expSaved.get(entry.id) ?? 0) > 30_000)
      this.expSave(entry.id);
    void this.armExpIdle(track.lastMsg + this.idleMs());
    this.expArmSweep();
  }

  private expSave(id: string) {
    const t = this.exp.get(id);
    if (t)
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO exp (id, v) VALUES (?, ?)',
        id,
        JSON.stringify(t),
      );
    else this.ctx.storage.sql.exec('DELETE FROM exp WHERE id = ?', id);
    this.expSaved.set(id, Date.now());
  }

  /** Party updates go out together, at most every second. */
  private expMark(id: string) {
    this.expDirty.add(id);
    if (this.expTimer) return;
    this.expTimer = setTimeout(() => this.expFlush(), 1000);
  }
  private expFlush() {
    this.expTimer = null;
    const ids = [...this.expDirty];
    this.expDirty.clear();
    if (!ids.length || !this.state) return;
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = ws.deserializeAttachment() as Attachment | null;
      if (attachment && this.expSees(attachment))
        this.send(ws, {
          t: 'exp',
          rows: this.expRows(ids, attachment.userId, now),
        });
    }
  }
  /** Rows go "paused" when readings stop: check while anyone is sharing. */
  private expArmSweep() {
    if (this.expSweep) return;
    this.expSweep = setTimeout(() => {
      this.expSweep = null;
      const now = Date.now();
      let live = false;
      for (const [id, track] of this.exp) {
        const quiet = now - track.lastMsg > EXP_PAUSE_MS;
        if (quiet && !this.expQuiet.has(id)) {
          this.expQuiet.add(id);
          this.expMark(id);
        }
        if (!quiet) {
          this.expQuiet.delete(id);
          live = true;
          // The rate and time-to-level move with time even when the EXP doesn't (standing still,
          // slow kills): refresh live rows every 2 s, not only when a reading changes.
          if (track.cur) this.expMark(id);
        }
      }
      if (live) this.expArmSweep();
    }, 2_000);
  }

  /** Sessions with no readings for a long while end by themselves (saved, like End). */
  private idleMs() {
    return Number(this.env.EXP_IDLE_MS ?? '') || EXP_END_IDLE_MS;
  }
  private expIdleAt = 0;
  private async armExpIdle(at: number) {
    if (at - this.expIdleAt < 60_000) return;
    this.expIdleAt = at;
    const currentAlarm = await this.ctx.storage.getAlarm();
    if (!currentAlarm || currentAlarm > at) await this.ctx.storage.setAlarm(at);
  }
  private expIdleEnd() {
    const now = Date.now();
    let next = 0;
    for (const [id, track] of [...this.exp]) {
      if (!track.cur) continue;
      if (now - track.lastMsg >= this.idleMs())
        this.expEnd(id, true, this.state?.entries[id]?.userId);
      else
        next = next
          ? Math.min(next, track.lastMsg + this.idleMs())
          : track.lastMsg + this.idleMs();
    }
    this.expIdleAt = 0;
    if (next) void this.armExpIdle(next);
  }

  /** Someone left the party or stopped sharing: their summary, then the row goes. */
  /** Keep a finished session (a minute or more) for "past sessions" and "Today"; 30 days. */
  private expKeep(id: string, sum: ExpSummary | null, track?: ExpTrack) {
    const entry = this.state?.entries[id];
    if (!sum || !entry?.userId || !this.state) return;
    const settings = this.state.settings;
    sum.id = saveSession(this.env, p => this.ctx.waitUntil(p), {
      uid: entry.userId,
      ign: entry.ign ?? null,
      sum,
      rec: track ? expRecord(track) : {mn: [], sm: [], pl: []},
      place: settings.room?.name || settings.mapName || '',
    });
  }
  /** Where this room is, for the session's report. */
  private expHere(t: ExpTrack, now: number) {
    const settings = this.state?.settings;
    if (!settings) return;
    expPlace(t, now, settings.room?.name || settings.mapName || '');
    if (mapById(settings.mapId)) expMap(t, now, settings.mapId);
  }

  private expEnd(id: string, finished: boolean, userId?: string | null) {
    const track = this.exp.get(id);
    if (!track) return;
    const all = expSummary(track, Date.now());
    this.expKeep(id, all, track);
    const sum = finished ? all : null;
    this.exp.delete(id);
    this.expSave(id);
    this.expSaved.delete(id);
    this.expMark(id);
    if (sum && userId)
      for (const ws of this.ctx.getWebSockets()) {
        const attachment = ws.deserializeAttachment() as Attachment | null;
        if (attachment?.userId === userId) this.send(ws, {t: 'exp_done', sum});
      }
  }

  /** Your session from your own inbox (trained alone until now), into this room. */
  private async expTakeFrom(id: string, userId: string) {
    try {
      const inboxResponse = await this.env.INBOX.get(
        this.env.INBOX.idFromName(userId),
      ).fetch('https://inbox/exp/take', {method: 'POST'});
      const {track} = (await inboxResponse.json()) as {track: ExpTrack | null};
      if (!track || this.exp.has(id)) return;
      this.expHere(track, Date.now());
      this.exp.set(id, track);
      this.expSave(id);
      this.expMark(id);
      this.expArmSweep();
    } catch (e) {
      logError('exp take')(e);
    }
  }
  /** Left the room: the session goes back to the player's inbox and carries on there. */
  private expGiveBack(id: string, userId: string) {
    const track = this.exp.get(id);
    if (!track) return;
    this.exp.delete(id);
    this.expSave(id);
    this.expSaved.delete(id);
    this.expMark(id);
    this.ctx.waitUntil(
      this.env.INBOX.get(this.env.INBOX.idFromName(userId))
        .fetch('https://inbox/exp/give', {
          method: 'POST',
          body: JSON.stringify({track: track, userId}),
        })
        .then(() => undefined, logError('exp give')),
    );
  }

  /** Reset (or back from a very long pause): the recap goes to the player, and a new session starts. */
  private expRestart(id: string, userId: string, now: number) {
    const track = this.exp.get(id);
    const sum = track ? expSummary(track, now) : null;
    this.expKeep(id, sum, track);
    const freshTrack = expFreshTrack(track, now);
    this.expHere(freshTrack, now);
    this.exp.set(id, freshTrack);
    this.expSave(id);
    // The fresh numbers go out before the recap, so the card never shows the old session under it.
    this.expMark(id);
    if (this.expTimer) {
      clearTimeout(this.expTimer);
      this.expTimer = null;
    }
    this.expFlush();
    if (sum)
      for (const ws of this.ctx.getWebSockets()) {
        const attachment = ws.deserializeAttachment() as Attachment | null;
        if (attachment?.userId === userId)
          this.send(ws, {t: 'exp_done', sum, reset: true});
      }
  }

  async webSocketClose(ws: WebSocket) {
    this.expLast.delete(ws);
    this.expWhy.delete(ws);
    this.rate.delete(ws);
    if (this.state)
      this.broadcast(
        this.state,
        this.state,
        Date.now(),
        this.subscribers,
        this.presence(),
        ws,
      );
  }
  async webSocketError(ws: WebSocket) {
    this.rate.delete(ws);
  }

  // ---------- side effects ----------

  private async isSubscriber(userId: string): Promise<boolean> {
    const r = await this.env.DB.prepare(
      'SELECT 1 AS x FROM subscriptions WHERE user_id = ? AND queue_id = ?',
    )
      .bind(userId, this.state!.id)
      .first();
    return !!r;
  }

  private async notify(userIds: string[], note: InboxNote) {
    const ids = [...new Set(userIds)];
    await Promise.all(
      ids.map(u =>
        this.env.INBOX.get(this.env.INBOX.idFromName(u))
          .fetch('https://inbox/note', {
            method: 'POST',
            body: JSON.stringify(note),
          })
          .catch(logError('inbox note')),
      ),
    );
    if (botReady(this.env) && ids.length)
      this.ctx.waitUntil(
        this.discordNotify(ids, note).catch(logError('discord notify')),
      );
  }

  // ---------- Discord ----------

  /** Reach players on Discord who can't see the alert in the app right now. */
  private async discordNotify(ids: string[], note: InboxNote) {
    const presence = this.presence();
    const inApp = new Set([...presence.overlay, ...presence.app]);
    if (note.k === 'called') {
      for (const link of await discordLinksAll(
        this.env,
        ids.filter(u => !inApp.has(u)),
      )) {
        const entry = this.state && entryOfUser(this.state, link.userId);
        if (!entry) continue;
        const sent = await dm(
          this.env,
          link.discordId,
          calledDm(link.lang, note, entry.ack, entry.ign, link.userId),
        );
        // Keyed per entry and Discord account: a shared character's DMs all get settled.
        if (sent) {
          this.callDms[`${entry.id}|${link.discordId}`] = {
            ...sent,
            userId: link.userId,
            lang: link.lang,
            channel: note.channel,
            slotTag: note.slotTag,
          };
          this.putMeta('_dms', this.callDms);
        }
      }
    } else if (note.k === 'fill_ping') {
      const posts: Sent[] = [];
      for (const link of await discordLinksAll(
        this.env,
        ids.filter(u => !inApp.has(u)),
      )) {
        const sent = await dm(
          this.env,
          link.discordId,
          fillPost(link.lang, note, null),
        );
        if (sent) posts.push(sent);
      }
      this.fillSent = {
        pingId: note.pingId,
        posts: [
          ...(this.fillSent?.pingId === note.pingId ? this.fillSent.posts : []),
          ...posts,
        ],
      };
      this.putMeta('_fill', this.fillSent);
    } else if (note.k === 'nudge') {
      // A leader's ping goes to Discord too, even if they have the app open.
      for (const link of await discordLinksAll(this.env, ids)) {
        const text = textFor(link.lang);
        const where = note.called
          ? text.nudgeCalled(note.called)
          : note.pos
            ? text.nudgePos(note.pos)
            : '';
        await dm(this.env, link.discordId, {
          content: text.nudge(
            note.leaderIgn,
            note.channel,
            note.mapName,
            where,
          ),
          components: [
            row({type: 2, style: 2, label: text.status, custom_id: 'status'}),
          ],
        });
      }
    } else if (note.k === 'closed' || note.k === 'removed') {
      for (const link of await discordLinksAll(
        this.env,
        ids.filter(u => this.viaDiscord.includes(u) && !inApp.has(u)),
      ))
        await dm(this.env, link.discordId, {
          content:
            note.k === 'closed'
              ? textFor(link.lang).closed(note.channel, note.mapName)
              : textFor(link.lang).removed(note.channel),
        });
    }
  }

  /** A fill ping also goes to the queue channel (with the opt-in role), once. */
  private async fillToChannel(note: Extract<InboxNote, {k: 'fill_ping'}>) {
    const botConfig = await botSettings(this.env);
    if (!botConfig.channelId) return;
    const id = await post(
      this.env,
      botConfig.channelId,
      fillPost('en', note, botConfig.roleId),
    );
    if (!id) return;
    const posts =
      this.fillSent?.pingId === note.pingId ? this.fillSent.posts : [];
    this.fillSent = {
      pingId: note.pingId,
      posts: [...posts, {ch: botConfig.channelId, msg: id}],
    };
    this.putMeta('_fill', this.fillSent);
  }

  /** The ping is over (taken, cancelled or expired): take the button off every copy. */
  private async fillOver(pingId: string, filled: boolean) {
    const fill = this.fillSent;
    if (!fill || fill.pingId !== pingId) return;
    this.fillSent = null;
    this.putMeta('_fill', null);
    const t = textFor('en');
    await Promise.all(
      fill.posts.map(p =>
        edit(this.env, p.ch, p.msg, {
          content: filled ? t.filled : t.pingEnded,
          components: [],
        }),
      ),
    );
  }

  /**
   * The lobby drops queues it hasn't heard about for 2 hours (so abandoned ones disappear). A queue
   * where people are just training changes nothing, so while it's open and anyone has it open, it
   * checks in every 30 minutes to stay listed.
   */
  private async armHeartbeat() {
    if (this.state?.status === 'closed') return;
    const at = Date.now() + HEARTBEAT_MS;
    const currentAlarm = await this.ctx.storage.getAlarm();
    if (!currentAlarm || currentAlarm > at) await this.ctx.storage.setAlarm(at);
  }
  private async heartbeat() {
    const state = this.state;
    if (!state || state.status === 'closed' || !this.ctx.getWebSockets().length)
      return;
    const now = Date.now();
    await this.env.DB.prepare('UPDATE queues SET updated_at = ? WHERE id = ?')
      .bind(now, state.id)
      .run()
      .catch(logError('heartbeat db'));
    if (state.settings.room)
      await roomRow(this.env, state.id, state.settings.room)
        .run()
        .catch(logError('room row'));
    await this.env.LOBBY.get(this.env.LOBBY.idFromName('lobby'))
      .fetch('https://lobby/put', {
        method: 'POST',
        body: JSON.stringify({...summary(state), updatedAt: now}),
      })
      .catch(logError('lobby put'));
    await this.armHeartbeat();
  }

  /** Keep the queue's live board in the Discord channel up to date (at most every few seconds). */
  private async scheduleBoard() {
    if (!botReady(this.env) || this.boardPending) return;
    this.boardPending = true;
    const at = Date.now() + 3000;
    const currentAlarm = await this.ctx.storage.getAlarm();
    if (!currentAlarm || currentAlarm > at) await this.ctx.storage.setAlarm(at);
  }

  private async updateBoard() {
    const state = this.state;
    if (!state) return;
    const botConfig = await botSettings(this.env);
    if (!botConfig.channelId) return;
    const message = state.settings.room
      ? roomMessage(state, this.env.APP_URL, Date.now())
      : boardMessage(state, Date.now());
    if (this.board && this.board.ch === botConfig.channelId) {
      if (await edit(this.env, this.board.ch, this.board.msg, message)) {
        if (state.status === 'closed') {
          this.board = null;
          this.putMeta('_board', null);
        }
        return;
      }
    }
    if (state.status === 'closed') return;
    const id = await post(this.env, botConfig.channelId, message);
    this.board = id ? {ch: botConfig.channelId, msg: id} : null;
    this.putMeta('_board', this.board);
  }

  private async runEffects(effects: Effect[]) {
    for (const effect of effects) {
      if (effect.e === 'notify') {
        if (effect.note.k === 'ping_over') {
          // Tell everyone who got the ping that the spot is taken or the ping was cancelled.
          const pingId = effect.note.pingId;
          const filled =
            !!this.state &&
            !this.state.ping &&
            Object.values(this.state.entries).some(
              e => e.fill && e.state === 'called',
            );
          if (botReady(this.env))
            this.ctx.waitUntil(
              this.fillOver(pingId, filled).catch(logError('discord fill')),
            );
          await this.notify(this.pingTargets, effect.note);
          this.pingTargets = [];
          this.ctx.storage.sql.exec(
            'INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)',
            '_pingTargets',
            '[]',
          );
        } else await this.notify(effect.userIds, effect.note);
      } else if (effect.e === 'fill_ping') {
        let targets = [...effect.lineUserIds];
        if (effect.audience !== 'line') {
          const subscriptions = await this.env.DB.prepare(
            'SELECT user_id FROM subscriptions WHERE queue_id = ?',
          )
            .bind(this.state!.id)
            .all<{user_id: string}>();
          const inQueue = new Set(
            Object.values(this.state!.entries).map(e => e.userId),
          );
          targets.push(
            ...subscriptions.results
              .map(r => r.user_id)
              .filter(u => !inQueue.has(u)),
          );
        }
        targets = [...new Set(targets)];
        this.pingTargets = targets;
        this.ctx.storage.sql.exec(
          'INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)',
          '_pingTargets',
          JSON.stringify(targets),
        );
        await this.notify(targets, effect.note);
        if (botReady(this.env) && effect.note.k === 'fill_ping') {
          const n = effect.note;
          this.ctx.waitUntil(
            this.fillToChannel(n).catch(logError('discord fill ping')),
          );
        }
      }
    }
  }

  /** Keep the queue index, guild seats and lobby in step with the queue. */
  private async afterChange(previous: QueueState | null, state: QueueState) {
    if (state.settings.room)
      this.ctx.waitUntil(this.armSweep().catch(logError('room sweep arm')));
    const sum = summary(state);
    const db = this.env.DB;
    const stmts: D1PreparedStatement[] = [];
    const leaderIgn = sum.leaderIgn;
    if (!previous) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO queues (id, world, channel, map_id, map_name, leader_id, leader_ign, status, slots, party, waiting, created_at, updated_at, types)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, types = excluded.types`,
          )
          .bind(
            state.id,
            state.settings.world,
            state.settings.channel,
            state.settings.mapId,
            state.settings.mapName,
            state.leaderId,
            leaderIgn,
            state.status,
            sum.slots,
            sum.party,
            sum.waiting,
            state.createdAt,
            state.updatedAt,
            JSON.stringify(sum.types ?? []),
          ),
      );
    } else {
      stmts.push(
        db
          .prepare(
            `UPDATE queues SET channel = ?, leader_id = ?, leader_ign = ?, status = ?, slots = ?, party = ?, waiting = ?, updated_at = ?, types = ?,
        closed_at = CASE WHEN ? = 'closed' THEN COALESCE(closed_at, ?) ELSE NULL END WHERE id = ?`,
          )
          .bind(
            state.settings.channel,
            state.leaderId,
            leaderIgn,
            state.status,
            sum.slots,
            sum.party,
            sum.waiting,
            state.updatedAt,
            JSON.stringify(sum.types ?? []),
            state.status,
            state.updatedAt,
            state.id,
          ),
      );
    }
    // Guild seats for this queue (the channel-wide guild limit).
    const before = previous
      ? JSON.stringify(guildSeatCounts(previous)) + previous.settings.channel
      : '';
    const seats = guildSeatCounts(state);
    if (JSON.stringify(seats) + state.settings.channel !== before) {
      stmts.push(
        db.prepare('DELETE FROM guild_seats WHERE queue_id = ?').bind(state.id),
      );
      for (const [g, n] of Object.entries(seats))
        stmts.push(
          db
            .prepare(
              'INSERT INTO guild_seats (queue_id, world, channel, guild, n) VALUES (?, ?, ?, ?, ?)',
            )
            .bind(state.id, state.settings.world, state.settings.channel, g, n),
        );
    }
    // Who is in the queue, so a client can find "my queue" when it starts.
    // Everyone in the queue, plus the leader and co-leaders even when they're outside the party.
    const ids = (q: QueueState) =>
      [
        ...new Set([
          ...Object.values(q.entries)
            .map(e => e.userId)
            .filter((u): u is string => !!u),
          q.leaderId,
          ...Object.keys(q.coLeads ?? {}),
        ]),
      ].sort();
    const members = (q: QueueState | null) =>
      q && q.status !== 'closed' ? ids(q).join(',') : '';
    if (members(previous) !== members(state)) {
      stmts.push(
        db
          .prepare('DELETE FROM queue_members WHERE queue_id = ?')
          .bind(state.id),
      );
      if (state.status !== 'closed')
        for (const u of ids(state))
          stmts.push(
            db
              .prepare(
                'INSERT OR IGNORE INTO queue_members (queue_id, user_id) VALUES (?, ?)',
              )
              .bind(state.id, u),
          );
    }
    if (state.status === 'closed' && previous?.status !== 'closed') {
      stmts.push(
        db
          .prepare('DELETE FROM subscriptions WHERE queue_id = ?')
          .bind(state.id),
      );
      this.closedAt = Date.now();
      this.putMeta('_closedAt', this.closedAt);
      // Don't push back a sooner alarm (a board refresh): alarm() sets the seven-day one after it.
      const currentAlarm = await this.ctx.storage.getAlarm();
      if (!currentAlarm)
        await this.ctx.storage.setAlarm(Date.now() + CLOSED_KEEP_MS);
    }
    if (botReady(this.env) && state.settings.room) await this.scheduleBoard(); // the room's post in the bot's channel
    this.lastBeat = Date.now();
    await this.armHeartbeat();
    await db.batch(stmts);
    // A room's name and size for the lobby, on its own: if that table is missing (a migration that
    // hasn't run), the queue itself is still saved.
    if (state.settings.room)
      await roomRow(this.env, state.id, state.settings.room)
        .run()
        .catch(logError('room row'));
    // Lobby: only when the card would look different.
    const previousSummary = previous ? summary(previous) : null;
    const {updatedAt: _a, ...cmpA} = sum;
    const previousComparable = previousSummary
      ? (({updatedAt: _b, ...r}) => r)(previousSummary)
      : null;
    if (
      !previousComparable ||
      JSON.stringify(cmpA) !== JSON.stringify(previousComparable)
    ) {
      await this.env.LOBBY.get(this.env.LOBBY.idFromName('lobby'))
        .fetch('https://lobby/put', {method: 'POST', body: JSON.stringify(sum)})
        .catch(logError('lobby put'));
    }
  }

  /** Players whose planned time ran out and haven't been asked yet. */
  private timeUpKey = (e: Entry) => `${e.seatedAt}:${e.trainingMin}`;
  private dueTimeUps(): Array<{e: Entry; at: number}> {
    const state = this.state;
    if (!state || state.status === 'closed') return [];
    return Object.values(state.entries)
      .filter(
        e =>
          e.state === 'party' &&
          e.userId &&
          e.trainingMin &&
          e.seatedAt &&
          !e.away &&
          !e.covering &&
          !e.fill &&
          this.timeUps[e.id] !== this.timeUpKey(e),
      )
      .map(e => ({e, at: e.seatedAt! + e.trainingMin! * 60_000}));
  }
  private async scheduleTimeUp() {
    const next = this.dueTimeUps().reduce(
      (m, x) => Math.min(m, x.at),
      Infinity,
    );
    if (!Number.isFinite(next)) return;
    const at = Math.max(next, Date.now() + 1000);
    const currentAlarm = await this.ctx.storage.getAlarm();
    if (!currentAlarm || currentAlarm > at) await this.ctx.storage.setAlarm(at);
  }
  /** DM Discord-linked players whose time is up: +1h, or I'm done. */
  private async sendTimeUps() {
    const state = this.state;
    if (!state) return;
    const now = Date.now();
    const due = this.dueTimeUps().filter(x => x.at <= now + 2000);
    if (!due.length) return;
    for (const {e} of due) this.timeUps[e.id] = this.timeUpKey(e);
    for (const id of Object.keys(this.timeUps))
      if (!state.entries[id]) delete this.timeUps[id];
    this.putMeta('_tu', this.timeUps);
    const links = await discordLinksAll(
      this.env,
      due.map(x => x.e.userId!),
    );
    await Promise.all(
      links.map(link => {
        const entry = due.find(x => x.e.userId === link.userId)!.e;
        return dm(
          this.env,
          link.discordId,
          timeUpDm(
            link.lang,
            state.id,
            entry.slotId ? (state.slots[entry.slotId]?.tag ?? '') : '',
            state.settings.channel,
            entry.ign,
            link.userId,
          ),
        );
      }),
    );
  }

  // ---------- rooms: away people ----------

  /** Has the overlay or the site open, or EXP still coming in. Idle with the overlay open is here. */
  /** Here, or away (gone; or idle 1 h / paused 2 h, from a known time). */
  private presenceOf(
    userId: string,
    entryId: string,
    p: Presence,
    now: number,
  ) {
    return roomPresence({
      open: p.overlay.includes(userId) || p.app.includes(userId),
      track: this.exp.get(entryId),
      now,
      minute: this.minute(),
    });
  }
  /**
   * Mark people away after a short grace, back as soon as they return, and move out anyone away
   * longer than the room allows. Runs once a minute while the room has someone in it.
   */
  private async roomSweep() {
    const initialState = this.state;
    if (
      !initialState?.settings.room ||
      initialState.status === 'closed' ||
      this.sweeping
    )
      return;
    this.sweeping = true;
    try {
      const now = Date.now();
      const presence = this.presence();
      const limit = awayLimit(initialState.settings.room);
      const MIN = this.minute();
      const self = {userId: ROOM_SELF, profile: null};
      for (const entry of insideRoom(initialState)) {
        if (!entry.userId) continue;
        const currentEntry = this.state?.entries[entry.id];
        if (
          !currentEntry ||
          currentEntry.state !== 'party' ||
          this.state?.status === 'closed'
        )
          continue;
        const entryPresence = this.presenceOf(
          entry.userId,
          entry.id,
          presence,
          now,
        );
        if (entryPresence.here) {
          this.goneSince.delete(entry.id);
          if (currentEntry.awayAt)
            await this.run(
              self,
              {a: 'room_away', entryId: entry.id, since: null},
              now,
              false,
            );
          continue;
        }
        // Idle or paused too long: away from when that happened, no grace needed.
        if (!currentEntry.awayAt && entryPresence.since !== undefined) {
          this.goneSince.delete(entry.id);
          await this.run(
            self,
            {a: 'room_away', entryId: entry.id, since: entryPresence.since},
            now,
            false,
          );
          continue;
        }
        if (!currentEntry.awayAt) {
          const since = this.goneSince.get(entry.id) ?? now;
          this.goneSince.set(entry.id, since);
          if (now - since >= AWAY_GRACE_MIN * MIN)
            await this.run(
              self,
              {a: 'room_away', entryId: entry.id, since},
              now,
              false,
            );
          continue;
        }
        if (limit !== null && now - currentEntry.awayAt >= limit * MIN) {
          this.goneSince.delete(entry.id);
          const r = await this.run(
            {userId: entry.userId, profile: null},
            {a: 'leave', away: limit},
            now,
            false,
          );
          if (!r.ok) logError('room away leave')(new Error(r.error));
        }
      }
      for (const id of [...this.goneSince.keys()])
        if (!this.state?.entries[id]) this.goneSince.delete(id);
    } finally {
      this.sweeping = false;
    }
    await this.armSweep();
  }
  /** A minute for the away timers (shorter only in tests). */
  private minute() {
    return Number(this.env.ROOM_MINUTE_MS) > 0
      ? Number(this.env.ROOM_MINUTE_MS)
      : 60_000;
  }
  private async armSweep() {
    const state = this.state;
    if (!state?.settings.room || state.status === 'closed') return;
    const inside = insideRoom(state).filter(e => e.userId);
    // Nothing left to do: everyone's already away and the room never moves anyone out.
    if (
      !inside.length ||
      (awayLimit(state.settings.room) === null &&
        inside.every(e => e.awayAt) &&
        !this.ctx.getWebSockets().length)
    )
      return;
    const at = Date.now() + this.minute();
    const currentAlarm = await this.ctx.storage.getAlarm();
    if (!currentAlarm || currentAlarm > at) await this.ctx.storage.setAlarm(at);
  }

  /** Seven days after closing, the queue's storage is deleted. */
  async alarm() {
    // Board refresh (also after the object was asleep and forgot it had one pending).
    this.boardPending = false;
    if (
      botReady(this.env) &&
      this.state &&
      (this.state.status !== 'closed' || this.board)
    )
      await this.updateBoard().catch(logError('discord board'));
    if (botReady(this.env) && this.state?.status !== 'closed') {
      await this.sendTimeUps().catch(logError('time-up'));
      await this.scheduleTimeUp().catch(logError('time-up schedule'));
    }
    if (this.state?.settings.room && this.state.status !== 'closed')
      await this.roomSweep().catch(logError('room sweep'));
    if (this.state && this.state.status !== 'closed') this.expIdleEnd();
    if (this.state && this.state.status !== 'closed') {
      if (Date.now() - this.lastBeat >= HEARTBEAT_MS - 60_000) {
        this.lastBeat = Date.now();
        await this.heartbeat().catch(logError('heartbeat'));
      } else await this.armHeartbeat();
    }
    if (this.state?.status === 'closed') {
      // The board refresh may have used this alarm: wait out the full seven days.
      const until = (this.closedAt ?? this.state.updatedAt) + CLOSED_KEEP_MS;
      if (Date.now() < until) {
        await this.ctx.storage.setAlarm(until);
        return;
      }
      for (const ws of this.ctx.getWebSockets()) {
        this.send(ws, {t: 'gone'});
        ws.close(1000, 'gone');
      }
      await this.ctx.storage.deleteAll();
      this.state = null;
    }
  }
}
