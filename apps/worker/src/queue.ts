// One Durable Object per queue. It handles one message at a time, so ordering and
// slot rules need no locks. State is held in memory, saved to the object's own SQLite
// storage in the same step as each change, and sent out as small per-viewer deltas.

import {DurableObject} from 'cloudflare:workers';
import {
  type Action,
  type Entry,
  type Presence,
  type ClientMsg,
  type Effect,
  type ErrorCode,
  type InboxNote,
  LIMITS,
  type MapPreset,
  type Profile,
  type QueueState,
  type ServerMsg,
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
  boardMsg,
  roomMsg,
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
  tx,
} from './discord';
import {logErr} from './log';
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
    ctx.blockConcurrencyWhile(async () => {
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
  private save(prev: QueueState | null, next: QueueState) {
    const sql = this.ctx.storage.sql;
    const put = (k: string, v: unknown) =>
      sql.exec(
        'INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)',
        k,
        JSON.stringify(v),
      );
    for (const op of diff(prev ?? {}, next, 2)) {
      const [top, key] = op.p;
      if (top === 'entries' && key) {
        if ('d' in op) sql.exec('DELETE FROM entries WHERE id = ?', key);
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

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/init' && req.method === 'POST') {
      if (this.state) return new Response('exists', {status: 409});
      const b = (await req.json()) as {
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
      const s = createQueue(
        b.id,
        b.leader,
        b.preset,
        {
          world: b.world,
          channel: b.channel,
          note: b.note,
          leaderTakesSpot: b.leaderTakesSpot !== false,
          leaderInParty: b.leaderInParty !== false,
          autoCall: b.autoCall !== false,
          room: b.room,
        },
        {now: Date.now(), newId: () => randomId(8)},
      );
      this.v = 1;
      this.save(null, s);
      this.state = s;
      await this.afterChange(null, s);
      // A new room: its host brings the session they were tracking on their own (as when joining one).
      if (s.settings.room)
        for (const e of Object.values(s.entries))
          if (e.userId && e.state === 'party' && !this.exp.has(e.id))
            await this.expTakeFrom(e.id, e.userId);
      return Response.json(summary(s));
    }
    if (url.pathname === '/presence' && req.method === 'POST') {
      const b = (await req.json()) as {userId: string; online: boolean};
      if (this.state) {
        const prev = this.presence();
        this.appOpen.set(b.userId, !!b.online);
        this.broadcast(
          this.state,
          this.state,
          Date.now(),
          this.subscribers,
          prev,
        );
        if (b.online && this.state.settings.room)
          this.ctx.waitUntil(this.roomSweep().catch(logErr('room sweep')));
      }
      return new Response('ok');
    }
    if (url.pathname === '/subscribers' && req.method === 'POST') {
      const b = (await req.json()) as {
        userId: string;
        on: boolean;
        count: number;
      };
      const prevSubs = this.subscribers;
      this.subscribers = b.count;
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)',
        '_subs',
        JSON.stringify(b.count),
      );
      for (const ws of this.ctx.getWebSockets()) {
        const att = ws.deserializeAttachment() as Attachment;
        if (att.userId === b.userId) {
          att.isSubscriber = b.on;
          ws.serializeAttachment(att);
        }
      }
      if (this.state)
        this.broadcast(this.state, this.state, Date.now(), prevSubs);
      return new Response('ok');
    }
    if (url.pathname === '/act' && req.method === 'POST') {
      // An action from the Discord bot, on behalf of a player. Same rules and the same live
      // updates to every open overlay as an action sent from the app.
      if (!this.state) return Response.json({ok: false, error: 'no_queue'});
      const b = (await req.json()) as {
        userId: string;
        profile: Profile | null;
        act: Action;
        via?: 'discord';
      };
      const r = await this.run(
        {userId: b.userId, profile: b.profile},
        b.act,
        Date.now(),
        false,
        b.via,
      );
      return Response.json(
        r.ok
          ? {ok: true, view: this.viewFor(b.userId, b.profile)}
          : {ok: false, error: r.error},
      );
    }
    if (url.pathname === '/status') {
      if (!this.state) return Response.json({ok: false, error: 'no_queue'});
      const b = (await req.json()) as {userId: string; profile: Profile | null};
      return Response.json({ok: true, view: this.viewFor(b.userId, b.profile)});
    }
    if (url.pathname === '/summary') {
      return this.state
        ? Response.json(summary(this.state))
        : new Response('not found', {status: 404});
    }
    if (url.pathname === '/ws') {
      if (req.headers.get('upgrade') !== 'websocket')
        return new Response('expected websocket', {status: 426});
      if (!this.state) return new Response('not found', {status: 404});
      const viewer = JSON.parse(req.headers.get('x-viewer')!) as Viewer;
      const isSubscriber = req.headers.get('x-subscriber') === '1';
      const pair = new WebSocketPair();
      const att: Attachment = {
        ...viewer,
        watchParty: false,
        isSubscriber,
        sentV: 0,
        role: 'member',
        overlay: req.headers.get('x-client') === 'overlay',
      };
      const prev = this.presence();
      this.ctx.acceptWebSocket(pair[1]);
      if (this.state?.settings.room)
        this.ctx.waitUntil(this.roomSweep().catch(logErr('room sweep')));
      await this.armHeartbeat();
      this.sendSnap(pair[1], att, Date.now());
      this.broadcast(
        this.state,
        this.state,
        Date.now(),
        this.subscribers,
        prev,
      );
      // The leader just connected: check who has the app open.
      if (att.userId === this.state.leaderId)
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

  private send(ws: WebSocket, msg: ServerMsg) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* socket closing */
    }
  }

  private sendSnap(ws: WebSocket, att: Attachment, now: number) {
    const s = this.state!;
    const proj = projectFor(
      s,
      {
        userId: att.userId,
        ign: att.profile?.ign ?? null,
        watchParty: att.watchParty,
        isSubscriber: att.isSubscriber,
        now,
      },
      this.subscribers,
      this.presence(),
    );
    att.role = proj.role;
    att.sentV = this.v;
    ws.serializeAttachment(att);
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
    if (this.exp.size && this.expSees(att))
      this.send(ws, {
        t: 'exp',
        rows: this.expRows([...this.exp.keys()], att.userId, now),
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
    const app = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const att = ws.deserializeAttachment() as Attachment | null;
      if (!att) continue;
      if (att.overlay) overlay.add(att.userId);
      else app.add(att.userId);
    }
    for (const [u, on] of this.appOpen) if (on) app.add(u);
    for (const u of overlay) app.delete(u);
    const discord = [...this.discordLinked]
      .filter(u => !overlay.has(u) && !app.has(u))
      .sort();
    return {
      overlay: [...overlay].sort(),
      app: [...app].sort(),
      ...(discord.length ? {discord} : {}),
    };
  }

  /** Ask players' alerts connections whether they have the app open. */
  private async checkApps(userIds: string[]) {
    const todo = [...new Set(userIds)];
    if (!todo.length || !this.state) return;
    const res = await Promise.all(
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
    const prev = this.presence();
    for (const [u, on] of res) this.appOpen.set(u, on);
    for (const u of todo) {
      if (links.has(u)) this.discordLinked.add(u);
      else this.discordLinked.delete(u);
    }
    this.broadcast(this.state, this.state, Date.now(), this.subscribers, prev);
  }

  private broadcast(
    prev: QueueState,
    next: QueueState,
    now: number,
    prevSubs = this.subscribers,
    prevPresence?: Presence,
    except?: WebSocket,
  ) {
    const presence = this.presence(except);
    const before0 = prevPresence ?? presence;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const att = ws.deserializeAttachment() as Attachment | null;
      if (!att) continue;
      const vc = {
        userId: att.userId,
        ign: att.profile?.ign ?? null,
        watchParty: att.watchParty,
        isSubscriber: att.isSubscriber,
        now,
      };
      const before = projectFor(prev, vc, prevSubs, before0);
      const after = projectFor(next, vc, this.subscribers, presence);
      if (before.role !== after.role || att.role !== after.role) {
        this.sendSnap(ws, att, now);
        continue;
      }
      const ops = diff(before, after, VIEW_DIFF_DEPTH);
      if (!ops.length) continue;
      this.send(ws, {t: 'delta', from: att.sentV, v: this.v, ops});
      att.sentV = this.v;
      ws.serializeAttachment(att);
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
    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const att = ws.deserializeAttachment() as Attachment;
    const now = Date.now();
    if (!this.state) {
      this.send(ws, {t: 'gone'});
      return;
    }

    switch (msg.t) {
      case 'ping':
        this.send(ws, {t: 'pong', now});
        return;
      case 'sync':
        this.sendSnap(ws, att, now);
        return;
      case 'watch_party': {
        const ov = this.presence();
        const prevProj = projectFor(
          this.state,
          {...att, ign: att.profile?.ign ?? null, now},
          this.subscribers,
          ov,
        );
        att.watchParty = !!msg.on;
        const nextProj = projectFor(
          this.state,
          {...att, ign: att.profile?.ign ?? null, now},
          this.subscribers,
          ov,
        );
        const ops = diff(prevProj, nextProj, VIEW_DIFF_DEPTH);
        if (ops.length) {
          this.send(ws, {t: 'delta', from: att.sentV, v: this.v, ops});
        }
        att.sentV = this.v;
        ws.serializeAttachment(att);
        return;
      }
      case 'exp':
        this.onExp(ws, att, msg, now);
        return;
      case 'act': {
        if (this.limited(ws, now)) {
          this.send(ws, {t: 'nack', seq: msg.seq, error: 'rate_limited'});
          return;
        }
        await this.act(ws, att, msg.seq, msg.act, now);
        return;
      }
    }
  }

  private async act(
    ws: WebSocket,
    att: Attachment,
    seq: number,
    act: Action,
    now: number,
  ) {
    const r = await this.run(
      {userId: att.userId, profile: att.profile},
      act,
      now,
      att.isSubscriber,
      undefined,
      ws,
      seq,
    );
    if (!r.ok) this.send(ws, {t: 'nack', seq, error: r.error});
  }

  /** Run one action: check the rules, save, send every viewer their update, then side effects. */
  private async run(
    actor: {userId: string; profile: Profile | null},
    act: Action,
    now: number,
    subscriberHint: boolean,
    via?: 'discord',
    ws?: WebSocket,
    seq?: number,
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
    const r = apply(base, actor, act, {
      now,
      newId: () => randomId(8),
      isSubscriber,
      memberProfile,
    });
    if (!r.ok) return {ok: false, error: r.error};
    let next = r.state;
    const prevPresence = this.presence(); // before marking anyone reachable on Discord, so the change is sent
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
    const effects = r.effects;
    this.save(base, next);
    this.state = next;
    // EXP sessions that just ended: the summary goes out before the overlay hears they left.
    // In a room your session is yours, not the room's: leaving hands it back, and it carries on.
    for (const id of [...this.exp.keys()]) {
      const e = next.entries[id];
      const uid = base.entries[id]?.userId;
      if (!e || e.state !== 'party' || next.status === 'closed') {
        if (next.settings.room && uid) this.expGiveBack(id, uid);
        else this.expEnd(id, true, uid);
      }
    }
    // Walked into a room: bring the session you were training on your own.
    if (next.settings.room && next.status !== 'closed')
      for (const e of Object.values(next.entries))
        if (
          e.userId &&
          e.state === 'party' &&
          base.entries[e.id]?.state !== 'party' &&
          !this.exp.has(e.id)
        )
          await this.expTakeFrom(e.id, e.userId);
    this.broadcast(base, next, now, this.subscribers, prevPresence);
    if (ws && seq !== undefined) this.send(ws, {t: 'ack', seq});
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
  private expSees(att: Attachment): boolean {
    return !!this.state && !!att;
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
    att: Attachment,
    msg: Extract<ClientMsg, {t: 'exp'}>,
    now: number,
  ) {
    const s = this.state!;
    const e = entryOfUser(s, att.userId);
    if (!e || e.state !== 'party' || s.status === 'closed') return;
    if (msg.off) {
      this.expEnd(e.id, true, att.userId);
      return;
    } // Stop sharing: saved, and the player is told
    // End session: saved, and the player gets the summary with its report link.
    if (msg.end) {
      this.expEnd(e.id, true, att.userId);
      return;
    }
    // Pause, resume, new session (the player's own buttons).
    if (msg.hold || msg.resume || msg.reset) {
      const t0 = this.exp.get(e.id);
      if (!t0) return;
      if (
        msg.reset ||
        (msg.resume && t0.held && now - t0.held > EXP_HOLD_MAX_MS)
      )
        this.expRestart(e.id, att.userId, now);
      else if (msg.hold) expHold(t0, now);
      else expResume(t0, now);
      this.expMark(e.id);
      this.expSave(e.id);
      this.expArmSweep();
      return;
    }
    // The player corrected their level: start the session over from this reading (once per 10 s).
    if (msg.fix && msg.r?.lv.length === 1 && /^\d{1,3}$/.test(msg.r.lv[0])) {
      if (now - (this.expFixAt.get(e.id) ?? 0) < 10_000) return;
      this.expFixAt.set(e.id, now);
      this.exp.set(e.id, newTrack(now));
      this.expLast.delete(ws);
    }
    // At most one reading every 0.8 s per connection (the overlay reads once a second).
    if (now - (this.expLast.get(ws) ?? 0) < 800) return;
    this.expLast.set(ws, now);
    let t = this.exp.get(e.id);
    if (!t) {
      t = newTrack(now);
      this.exp.set(e.id, t);
    }
    if (!t.pl?.length && t.first) this.expHere(t, now);
    // The map: where the player's overlay says they are (read off their minimap, or picked), else the room's.
    if (t.first)
      expMap(
        t,
        now,
        msg.map !== undefined
          ? (mapById(msg.map)?.id ?? '')
          : (mapById(s.settings.mapId)?.id ?? ''),
        msg.map === '',
      );
    if (t.first && msg.party !== undefined) expParty(t, now, msg.party);
    // Readings while paused (the overlay was reloaded, or shared again): that's a resume.
    if (t.held && msg.r) {
      if (now - t.held > EXP_HOLD_MAX_MS) {
        this.expRestart(e.id, att.userId, now);
        t = this.exp.get(e.id)!;
      } else expResume(t, now);
    }
    const was = t.cur ? {lv: t.cur.lv, d: t.death?.at} : null;
    let changed: boolean;
    if (msg.lost) {
      changed = !t.lost;
      t.lost = true;
      t.lastMsg = now;
    } else changed = trackRead(t, msg.r ?? null, now);
    if (changed) this.expMark(e.id);
    // Tell the player why nothing shows yet (or that it's fine now), when that changes.
    const why =
      t.cur && !t.why?.startsWith('the EXP number') ? '' : (t.why ?? '');
    if (this.expWhy.get(ws) !== why) {
      this.expWhy.set(ws, why);
      this.send(ws, {t: 'exp_note', why});
    }
    // Saved every 30 s, and at once on level-ups and deaths.
    const big = !was || was.lv !== t.cur?.lv || was.d !== t.death?.at;
    if (big || now - (this.expSaved.get(e.id) ?? 0) > 30_000)
      this.expSave(e.id);
    void this.armExpIdle(t.lastMsg + this.idleMs());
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
      const att = ws.deserializeAttachment() as Attachment | null;
      if (att && this.expSees(att))
        this.send(ws, {t: 'exp', rows: this.expRows(ids, att.userId, now)});
    }
  }
  /** Rows go "paused" when readings stop: check while anyone is sharing. */
  private expArmSweep() {
    if (this.expSweep) return;
    this.expSweep = setTimeout(() => {
      this.expSweep = null;
      const now = Date.now();
      let live = false;
      for (const [id, t] of this.exp) {
        const quiet = now - t.lastMsg > EXP_PAUSE_MS;
        if (quiet && !this.expQuiet.has(id)) {
          this.expQuiet.add(id);
          this.expMark(id);
        }
        if (!quiet) {
          this.expQuiet.delete(id);
          live = true;
          // The rate and time-to-level move with time even when the EXP doesn't (standing still,
          // slow kills): refresh live rows every 2 s, not only when a reading changes.
          if (t.cur) this.expMark(id);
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
    const cur = await this.ctx.storage.getAlarm();
    if (!cur || cur > at) await this.ctx.storage.setAlarm(at);
  }
  private expIdleEnd() {
    const now = Date.now();
    let next = 0;
    for (const [id, t] of [...this.exp]) {
      if (!t.cur) continue;
      if (now - t.lastMsg >= this.idleMs())
        this.expEnd(id, true, this.state?.entries[id]?.userId);
      else
        next = next
          ? Math.min(next, t.lastMsg + this.idleMs())
          : t.lastMsg + this.idleMs();
    }
    this.expIdleAt = 0;
    if (next) void this.armExpIdle(next);
  }

  /** Someone left the party or stopped sharing: their summary, then the row goes. */
  /** Keep a finished session (a minute or more) for "past sessions" and "Today"; 30 days. */
  private expKeep(id: string, sum: ExpSummary | null, t?: ExpTrack) {
    const e = this.state?.entries[id];
    if (!sum || !e?.userId || !this.state) return;
    const st = this.state.settings;
    sum.id = saveSession(this.env, p => this.ctx.waitUntil(p), {
      uid: e.userId,
      ign: e.ign ?? null,
      sum,
      rec: t ? expRecord(t) : {mn: [], sm: [], pl: []},
      place: st.room?.name || st.mapName || '',
    });
  }
  /** Where this room is, for the session's report. */
  private expHere(t: ExpTrack, now: number) {
    const st = this.state?.settings;
    if (!st) return;
    expPlace(t, now, st.room?.name || st.mapName || '');
    if (mapById(st.mapId)) expMap(t, now, st.mapId);
  }

  private expEnd(id: string, finished: boolean, userId?: string | null) {
    const t = this.exp.get(id);
    if (!t) return;
    const all = expSummary(t, Date.now());
    this.expKeep(id, all, t);
    const sum = finished ? all : null;
    this.exp.delete(id);
    this.expSave(id);
    this.expSaved.delete(id);
    this.expMark(id);
    if (sum && userId)
      for (const ws of this.ctx.getWebSockets()) {
        const att = ws.deserializeAttachment() as Attachment | null;
        if (att?.userId === userId) this.send(ws, {t: 'exp_done', sum});
      }
  }

  /** Your session from your own inbox (trained alone until now), into this room. */
  private async expTakeFrom(id: string, userId: string) {
    try {
      const r = await this.env.INBOX.get(
        this.env.INBOX.idFromName(userId),
      ).fetch('https://inbox/exp/take', {method: 'POST'});
      const {track} = (await r.json()) as {track: ExpTrack | null};
      if (!track || this.exp.has(id)) return;
      this.expHere(track, Date.now());
      this.exp.set(id, track);
      this.expSave(id);
      this.expMark(id);
      this.expArmSweep();
    } catch (e) {
      logErr('exp take')(e);
    }
  }
  /** Left the room: the session goes back to the player's inbox and carries on there. */
  private expGiveBack(id: string, userId: string) {
    const t = this.exp.get(id);
    if (!t) return;
    this.exp.delete(id);
    this.expSave(id);
    this.expSaved.delete(id);
    this.expMark(id);
    this.ctx.waitUntil(
      this.env.INBOX.get(this.env.INBOX.idFromName(userId))
        .fetch('https://inbox/exp/give', {
          method: 'POST',
          body: JSON.stringify({track: t, userId}),
        })
        .then(() => undefined, logErr('exp give')),
    );
  }

  /** Reset (or back from a very long pause): the recap goes to the player, and a new session starts. */
  private expRestart(id: string, userId: string, now: number) {
    const t = this.exp.get(id);
    const sum = t ? expSummary(t, now) : null;
    this.expKeep(id, sum, t);
    const nt = expFreshTrack(t, now);
    this.expHere(nt, now);
    this.exp.set(id, nt);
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
        const att = ws.deserializeAttachment() as Attachment | null;
        if (att?.userId === userId)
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
          .catch(logErr('inbox note')),
      ),
    );
    if (botReady(this.env) && ids.length)
      this.ctx.waitUntil(
        this.discordNotify(ids, note).catch(logErr('discord notify')),
      );
  }

  // ---------- Discord ----------

  /** Reach players on Discord who can't see the alert in the app right now. */
  private async discordNotify(ids: string[], note: InboxNote) {
    const p = this.presence();
    const inApp = new Set([...p.overlay, ...p.app]);
    if (note.k === 'called') {
      for (const l of await discordLinksAll(
        this.env,
        ids.filter(u => !inApp.has(u)),
      )) {
        const e = this.state && entryOfUser(this.state, l.userId);
        if (!e) continue;
        const sent = await dm(
          this.env,
          l.discordId,
          calledDm(l.lang, note, e.ack, e.ign, l.userId),
        );
        // Keyed per entry and Discord account: a shared character's DMs all get settled.
        if (sent) {
          this.callDms[`${e.id}|${l.discordId}`] = {
            ...sent,
            userId: l.userId,
            lang: l.lang,
            channel: note.channel,
            slotTag: note.slotTag,
          };
          this.putMeta('_dms', this.callDms);
        }
      }
    } else if (note.k === 'fill_ping') {
      const posts: Sent[] = [];
      for (const l of await discordLinksAll(
        this.env,
        ids.filter(u => !inApp.has(u)),
      )) {
        const sent = await dm(
          this.env,
          l.discordId,
          fillPost(l.lang, note, null),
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
      for (const l of await discordLinksAll(this.env, ids)) {
        const t = tx(l.lang);
        const where = note.called
          ? t.nudgeCalled(note.called)
          : note.pos
            ? t.nudgePos(note.pos)
            : '';
        await dm(this.env, l.discordId, {
          content: t.nudge(note.leaderIgn, note.channel, note.mapName, where),
          components: [
            row({type: 2, style: 2, label: t.status, custom_id: 'status'}),
          ],
        });
      }
    } else if (note.k === 'closed' || note.k === 'removed') {
      for (const l of await discordLinksAll(
        this.env,
        ids.filter(u => this.viaDiscord.includes(u) && !inApp.has(u)),
      ))
        await dm(this.env, l.discordId, {
          content:
            note.k === 'closed'
              ? tx(l.lang).closed(note.channel, note.mapName)
              : tx(l.lang).removed(note.channel),
        });
    }
  }

  /** A fill ping also goes to the queue channel (with the opt-in role), once. */
  private async fillToChannel(note: Extract<InboxNote, {k: 'fill_ping'}>) {
    const st = await botSettings(this.env);
    if (!st.channelId) return;
    const id = await post(
      this.env,
      st.channelId,
      fillPost('en', note, st.roleId),
    );
    if (!id) return;
    const posts =
      this.fillSent?.pingId === note.pingId ? this.fillSent.posts : [];
    this.fillSent = {
      pingId: note.pingId,
      posts: [...posts, {ch: st.channelId, msg: id}],
    };
    this.putMeta('_fill', this.fillSent);
  }

  /** The ping is over (taken, cancelled or expired): take the button off every copy. */
  private async fillOver(pingId: string, filled: boolean) {
    const f = this.fillSent;
    if (!f || f.pingId !== pingId) return;
    this.fillSent = null;
    this.putMeta('_fill', null);
    const t = tx('en');
    await Promise.all(
      f.posts.map(p =>
        edit(this.env, p.ch, p.msg, {
          content: filled ? t.filled : t.pingEnded,
          components: [],
        }),
      ),
    );
  }

  /** Edit "you're up" DMs once the call is settled (seated, no-show, left). */
  private async settleCallDms(prev: QueueState | null, s: QueueState) {
    const done = Object.entries(this.callDms).filter(
      ([key]) => s.entries[key.split('|')[0]]?.state !== 'called',
    );
    if (!done.length) return;
    for (const [id] of done) delete this.callDms[id];
    this.putMeta('_dms', this.callDms);
    await Promise.all(
      done.map(([key, d]) => {
        const id = key.split('|')[0];
        const e = s.entries[id];
        const t = tx(d.lang);
        const before = prev?.entries[id];
        const gone =
          !e &&
          !!before &&
          Object.values(s.log ?? {})
            .slice(-4)
            .some(x => x.text.startsWith(`${before.ign} didn’t show`));
        const text =
          e?.state === 'party'
            ? t.seated(
                e.slotId ? (s.slots[e.slotId]?.tag ?? d.slotTag) : d.slotTag,
                d.channel,
                e.ign,
              )
            : e?.state === 'waiting' || gone
              ? t.noShow(d.channel)
              : before?.ack === false && !e
                ? t.noShow(d.channel)
                : t.left(d.channel);
        // Seated: the DM keeps an "I'm done" button for when they finish.
        const comps =
          e?.state === 'party' && s.status !== 'closed'
            ? [
                row({
                  type: 2,
                  style: 4,
                  label: t.imDone,
                  custom_id: `done|${s.id}|${d.userId}`,
                }),
              ]
            : [];
        return edit(this.env, d.ch, d.msg, {content: text, components: comps});
      }),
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
    const cur = await this.ctx.storage.getAlarm();
    if (!cur || cur > at) await this.ctx.storage.setAlarm(at);
  }
  private async heartbeat() {
    const s = this.state;
    if (!s || s.status === 'closed' || !this.ctx.getWebSockets().length) return;
    const now = Date.now();
    await this.env.DB.prepare('UPDATE queues SET updated_at = ? WHERE id = ?')
      .bind(now, s.id)
      .run()
      .catch(logErr('heartbeat db'));
    if (s.settings.room)
      await roomRow(this.env, s.id, s.settings.room)
        .run()
        .catch(logErr('room row'));
    await this.env.LOBBY.get(this.env.LOBBY.idFromName('lobby'))
      .fetch('https://lobby/put', {
        method: 'POST',
        body: JSON.stringify({...summary(s), updatedAt: now}),
      })
      .catch(logErr('lobby put'));
    await this.armHeartbeat();
  }

  /** Keep the queue's live board in the Discord channel up to date (at most every few seconds). */
  private async scheduleBoard() {
    if (!botReady(this.env) || this.boardPending) return;
    this.boardPending = true;
    const at = Date.now() + 3000;
    const cur = await this.ctx.storage.getAlarm();
    if (!cur || cur > at) await this.ctx.storage.setAlarm(at);
  }

  private async updateBoard() {
    const s = this.state;
    if (!s) return;
    const st = await botSettings(this.env);
    if (!st.channelId) return;
    const msg = s.settings.room
      ? roomMsg(s, this.env.APP_URL, Date.now())
      : boardMsg(s, Date.now());
    if (this.board && this.board.ch === st.channelId) {
      if (await edit(this.env, this.board.ch, this.board.msg, msg)) {
        if (s.status === 'closed') {
          this.board = null;
          this.putMeta('_board', null);
        }
        return;
      }
    }
    if (s.status === 'closed') return;
    const id = await post(this.env, st.channelId, msg);
    this.board = id ? {ch: st.channelId, msg: id} : null;
    this.putMeta('_board', this.board);
  }

  private async runEffects(effects: Effect[]) {
    for (const ef of effects) {
      if (ef.e === 'notify') {
        if (ef.note.k === 'ping_over') {
          // Tell everyone who got the ping that the spot is taken or the ping was cancelled.
          const pingId = ef.note.pingId;
          const filled =
            !!this.state &&
            !this.state.ping &&
            Object.values(this.state.entries).some(
              e => e.fill && e.state === 'called',
            );
          if (botReady(this.env))
            this.ctx.waitUntil(
              this.fillOver(pingId, filled).catch(logErr('discord fill')),
            );
          await this.notify(this.pingTargets, ef.note);
          this.pingTargets = [];
          this.ctx.storage.sql.exec(
            'INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)',
            '_pingTargets',
            '[]',
          );
        } else await this.notify(ef.userIds, ef.note);
      } else if (ef.e === 'fill_ping') {
        let targets = [...ef.lineUserIds];
        if (ef.audience !== 'line') {
          const subs = await this.env.DB.prepare(
            'SELECT user_id FROM subscriptions WHERE queue_id = ?',
          )
            .bind(this.state!.id)
            .all<{user_id: string}>();
          const inQueue = new Set(
            Object.values(this.state!.entries).map(e => e.userId),
          );
          targets.push(
            ...subs.results.map(r => r.user_id).filter(u => !inQueue.has(u)),
          );
        }
        targets = [...new Set(targets)];
        this.pingTargets = targets;
        this.ctx.storage.sql.exec(
          'INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)',
          '_pingTargets',
          JSON.stringify(targets),
        );
        await this.notify(targets, ef.note);
        if (botReady(this.env) && ef.note.k === 'fill_ping') {
          const n = ef.note;
          this.ctx.waitUntil(
            this.fillToChannel(n).catch(logErr('discord fill ping')),
          );
        }
      }
    }
  }

  /** Keep the queue index, guild seats and lobby in step with the queue. */
  private async afterChange(prev: QueueState | null, s: QueueState) {
    if (s.settings.room)
      this.ctx.waitUntil(this.armSweep().catch(logErr('room sweep arm')));
    const sum = summary(s);
    const db = this.env.DB;
    const stmts: D1PreparedStatement[] = [];
    const leaderIgn = sum.leaderIgn;
    if (!prev) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO queues (id, world, channel, map_id, map_name, leader_id, leader_ign, status, slots, party, waiting, created_at, updated_at, types)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, types = excluded.types`,
          )
          .bind(
            s.id,
            s.settings.world,
            s.settings.channel,
            s.settings.mapId,
            s.settings.mapName,
            s.leaderId,
            leaderIgn,
            s.status,
            sum.slots,
            sum.party,
            sum.waiting,
            s.createdAt,
            s.updatedAt,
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
            s.settings.channel,
            s.leaderId,
            leaderIgn,
            s.status,
            sum.slots,
            sum.party,
            sum.waiting,
            s.updatedAt,
            JSON.stringify(sum.types ?? []),
            s.status,
            s.updatedAt,
            s.id,
          ),
      );
    }
    // Guild seats for this queue (the channel-wide guild limit).
    const before = prev
      ? JSON.stringify(guildSeatCounts(prev)) + prev.settings.channel
      : '';
    const seats = guildSeatCounts(s);
    if (JSON.stringify(seats) + s.settings.channel !== before) {
      stmts.push(
        db.prepare('DELETE FROM guild_seats WHERE queue_id = ?').bind(s.id),
      );
      for (const [g, n] of Object.entries(seats))
        stmts.push(
          db
            .prepare(
              'INSERT INTO guild_seats (queue_id, world, channel, guild, n) VALUES (?, ?, ?, ?, ?)',
            )
            .bind(s.id, s.settings.world, s.settings.channel, g, n),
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
    if (members(prev) !== members(s)) {
      stmts.push(
        db.prepare('DELETE FROM queue_members WHERE queue_id = ?').bind(s.id),
      );
      if (s.status !== 'closed')
        for (const u of ids(s))
          stmts.push(
            db
              .prepare(
                'INSERT OR IGNORE INTO queue_members (queue_id, user_id) VALUES (?, ?)',
              )
              .bind(s.id, u),
          );
    }
    if (s.status === 'closed' && prev?.status !== 'closed') {
      stmts.push(
        db.prepare('DELETE FROM subscriptions WHERE queue_id = ?').bind(s.id),
      );
      this.closedAt = Date.now();
      this.putMeta('_closedAt', this.closedAt);
      // Don't push back a sooner alarm (a board refresh): alarm() sets the seven-day one after it.
      const cur = await this.ctx.storage.getAlarm();
      if (!cur) await this.ctx.storage.setAlarm(Date.now() + CLOSED_KEEP_MS);
    }
    if (botReady(this.env) && s.settings.room) await this.scheduleBoard(); // the room's post in the bot's channel
    this.lastBeat = Date.now();
    await this.armHeartbeat();
    await db.batch(stmts);
    // A room's name and size for the lobby, on its own: if that table is missing (a migration that
    // hasn't run), the queue itself is still saved.
    if (s.settings.room)
      await roomRow(this.env, s.id, s.settings.room)
        .run()
        .catch(logErr('room row'));
    // Lobby: only when the card would look different.
    const prevSum = prev ? summary(prev) : null;
    const {updatedAt: _a, ...cmpA} = sum;
    const cmpB = prevSum ? (({updatedAt: _b, ...r}) => r)(prevSum) : null;
    if (!cmpB || JSON.stringify(cmpA) !== JSON.stringify(cmpB)) {
      await this.env.LOBBY.get(this.env.LOBBY.idFromName('lobby'))
        .fetch('https://lobby/put', {method: 'POST', body: JSON.stringify(sum)})
        .catch(logErr('lobby put'));
    }
  }

  /** Players whose planned time ran out and haven't been asked yet. */
  private timeUpKey = (e: Entry) => `${e.seatedAt}:${e.trainingMin}`;
  private dueTimeUps(): Array<{e: Entry; at: number}> {
    const s = this.state;
    if (!s || s.status === 'closed') return [];
    return Object.values(s.entries)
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
    const cur = await this.ctx.storage.getAlarm();
    if (!cur || cur > at) await this.ctx.storage.setAlarm(at);
  }
  /** DM Discord-linked players whose time is up: +1h, or I'm done. */
  private async sendTimeUps() {
    const s = this.state;
    if (!s) return;
    const now = Date.now();
    const due = this.dueTimeUps().filter(x => x.at <= now + 2000);
    if (!due.length) return;
    for (const {e} of due) this.timeUps[e.id] = this.timeUpKey(e);
    for (const id of Object.keys(this.timeUps))
      if (!s.entries[id]) delete this.timeUps[id];
    this.putMeta('_tu', this.timeUps);
    const links = await discordLinksAll(
      this.env,
      due.map(x => x.e.userId!),
    );
    await Promise.all(
      links.map(l => {
        const e = due.find(x => x.e.userId === l.userId)!.e;
        return dm(
          this.env,
          l.discordId,
          timeUpDm(
            l.lang,
            s.id,
            e.slotId ? (s.slots[e.slotId]?.tag ?? '') : '',
            s.settings.channel,
            e.ign,
            l.userId,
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
    const s0 = this.state;
    if (!s0?.settings.room || s0.status === 'closed' || this.sweeping) return;
    this.sweeping = true;
    try {
      const now = Date.now();
      const p = this.presence();
      const limit = awayLimit(s0.settings.room);
      const MIN = this.minute();
      const self = {userId: ROOM_SELF, profile: null};
      for (const e of insideRoom(s0)) {
        if (!e.userId) continue;
        const cur = this.state?.entries[e.id];
        if (!cur || cur.state !== 'party' || this.state?.status === 'closed')
          continue;
        const pr = this.presenceOf(e.userId, e.id, p, now);
        if (pr.here) {
          this.goneSince.delete(e.id);
          if (cur.awayAt)
            await this.run(
              self,
              {a: 'room_away', entryId: e.id, since: null},
              now,
              false,
            );
          continue;
        }
        // Idle or paused too long: away from when that happened, no grace needed.
        if (!cur.awayAt && pr.since !== undefined) {
          this.goneSince.delete(e.id);
          await this.run(
            self,
            {a: 'room_away', entryId: e.id, since: pr.since},
            now,
            false,
          );
          continue;
        }
        if (!cur.awayAt) {
          const since = this.goneSince.get(e.id) ?? now;
          this.goneSince.set(e.id, since);
          if (now - since >= AWAY_GRACE_MIN * MIN)
            await this.run(
              self,
              {a: 'room_away', entryId: e.id, since},
              now,
              false,
            );
          continue;
        }
        if (limit !== null && now - cur.awayAt >= limit * MIN) {
          this.goneSince.delete(e.id);
          const r = await this.run(
            {userId: e.userId, profile: null},
            {a: 'leave', away: limit},
            now,
            false,
          );
          if (!r.ok) logErr('room away leave')(new Error(r.error));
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
    const s = this.state;
    if (!s?.settings.room || s.status === 'closed') return;
    const inside = insideRoom(s).filter(e => e.userId);
    // Nothing left to do: everyone's already away and the room never moves anyone out.
    if (
      !inside.length ||
      (awayLimit(s.settings.room) === null &&
        inside.every(e => e.awayAt) &&
        !this.ctx.getWebSockets().length)
    )
      return;
    const at = Date.now() + this.minute();
    const cur = await this.ctx.storage.getAlarm();
    if (!cur || cur > at) await this.ctx.storage.setAlarm(at);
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
      await this.updateBoard().catch(logErr('discord board'));
    if (botReady(this.env) && this.state?.status !== 'closed') {
      await this.sendTimeUps().catch(logErr('time-up'));
      await this.scheduleTimeUp().catch(logErr('time-up schedule'));
    }
    if (this.state?.settings.room && this.state.status !== 'closed')
      await this.roomSweep().catch(logErr('room sweep'));
    if (this.state && this.state.status !== 'closed') this.expIdleEnd();
    if (this.state && this.state.status !== 'closed') {
      if (Date.now() - this.lastBeat >= HEARTBEAT_MS - 60_000) {
        this.lastBeat = Date.now();
        await this.heartbeat().catch(logErr('heartbeat'));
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
