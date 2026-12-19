import { evictDurableObject } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { InboxMsg, LobbyMsg, ServerMsg } from '@tq/protocol';

const E = env as unknown as { DB: D1Database };
const worker = (exports as unknown as { default: Fetcher }).default;
const BASE = 'http://localhost:8787';

async function invite(code: string, uses = 10, admin = false) {
  await E.DB.prepare('INSERT OR REPLACE INTO invites (code, uses_left, expires_at, grants_admin, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(code, uses, Date.now() + 86_400_000, admin ? 1 : 0, Date.now()).run();
}

/** Signs in a dev account and returns its session cookie. */
async function signIn(name: string, code: string | null = 'TESTCD23'): Promise<string> {
  const r = await worker.fetch(`${BASE}/auth/dev?name=${name}${code ? `&invite=${code}` : ''}`, { redirect: 'manual' });
  const set = r.headers.get('set-cookie') ?? '';
  const m = set.match(/sid=([^;]+)/);
  if (!m) throw new Error(`sign-in failed: ${r.headers.get('location')}`);
  return `sid=${m[1]}`;
}

async function api(cookie: string, path: string, init: RequestInit = {}) {
  return worker.fetch(`${BASE}${path}`, { ...init, headers: { cookie, 'content-type': 'application/json', ...(init.headers ?? {}) } });
}

async function player(name: string, guild: string | null = null) {
  const cookie = await signIn(name);
  const r = await api(cookie, '/api/profile', { method: 'PUT', body: JSON.stringify({ ign: name[0].toUpperCase() + name.slice(1), guild }) });
  expect(r.status).toBe(200);
  const me = (await r.json()) as { userId: string };
  return { cookie, userId: me.userId };
}

/** A socket that records every message and can wait for one matching a test. */
async function socket<T = ServerMsg>(cookie: string, path: string) {
  const r = await worker.fetch(`${BASE}${path}`, { headers: { upgrade: 'websocket', cookie } });
  expect(r.status).toBe(101);
  const ws = r.webSocket!;
  ws.accept();
  const msgs: T[] = [];
  const waiters: Array<{ f: (m: T) => boolean; res: (m: T) => void }> = [];
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data as string) as T;
    msgs.push(m);
    for (const w of [...waiters]) if (w.f(m)) { waiters.splice(waiters.indexOf(w), 1); w.res(m); }
  });
  const next = (f: (m: T) => boolean, ms = 3000) =>
    new Promise<T>((res, rej) => {
      const hit = msgs.find(f);
      if (hit) { msgs.splice(msgs.indexOf(hit), 1); return res(hit); }
      const t = setTimeout(() => rej(new Error(`timeout waiting on ${path}; got ${JSON.stringify(msgs.slice(-3))}`)), ms);
      waiters.push({ f, res: (m) => { clearTimeout(t); msgs.splice(msgs.indexOf(m), 1); res(m); } });
    });
  let seq = 0;
  const act = async (a: object) => {
    const s = ++seq;
    ws.send(JSON.stringify({ t: 'act', seq: s, act: a }));
    return next((m) => (m as ServerMsg).t !== undefined && ['ack', 'nack'].includes((m as ServerMsg).t) && (m as { seq?: number }).seq === s) as Promise<ServerMsg>;
  };
  return { ws, msgs, next, act, send: (o: object) => ws.send(JSON.stringify(o)) };
}

async function createQueue(cookie: string, channel = 7, mapId = 'perilous-descent-iii') {
  const r = await api(cookie, '/api/queues', { method: 'POST', body: JSON.stringify({ mapId, channel, note: 'no leech' }) });
  expect(r.status).toBe(200);
  return ((await r.json()) as { id: string }).id;
}

describe('sign-in and invites', () => {
  it('needs an invite for a new account, and spends a use', async () => {
    await invite('TESTCD23', 1);
    const r = await worker.fetch(`${BASE}/auth/dev?name=nocode`, { redirect: 'manual' });
    expect(r.headers.get('location')).toContain('error=invite_required');
    await signIn('first');
    const again = await worker.fetch(`${BASE}/auth/dev?name=second&invite=TESTCD23`, { redirect: 'manual' });
    expect(again.headers.get('location')).toContain('error=bad_invite');
    // An existing account signs in without a code.
    await signIn('first', null);
  });
  it('accepts codes typed in lower case with dashes', async () => {
    await invite('TESTCD23');
    const r = await worker.fetch(`${BASE}/auth/dev?name=dashy&invite=test-cd23`, { redirect: 'manual' });
    expect(r.headers.get('set-cookie')).toContain('sid=');
  });
  it('rejects requests without a session, and bad IGNs', async () => {
    expect((await worker.fetch(`${BASE}/api/me`)).status).toBe(401);
    await invite('TESTCD23');
    const c = await signIn('ignt');
    expect((await api(c, '/api/profile', { method: 'PUT', body: JSON.stringify({ ign: 'bad name' }) })).status).toBe(400);
  });
  it('keeps IGNs unique per world', async () => {
    await invite('TESTCD23');
    await player('dupe');
    const c = await signIn('dupe2');
    const r = await api(c, '/api/profile', { method: 'PUT', body: JSON.stringify({ ign: 'DUPE' }) });
    expect(r.status).toBe(409);
  });
  it('admins create invites; members cannot', async () => {
    await invite('ADMNCD23', 1, true);
    const admin = await signIn('boss', 'ADMNCD23');
    const r = await api(admin, '/api/admin/invites', { method: 'POST', body: JSON.stringify({ uses: 3, days: 2 }) });
    const { code } = (await r.json()) as { code: string };
    expect(code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    const member = await signIn('pleb', code);
    expect((await api(member, '/api/admin/invites')).status).toBe(403);
  });
});

describe('code-only sign-in', () => {
  const post = (code: string, extra: Record<string, string> = {}, headers: Record<string, string> = {}) =>
    worker.fetch(`${BASE}/auth/code`, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': extra.ip ?? '1.1.1.1', ...headers }, body: JSON.stringify({ code, ...extra }) });
  const cookieOf = (r: Response) => (r.headers.get('set-cookie') ?? '').match(/sid=[^;]+/)?.[0] ?? '';

  it('a one-use invite becomes the player\'s key on every device', async () => {
    await invite('PQ2R3STU', 1);
    const first = await post('pq2r-3stu');
    expect(first.status).toBe(200);
    expect(((await first.json()) as { newKey: string | null }).newKey).toBeNull();
    const meA = (await (await api(cookieOf(first), '/api/me')).json()) as { userId: string };
    // Same code on a second device signs in to the same account.
    const second = await post('PQ2R3STU');
    const meB = (await (await api(cookieOf(second), '/api/me')).json()) as { userId: string };
    expect(meB.userId).toBe(meA.userId);
  });

  it('opening the app renews the sign-in cookie', async () => {
    await invite('RSTU2345', 1);
    const c = cookieOf(await post('RSTU2345'));
    const me = await api(c, '/api/me');
    expect(me.headers.get('set-cookie')).toMatch(/sid=.+Max-Age=2592000/);
  });

  it('a shared invite gives each player their own new key', async () => {
    await invite('VWXY2345', 3);
    const r = (await (await post('VWXY2345')).json()) as { newKey: string };
    expect(r.newKey).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    const back = await post(r.newKey);
    expect(back.status).toBe(200);
  });

  it('wrong codes are refused and slowed down', async () => {
    let last: Response | null = null;
    for (let i = 0; i < 21; i++) last = await post('ZZZZZZZZ', { ip: '9.9.9.9' });
    expect(last!.status).toBe(429);
    expect((await post('ZZZZZZZZ', { ip: '8.8.8.8' })).status).toBe(401);
  });

  it('gives the overlay app its token, and an admin can reset a lost key', async () => {
    await invite('ABCD2345', 1, true);
    const adm = (await (await post('ABCD2345', { client: 'overlay' })).json()) as { token: string };
    const auth = { authorization: `Bearer ${adm.token}`, 'content-type': 'application/json' };
    await worker.fetch(`${BASE}/api/profile`, { method: 'PUT', headers: auth, body: JSON.stringify({ ign: 'Keymaster' }) });
    await invite('EFGH2345', 1);
    const p = await post('EFGH2345');
    await api(cookieOf(p), '/api/profile', { method: 'PUT', body: JSON.stringify({ ign: 'Forgetful' }) });
    const reset = (await (await worker.fetch(`${BASE}/api/admin/reset-key`, { method: 'POST', headers: auth, body: JSON.stringify({ ign: 'forgetful' }) })).json()) as { key: string };
    expect((await post('EFGH2345')).status).toBe(401); // old key stops working
    expect((await api(cookieOf(p), '/api/me')).status).toBe(401); // and old sessions end
    expect((await post(reset.key)).status).toBe(200);
  });
});

describe('admin player list', () => {
  it('lists registered players with role, queue and last visit; members cannot see it', async () => {
    await invite('PQRY2345', 1, true);
    const adm = await signIn('listadmin', 'PQRY2345');
    await api(adm, '/api/profile', { method: 'PUT', body: JSON.stringify({ ign: 'Lister' }) });
    await invite('TESTCD23');
    const p = await player('listed', 'Glade');
    await api(p.cookie, '/api/me');
    const rows = (await (await api(adm, '/api/admin/players')).json()) as Array<{ ign: string; role: string; guild: string | null; lastSeen: number | null; joinedAt: number }>;
    const me = rows.find((r) => r.ign === 'Lister')!;
    const them = rows.find((r) => r.ign === 'Listed')!;
    expect(me.role).toBe('admin');
    expect(them).toMatchObject({ role: 'member', guild: 'Glade' });
    expect(them.lastSeen).toBeGreaterThan(0);
    expect((await api(p.cookie, '/api/admin/players')).status).toBe(403);
  });
});

describe('admin roles and the player picker', () => {
  it('admins can promote and demote others, not themselves; members cannot', async () => {
    await invite('RWAD2345', 1, true);
    const adm = await signIn('roleadmin', 'RWAD2345');
    await api(adm, '/api/profile', { method: 'PUT', body: JSON.stringify({ ign: 'RoleBoss' }) });
    await invite('TESTCD23');
    const p = await player('promo');
    const rows = (await (await api(adm, '/api/admin/players')).json()) as Array<{ id: string; ign: string; role: string }>;
    const them = rows.find((r) => r.ign === 'Promo')!;
    const self = rows.find((r) => r.ign === 'RoleBoss')!;
    const setRole = (c: string, userId: string, role: string) => api(c, '/api/admin/role', { method: 'POST', body: JSON.stringify({ userId, role }) });
    expect((await setRole(p.cookie, them.id, 'admin')).status).toBe(403);
    expect((await setRole(adm, self.id, 'member')).status).toBe(400);
    expect((await setRole(adm, them.id, 'admin')).status).toBe(200);
    expect(((await (await api(p.cookie, '/api/me')).json()) as { admin: boolean }).admin).toBe(true);
    expect((await api(p.cookie, '/api/admin/players')).status).toBe(200);
    expect((await setRole(p.cookie, self.id, 'member')).status).toBe(200); // the new admin can change others too
    expect(((await (await api(adm, '/api/me')).json()) as { admin: boolean }).admin).toBe(false);
  });
  it('any signed-in player can list registered players (profile fields only)', async () => {
    await invite('TESTCD23');
    const p = await player('picker', 'Glade');
    const rows = (await (await api(p.cookie, '/api/players')).json()) as Array<Record<string, unknown>>;
    const mine = rows.find((r) => r.ign === 'Picker')!;
    expect(Object.keys(mine).sort()).toEqual(['guild', 'ign', 'userId']);
  });
});

describe('group invite link', () => {
  it('anyone with the link signs up with their own key; turning it off stops new sign-ups', async () => {
    await invite('GRPA2345', 1, true);
    const adm = await signIn('groupadmin', 'GRPA2345');
    const link = (await (await api(adm, '/api/admin/group-link', { method: 'POST' })).json()) as { token: string };
    const cookieOf = (r: Response) => (r.headers.get('set-cookie') ?? '').match(/sid=[^;]+/)?.[0] ?? '';
    const join = (token: string) => worker.fetch(`${BASE}/auth/join`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE, 'cf-connecting-ip': '10.9.9.9' }, body: JSON.stringify({ token }) });
    const a = await join(link.token);
    const b = await join(link.token);
    expect(a.status).toBe(200);
    const ka = ((await a.json()) as { newKey: string }).newKey;
    const kb = ((await b.json()) as { newKey: string }).newKey;
    expect(ka).toMatch(/^[2-9A-Z]{8}$/);
    expect(ka).not.toBe(kb);
    const me = (await (await api(cookieOf(a), '/api/me')).json()) as { admin: boolean; profile: unknown };
    expect(me).toMatchObject({ admin: false, profile: null });
    expect(((await (await api(adm, '/api/admin/group-link')).json()) as { uses: number }).uses).toBe(2);
    // A new link replaces the old one; turning it off stops the new one too.
    const next = (await (await api(adm, '/api/admin/group-link', { method: 'POST' })).json()) as { token: string };
    expect((await join(link.token)).status).toBe(404);
    expect((await api(adm, '/api/admin/group-link', { method: 'DELETE' })).status).toBe(200);
    expect((await join(next.token)).status).toBe(404);
    expect(await (await api(adm, '/api/admin/group-link')).json()).toBeNull();
  });
});

describe('maps', () => {
  it('starts with Perilous Descent III, and admins can add and delete maps', async () => {
    await invite('ADMN2345', 1, true);
    const adm = await signIn('mapadmin', 'ADMN2345');
    const list = (await (await api(adm, '/api/maps')).json()) as Array<{ id: string; name: string; slots: { tag: string }[] }>;
    expect(list.map((m) => m.name)).toEqual(['Perilous Descent III']);
    expect(list[0].slots.map((s) => s.tag)).toEqual(['Octo spot 1', 'Octo spot 2', 'Duskmander spot 1', 'Duskmander spot 2', 'Duskmander spot 3']);
    const put = await api(adm, '/api/admin/maps', { method: 'PUT', body: JSON.stringify({ name: 'Wolf Territory', slots: [{ tag: 'Top' }, { tag: 'Bottom' }] }) });
    const created = (await put.json()) as { id: string };
    expect(created.id).toBe('wolf-territory');
    expect(((await (await api(adm, '/api/maps')).json()) as unknown[]).length).toBe(2);
    expect((await api(adm, `/api/admin/maps/${created.id}`, { method: 'DELETE' })).status).toBe(200);
    expect(((await (await api(adm, '/api/maps')).json()) as unknown[]).length).toBe(1);
  });
});

describe('overlay app access', () => {
  it('answers CORS preflight for the app origin and accepts bearer tokens', async () => {
    const pre = await worker.fetch(`${BASE}/api/me`, { method: 'OPTIONS', headers: { origin: 'http://tauri.localhost', 'access-control-request-headers': 'authorization' } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('http://tauri.localhost');
    await invite('TESTCD23');
    const cookie = await signIn('bearer');
    const token = cookie.slice(4);
    const r = await worker.fetch(`${BASE}/api/me`, { headers: { origin: 'http://tauri.localhost', authorization: `Bearer ${token}` } });
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBe('http://tauri.localhost');
    const t = (await (await worker.fetch(`${BASE}/api/ticket`, { method: 'POST', headers: { authorization: `Bearer ${token}` } })).json()) as { ticket: string };
    const ws = await worker.fetch(`${BASE}/ws/inbox?ticket=${encodeURIComponent(t.ticket)}`, { headers: { upgrade: 'websocket' } });
    expect(ws.status).toBe(101);
  });
  it('sends the overlay its token on the loopback port after sign-in', async () => {
    await invite('TESTCD23');
    const r = await worker.fetch(`${BASE}/auth/dev?name=ovl&invite=TESTCD23&client=overlay&port=45678`, { redirect: 'manual' });
    expect(r.headers.get('location')).toMatch(/^http:\/\/127\.0\.0\.1:45678\/done\?token=/);
  });
  it('rejects cross-site cookie writes', async () => {
    await invite('TESTCD23');
    const cookie = await signIn('csrf');
    const r = await worker.fetch(`${BASE}/api/profile`, { method: 'PUT', headers: { cookie, origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' });
    expect(r.status).toBe(403);
  });
});

describe('queue over WebSockets', () => {
  it('runs the join, call, seat flow with per-viewer deltas and inbox alerts', async () => {
    await invite('TESTCD23');
    const lead = await player('ashwind', 'Brightvane');
    const mem = await player('tidewren', 'Oakhollow');
    const id = await createQueue(lead.cookie);

    const L = await socket(lead.cookie, `/ws/queue/${id}`);
    const lsnap = (await L.next((m) => m.t === 'snap')) as Extract<ServerMsg, { t: 'snap' }>;
    expect(lsnap.role).toBe('leader');
    const lobby = await socket<LobbyMsg>(mem.cookie, '/ws/lobby');
    const list = (await lobby.next((m) => m.t === 'lobby')) as Extract<LobbyMsg, { t: 'lobby' }>;
    expect(list.queues.map((q) => q.id)).toContain(id);

    const M = await socket(mem.cookie, `/ws/queue/${id}`);
    const msnap = (await M.next((m) => m.t === 'snap')) as Extract<ServerMsg, { t: 'snap' }>;
    expect(msnap.role).toBe('member');
    const inbox = await socket<InboxMsg>(mem.cookie, '/ws/inbox');

    expect((await M.act({ a: 'join', trainingMin: 60 })).t).toBe('ack');
    const ld = (await L.next((m) => m.t === 'delta')) as Extract<ServerMsg, { t: 'delta' }>;
    expect(JSON.stringify(ld.ops).length).toBeLessThan(1024);
    const md = (await M.next((m) => m.t === 'delta')) as Extract<ServerMsg, { t: 'delta' }>;
    expect(md.ops).toContainEqual({ p: ['state', 'myPos'], v: 1 });
    // The lobby card shows the new waiting count.
    const put = (await lobby.next((m) => m.t === 'put')) as Extract<LobbyMsg, { t: 'put' }>;
    expect(put.q.waiting).toBe(1);

    expect((await L.act({ a: 'call_next' })).t).toBe('ack');
    const note = (await inbox.next((m) => m.t === 'note')) as Extract<InboxMsg, { t: 'note' }>;
    expect(note.note).toMatchObject({ k: 'called', slotTag: 'Octo spot 2', queueId: id });

    expect((await M.act({ a: 'ack' })).t).toBe('ack');
    expect((await M.act({ a: 'call_next' }))).toMatchObject({ t: 'nack', error: 'not_leader' });
    expect((await L.act({ a: 'seat', entryId: `u:${mem.userId}` })).t).toBe('ack');

    // The member's "my queue" is known to the API for the overlay's start.
    const me = (await (await api(mem.cookie, '/api/me')).json()) as { currentQueueId: string };
    expect(me.currentQueueId).toBe(id);
  });

  it('enforces the guild limit across queues on the same channel', async () => {
    await invite('TESTCD23');
    const a = await player('leada', 'Lanternfall');
    const b = await player('leadb', 'Saltmarsh');
    const m = await player('memb', 'Lanternfall');
    const qa = await createQueue(a.cookie, 12);
    const qb = await createQueue(b.cookie, 12);
    void qa;
    const B = await socket(b.cookie, `/ws/queue/${qb}`);
    const M = await socket(m.cookie, `/ws/queue/${qb}`);
    await M.act({ a: 'join' });
    await B.act({ a: 'call_next' });
    expect(await B.act({ a: 'seat', entryId: `u:${m.userId}` })).toMatchObject({ t: 'nack', error: 'guild_limit' });
    expect((await B.act({ a: 'update', guildLimit: null })).t).toBe('ack');
    expect((await B.act({ a: 'seat', entryId: `u:${m.userId}` })).t).toBe('ack');
  });

  it('pings subscribers for a fill; first accept wins', async () => {
    await invite('TESTCD23');
    const lead = await player('pinger');
    const s1 = await player('subone');
    const s2 = await player('subtwo');
    const id = await createQueue(lead.cookie, 3);
    for (const s of [s1, s2]) expect((await api(s.cookie, `/api/queues/${id}/subscribe`, { method: 'PUT' })).status).toBe(200);
    const L = await socket(lead.cookie, `/ws/queue/${id}`);
    const snap = (await L.next((m) => m.t === 'snap')) as Extract<ServerMsg, { t: 'snap'; role: 'leader' }>;
    expect(snap.subscribers).toBe(2);
    const in1 = await socket<InboxMsg>(s1.cookie, '/ws/inbox');
    const in2 = await socket<InboxMsg>(s2.cookie, '/ws/inbox');
    expect((await L.act({ a: 'ping_fill', slotId: 's2', audience: 'subscribers' })).t).toBe('ack');
    const p1 = (await in1.next((m) => m.t === 'note' && m.note.k === 'fill_ping')) as Extract<InboxMsg, { t: 'note' }>;
    await in2.next((m) => m.t === 'note' && m.note.k === 'fill_ping');
    const pingId = (p1.note as { pingId: string }).pingId;
    const Q1 = await socket(s1.cookie, `/ws/queue/${id}`);
    const Q2 = await socket(s2.cookie, `/ws/queue/${id}`);
    const v2 = (await Q2.next((m) => m.t === 'snap')) as Extract<ServerMsg, { t: 'snap'; role: 'member' }>;
    expect(v2.state.ping?.slotTag).toBe('Octo spot 2');
    expect((await Q1.act({ a: 'accept_fill', pingId })).t).toBe('ack');
    expect(await Q2.act({ a: 'accept_fill', pingId })).toMatchObject({ t: 'nack', error: 'no_ping' });
    await in2.next((m) => m.t === 'note' && m.note.k === 'ping_over');
  });

  it('survives the object being evicted (sleep and wake)', async () => {
    await invite('TESTCD23');
    const lead = await player('sleepy');
    const mem = await player('waker');
    const id = await createQueue(lead.cookie, 5);
    const M = await socket(mem.cookie, `/ws/queue/${id}`);
    await M.act({ a: 'join' });
    M.ws.close();
    // Put just this queue's object to sleep; it must reload everything from its storage.
    const ns = (env as unknown as { QUEUE: DurableObjectNamespace }).QUEUE;
    await evictDurableObject(ns.get(ns.idFromName(id)));
    const L = await socket(lead.cookie, `/ws/queue/${id}`);
    const snap = (await L.next((m) => m.t === 'snap')) as Extract<ServerMsg, { t: 'snap'; role: 'leader' }>;
    expect(Object.values(snap.state.entries).map((e) => e.ign)).toContain('Waker');
    // Versions keep counting after wake, and a client can ask for a fresh snapshot.
    L.send({ t: 'sync' });
    const again = (await L.next((m) => m.t === 'snap')) as Extract<ServerMsg, { t: 'snap' }>;
    expect(again.v).toBe(snap.v);
  }, 20_000);

  it('limits each socket to 30 actions a minute', async () => {
    await invite('TESTCD23');
    const lead = await player('spammer');
    const id = await createQueue(lead.cookie, 9);
    const L = await socket(lead.cookie, `/ws/queue/${id}`);
    let last: ServerMsg | null = null;
    for (let i = 0; i < 31; i++) last = await L.act({ a: 'update', note: `n${i}` });
    expect(last).toMatchObject({ t: 'nack', error: 'rate_limited' });
  });

  it('a player the leader added by hand can claim their place after signing up', async () => {
    await invite('TESTCD23');
    const lead = await player('handlead');
    const id = await createQueue(lead.cookie, 26);
    const L = await socket(lead.cookie, `/ws/queue/${id}`);
    expect((await L.act({ a: 'add_player', ign: 'Whisperer' })).t).toBe('ack');
    const w = await player('whisperer');
    const W = await socket(w.cookie, `/ws/queue/${id}`);
    const snap = (await W.next((m) => m.t === 'snap')) as Extract<ServerMsg, { t: 'snap'; role: 'member' }>;
    expect(snap.state.claim).toEqual({ state: 'waiting', pos: 1 });
    expect((await W.act({ a: 'join' })).t).toBe('ack');
    const d = (await W.next((m) => m.t === 'delta')) as Extract<ServerMsg, { t: 'delta' }>;
    expect(d.ops).toContainEqual({ p: ['state', 'myPos'], v: 1 });
  });

  it('one open queue per leader', async () => {
    await invite('TESTCD23');
    const lead = await player('greedy');
    await createQueue(lead.cookie, 1);
    const r = await api(lead.cookie, '/api/queues', { method: 'POST', body: JSON.stringify({ mapId: 'perilous-descent-iii', channel: 2 }) });
    expect(r.status).toBe(409);
  });

  it('member gets "Who\'s training" only when they open it', async () => {
    await invite('TESTCD23');
    const lead = await player('watcher', 'G1');
    const mem = await player('looker');
    const id = await createQueue(lead.cookie, 20);
    const M = await socket(mem.cookie, `/ws/queue/${id}`);
    const snap = (await M.next((m) => m.t === 'snap')) as Extract<ServerMsg, { t: 'snap'; role: 'member' }>;
    expect(snap.state.party).toBeNull();
    M.send({ t: 'watch_party', on: true });
    const d = (await M.next((m) => m.t === 'delta')) as Extract<ServerMsg, { t: 'delta' }>;
    const party = d.ops.find((o) => o.p.join('.') === 'state.party') as { v: Record<string, { ign: string; leader: boolean }> };
    expect(Object.values(party.v)[0]).toMatchObject({ ign: 'Watcher', leader: true });
  });
});

describe('first admin from the ADMIN_INVITE_CODE secret', () => {
  it('works once, only while there is no admin', async () => {
    await E.DB.prepare("DELETE FROM users WHERE role = 'admin'").run();
    expect(((await (await worker.fetch(`${BASE}/api/invite-check?code=K7Q2XMPA`)).json()) as { ok: boolean }).ok).toBe(true);
    const first = await signIn('bootadmin', 'K7Q2XMPA');
    const me = (await (await api(first, '/api/me')).json()) as { admin: boolean };
    expect(me.admin).toBe(true);
    const again = await worker.fetch(`${BASE}/auth/dev?name=second-boot&invite=K7Q2XMPA`, { redirect: 'manual' });
    expect(again.headers.get('location')).toContain('error=bad_invite');
  });
});

