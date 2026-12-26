// One object holding a summary card per open queue, pushed live to lobby viewers.

import {DurableObject} from 'cloudflare:workers';
import type {LobbyMessage, QueueSummary} from '@tq/protocol';
import type {Env} from './env';
import {api} from './discord';
import {logError} from './log';

/** Private ("Only you can see this") bot replies to delete later: interaction token + when. */
type Expiring = {token: string; at: number};

/** Queues with no activity for this long drop out of the lobby (C7). */
const STALE_MS = 2 * 3_600_000;

export class LobbyObject extends DurableObject<Env> {
  private queues = new Map<string, QueueSummary>();
  private loaded = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Heartbeats are answered without waking the object (WebSocket hibernation).
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'),
    );
  }

  private async ensure() {
    if (this.loaded) return;
    type Row = Omit<QueueSummary, 'types' | 'room'> & {
      types: string | null;
      room: string | null;
    };
    const cols =
      'q.id, q.world, q.channel, q.map_id AS mapId, q.map_name AS mapName, q.leader_ign AS leaderIgn, q.status, q.slots, q.party, q.waiting, q.updated_at AS updatedAt, q.types';
    const since = Date.now() - STALE_MS;
    const rows = await this.env.DB.prepare(
      `SELECT ${cols}, r.room FROM queues q LEFT JOIN queue_rooms r ON r.queue_id = q.id WHERE q.status != 'closed' AND q.updated_at > ?`,
    )
      .bind(since)
      .all<Row>()
      // Before migration 0015 has run: the list without room names (rooms fill in as they check in).
      .catch(e => {
        logError('lobby load rooms')(e);
        return this.env.DB.prepare(
          `SELECT ${cols}, NULL AS room FROM queues q WHERE q.status != 'closed' AND q.updated_at > ?`,
        )
          .bind(since)
          .all<Row>();
      });
    for (const {room, ...q} of rows.results) {
      let types: string[] = [];
      try {
        types = q.types ? (JSON.parse(q.types) as string[]) : [];
      } catch {
        /* old row */
      }
      let r: QueueSummary['room'];
      try {
        r = room ? (JSON.parse(room) as QueueSummary['room']) : undefined;
      } catch {
        /* bad row */
      }
      this.queues.set(q.id, {...q, types, ...(r ? {room: r} : {})});
    }
    this.loaded = true;
  }

  private fresh(now: number) {
    return [...this.queues.values()].filter(q => now - q.updatedAt < STALE_MS);
  }

  private broadcast(message: LobbyMessage) {
    const s = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets())
      try {
        ws.send(s);
      } catch {
        /* closing */
      }
  }

  async fetch(request: Request): Promise<Response> {
    await this.ensure();
    const url = new URL(request.url);
    if (url.pathname === '/put' && request.method === 'POST') {
      const q = (await request.json()) as QueueSummary;
      if (q.status === 'closed') {
        if (this.queues.delete(q.id)) this.broadcast({t: 'del', id: q.id});
      } else {
        this.queues.set(q.id, q);
        this.broadcast({t: 'put', q});
      }
      return new Response('ok');
    }
    if (url.pathname === '/list') return Response.json(this.fresh(Date.now()));
    if (url.pathname === '/expire' && request.method === 'POST') {
      // Tidy up Discord: delete a private bot reply after a while (its token works for 15 minutes).
      const expiring = (await request.json()) as Expiring;
      const list = (
        (await this.ctx.storage.get<Expiring[]>('expire')) ?? []
      ).filter(x => x.at > Date.now() - 10 * 60_000);
      list.push(expiring);
      await this.ctx.storage.put('expire', list);
      const currentAlarm = await this.ctx.storage.getAlarm();
      const next = Math.min(...list.map(x => x.at));
      if (!currentAlarm || currentAlarm > next)
        await this.ctx.storage.setAlarm(next);
      return new Response('ok');
    }
    if (url.pathname === '/ws') {
      if (request.headers.get('upgrade') !== 'websocket')
        return new Response('expected websocket', {status: 426});
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].send(
        JSON.stringify({
          t: 'lobby',
          queues: this.fresh(Date.now()),
        } satisfies LobbyMessage),
      );
      return new Response(null, {status: 101, webSocket: pair[0]});
    }
    return new Response('not found', {status: 404});
  }

  async alarm() {
    const now = Date.now();
    const list = (await this.ctx.storage.get<Expiring[]>('expire')) ?? [];
    const due = list.filter(x => x.at <= now + 1000);
    const rest = list.filter(x => x.at > now + 1000);
    await Promise.all(
      due.map(x =>
        fetch(
          `${api(this.env)}/webhooks/${this.env.DISCORD_CLIENT_ID}/${x.token}/messages/@original`,
          {
            method: 'DELETE',
            headers: {authorization: `Bot ${this.env.DISCORD_BOT_TOKEN}`},
          },
        ).catch(logError('discord cleanup')),
      ),
    );
    await this.ctx.storage.put('expire', rest);
    if (rest.length)
      await this.ctx.storage.setAlarm(Math.min(...rest.map(x => x.at)));
  }
}
