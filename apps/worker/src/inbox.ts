// One object per player. Any queue can drop a note here (you're called, fill ping,
// channel changed, queue closed); it goes out over the one socket the player keeps open.

import { DurableObject } from 'cloudflare:workers';
import type { InboxMsg, InboxNote } from '@tq/protocol';
import type { Env } from './env';
import { randomId } from './env';

/** Notes newer than this are replayed to a socket that connects late. */
const REPLAY_MS = 5 * 60_000;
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
    if (url.pathname === '/ws') {
      if (req.headers.get('upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      const now = Date.now();
      for (const n of await this.list()) if (now - n.at < REPLAY_MS) pair[1].send(JSON.stringify({ t: 'note', ...n } satisfies InboxMsg));
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    return new Response('not found', { status: 404 });
  }

}
