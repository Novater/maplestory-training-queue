// One object per player. Any queue can drop a note here (you're called, fill ping,
// channel changed, queue closed); it goes out over the one socket the player keeps open.

import { DurableObject } from 'cloudflare:workers';
import type { InboxMsg, InboxNote } from '@tq/protocol';
import type { Env, Viewer } from './env';
import { randomId } from './env';
import { logErr } from './log';

/** Notes newer than this are replayed to a socket that connects late. */
const REPLAY_MS = 5 * 60_000;
/** "You left a room after being away": people see it when they come back, often much later. */
const AWAY_REPLAY_MS = 12 * 3_600_000;
const replayFor = (n: InboxNote) => (n.k === 'removed' && n.away ? AWAY_REPLAY_MS : REPLAY_MS);
const KEEP = 20;

interface Stored { id: string; at: number; note: InboxNote }

export class InboxObject extends DurableObject<Env> {
  private notes: Stored[] | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Heartbeats are answered without waking the object (WebSocket hibernation).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  private async list(): Promise<Stored[]> {
    if (!this.notes) this.notes = (await this.ctx.storage.get<Stored[]>('notes')) ?? [];
    return this.notes;
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/note' && req.method === 'POST') {
      const note = (await req.json()) as InboxNote;
      const item: Stored = { id: randomId(10), at: Date.now(), note };
      const notes = [...(await this.list()), item].slice(-KEEP);
      this.notes = notes;
      await this.ctx.storage.put('notes', notes);
      const msg = JSON.stringify({ t: 'note', ...item } satisfies InboxMsg);
      for (const ws of this.ctx.getWebSockets()) try { ws.send(msg); } catch { /* closing */ }
      return new Response('ok');
    }
    if (url.pathname === '/online') return Response.json({ online: this.ctx.getWebSockets().length > 0 });
    if (url.pathname === '/ws') {
      if (req.headers.get('upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
      const uid = (JSON.parse(req.headers.get('x-viewer') ?? '{}') as Partial<Viewer>).userId ?? null;
      const pair = new WebSocketPair();
      const first = this.ctx.getWebSockets().length === 0;
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ uid });
      if (first && uid) this.ctx.waitUntil(this.announce(uid, true));
      const now = Date.now();
      for (const n of await this.list()) if (now - n.at < replayFor(n.note)) pair[1].send(JSON.stringify({ t: 'note', ...n } satisfies InboxMsg));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    return new Response('not found', { status: 404 });
  }

  async webSocketClose(ws: WebSocket) {
    const uid = (ws.deserializeAttachment() as { uid?: string } | null)?.uid;
    if (uid && this.ctx.getWebSockets().filter((x) => x !== ws).length === 0) await this.announce(uid, false);
  }

  /** Tell the open queues this player is in whether they have the app open (for the leader's view). */
  private async announce(userId: string, online: boolean) {
    const rows = await this.env.DB.prepare("SELECT m.queue_id AS id FROM queue_members m JOIN queues q ON q.id = m.queue_id WHERE m.user_id = ? AND q.status != 'closed'")
      .bind(userId).all<{ id: string }>();
    await Promise.all(rows.results.map((r) =>
      this.env.QUEUE.get(this.env.QUEUE.idFromName(r.id)).fetch('https://queue/presence', { method: 'POST', body: JSON.stringify({ userId, online }) }).catch(logErr('presence'))));
  }
}
