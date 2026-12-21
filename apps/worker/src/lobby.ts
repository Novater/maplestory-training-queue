// One object holding a summary card per open queue, pushed live to lobby viewers.

import { DurableObject } from 'cloudflare:workers';
import type { LobbyMsg, QueueSummary } from '@tq/protocol';
import type { Env } from './env';
import { api } from './discord';
import { ensureRoomColumn } from './rooms';

/** Private ("Only you can see this") bot replies to delete later: interaction token + when. */
type Expiring = { token: string; at: number };

/** Queues with no activity for this long drop out of the lobby (C7). */
export const STALE_MS = 2 * 3_600_000;

export class LobbyObject extends DurableObject<Env> {
  private queues = new Map<string, QueueSummary>();
  private loaded = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Heartbeats are answered without waking the object (WebSocket hibernation).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  private async ensure() {
    if (this.loaded) return;
    await ensureRoomColumn(this.env);
    const rows = await this.env.DB.prepare(
      `SELECT id, world, channel, map_id AS mapId, map_name AS mapName, leader_ign AS leaderIgn, status, slots, party, waiting, updated_at AS updatedAt, types, room
       FROM queues WHERE status != 'closed' AND updated_at > ?`,
    ).bind(Date.now() - STALE_MS).all<Omit<QueueSummary, 'types' | 'room'> & { types: string | null; room: string | null }>();
    for (const { room, ...q } of rows.results) {
      let types: string[] = [];
      try { types = q.types ? (JSON.parse(q.types) as string[]) : []; } catch { /* old row */ }
      let r: QueueSummary['room'];
      try { r = room ? (JSON.parse(room) as QueueSummary['room']) : undefined; } catch { /* bad row */ }
      this.queues.set(q.id, { ...q, types, ...(r ? { room: r } : {}) });
    }
    this.loaded = true;
  }

  private fresh(now: number) {
    return [...this.queues.values()].filter((q) => now - q.updatedAt < STALE_MS);
  }

  private broadcast(msg: LobbyMsg) {
    const s = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) try { ws.send(s); } catch { /* closing */ }
  }

  async fetch(req: Request): Promise<Response> {
    await this.ensure();
    const url = new URL(req.url);
    if (url.pathname === '/put' && req.method === 'POST') {
      const q = (await req.json()) as QueueSummary;
      if (q.status === 'closed') {
        if (this.queues.delete(q.id)) this.broadcast({ t: 'del', id: q.id });
      } else {
        this.queues.set(q.id, q);
        this.broadcast({ t: 'put', q });
      }
      return new Response('ok');
    }
    if (url.pathname === '/list') return Response.json(this.fresh(Date.now()));
    if (url.pathname === '/expire' && req.method === 'POST') {
      // Tidy up Discord: delete a private bot reply after a while (its token works for 15 minutes).
      const e = (await req.json()) as Expiring;
      const list = ((await this.ctx.storage.get<Expiring[]>('expire')) ?? []).filter((x) => x.at > Date.now() - 10 * 60_000);
      list.push(e);
      await this.ctx.storage.put('expire', list);
      const cur = await this.ctx.storage.getAlarm();
      const next = Math.min(...list.map((x) => x.at));
      if (!cur || cur > next) await this.ctx.storage.setAlarm(next);
      return new Response('ok');
    }
    if (url.pathname === '/ws') {
      if (req.headers.get('upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].send(JSON.stringify({ t: 'lobby', queues: this.fresh(Date.now()) } satisfies LobbyMsg));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    return new Response('not found', { status: 404 });
  }


  async alarm() {
    const now = Date.now();
    const list = (await this.ctx.storage.get<Expiring[]>('expire')) ?? [];
    const due = list.filter((x) => x.at <= now + 1000);
    const rest = list.filter((x) => x.at > now + 1000);
    await Promise.all(due.map((x) => fetch(`${api(this.env)}/webhooks/${this.env.DISCORD_CLIENT_ID}/${x.token}/messages/@original`, { method: 'DELETE', headers: { authorization: `Bot ${this.env.DISCORD_BOT_TOKEN}` } }).catch(() => undefined)));
    await this.ctx.storage.put('expire', rest);
    if (rest.length) await this.ctx.storage.setAlarm(Math.min(...rest.map((x) => x.at)));
  }
}
