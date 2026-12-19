// One object holding a summary card per open queue, pushed live to lobby viewers.

import { DurableObject } from 'cloudflare:workers';
import type { LobbyMsg, QueueSummary } from '@tq/protocol';
import type { Env } from './env';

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
    const rows = await this.env.DB.prepare(
      `SELECT id, world, channel, map_id AS mapId, map_name AS mapName, leader_ign AS leaderIgn, status, slots, party, waiting, updated_at AS updatedAt, types
       FROM queues WHERE status != 'closed' AND updated_at > ?`,
    ).bind(Date.now() - STALE_MS).all<Omit<QueueSummary, 'types'> & { types: string | null }>();
    for (const q of rows.results) {
      let types: string[] = [];
      try { types = q.types ? (JSON.parse(q.types) as string[]) : []; } catch { /* old row */ }
      this.queues.set(q.id, { ...q, types });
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
    if (url.pathname === '/ws') {
      if (req.headers.get('upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].send(JSON.stringify({ t: 'lobby', queues: this.fresh(Date.now()) } satisfies LobbyMsg));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    return new Response('not found', { status: 404 });
  }

}
