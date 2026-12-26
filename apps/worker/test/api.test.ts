import {evictDurableObject} from 'cloudflare:test';
import {env, exports} from 'cloudflare:workers';
import {describe, expect, it} from 'vitest';
import type {LobbyMessage, ServerMessage} from '@tq/protocol';

const testEnv = env as unknown as {DB: D1Database};
const worker = (exports as unknown as {default: Fetcher}).default;
const BASE = 'http://localhost:8787';

async function invite(code: string, uses = 10, admin = false) {
  await testEnv.DB.prepare(
    'INSERT OR REPLACE INTO invites (code, uses_left, expires_at, grants_admin, created_at) VALUES (?, ?, ?, ?, ?)',
  )
    .bind(code, uses, Date.now() + 86_400_000, admin ? 1 : 0, Date.now())
    .run();
}

/** Signs in a dev account and returns its session cookie. */
async function signIn(
  name: string,
  code: string | null = 'TESTCD23',
): Promise<string> {
  const r = await worker.fetch(
    `${BASE}/auth/dev?name=${name}${code ? `&invite=${code}` : ''}`,
    {redirect: 'manual'},
  );
  const set = r.headers.get('set-cookie') ?? '';
  const m = set.match(/sid=([^;]+)/);
  if (!m) throw new Error(`sign-in failed: ${r.headers.get('location')}`);
  return `sid=${m[1]}`;
}

async function api(cookie: string, path: string, init: RequestInit = {}) {
  return worker.fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      cookie,
      'content-type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
}

async function player(name: string, guild: string | null = null) {
  const cookie = await signIn(name);
  const r = await api(cookie, '/api/profile', {
    method: 'PUT',
    body: JSON.stringify({ign: name[0].toUpperCase() + name.slice(1), guild}),
  });
  expect(r.status).toBe(200);
  const me = (await r.json()) as {userId: string};
  return {cookie, userId: me.userId};
}

/** A socket that records every message and can wait for one matching a test. */
async function socket<T = ServerMessage>(cookie: string, path: string) {
  const response = await worker.fetch(`${BASE}${path}`, {
    headers: {upgrade: 'websocket', cookie},
  });
  expect(response.status).toBe(101);
  const ws = response.webSocket!;
  ws.accept();
  const messages: T[] = [];
  const waiters: Array<{f: (m: T) => boolean; res: (m: T) => void}> = [];
  ws.addEventListener('message', event => {
    const m = JSON.parse(event.data as string) as T;
    messages.push(m);
    for (const w of [...waiters])
      if (w.f(m)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.res(m);
      }
  });
  const next = (predicate: (m: T) => boolean, ms = 3000) =>
    new Promise<T>((resolve, reject) => {
      const hit = messages.find(predicate);
      if (hit) {
        messages.splice(messages.indexOf(hit), 1);
        return resolve(hit);
      }
      const timer = setTimeout(
        () =>
          reject(
            new Error(
              `timeout waiting on ${path}; got ${JSON.stringify(messages.slice(-3))}`,
            ),
          ),
        ms,
      );
      waiters.push({
        f: predicate,
        res: m => {
          clearTimeout(timer);
          messages.splice(messages.indexOf(m), 1);
          resolve(m);
        },
      });
    });
  let sequence = 0;
  const act = async (a: object) => {
    const s = ++sequence;
    ws.send(JSON.stringify({t: 'act', seq: s, act: a}));
    return next(
      m =>
        (m as ServerMessage).t !== undefined &&
        ['ack', 'nack'].includes((m as ServerMessage).t) &&
        (m as {seq?: number}).seq === s,
    ) as Promise<ServerMessage>;
  };
  return {
    ws,
    msgs: messages,
    next,
    act,
    send: (o: object) => ws.send(JSON.stringify(o)),
  };
}

async function createRoom(cookie: string, name = 'Chill room') {
  const r = await api(cookie, '/api/queues', {
    method: 'POST',
    body: JSON.stringify({room: {name, size: 6}}),
  });
  expect(r.status).toBe(200);
  return ((await r.json()) as {id: string}).id;
}

describe('sign-in and invites', () => {
  it('needs an invite for a new account, and spends a use', async () => {
    await invite('TESTCD23', 1);
    const response = await worker.fetch(`${BASE}/auth/dev?name=nocode`, {
      redirect: 'manual',
    });
    expect(response.headers.get('location')).toContain('error=invite_required');
    await signIn('first');
    const again = await worker.fetch(
      `${BASE}/auth/dev?name=second&invite=TESTCD23`,
      {redirect: 'manual'},
    );
    expect(again.headers.get('location')).toContain('error=bad_invite');
    // An existing account signs in without a code.
    await signIn('first', null);
  });
  it('accepts codes typed in lower case with dashes', async () => {
    await invite('TESTCD23');
    const r = await worker.fetch(
      `${BASE}/auth/dev?name=dashy&invite=test-cd23`,
      {redirect: 'manual'},
    );
    expect(r.headers.get('set-cookie')).toContain('sid=');
  });
  it('rejects requests without a session, and bad IGNs', async () => {
    expect((await worker.fetch(`${BASE}/api/me`)).status).toBe(401);
    await invite('TESTCD23');
    const c = await signIn('ignt');
    expect(
      (
        await api(c, '/api/profile', {
          method: 'PUT',
          body: JSON.stringify({ign: 'bad name'}),
        })
      ).status,
    ).toBe(400);
  });
  it('keeps IGNs unique per world', async () => {
    await invite('TESTCD23');
    await player('dupe');
    const c = await signIn('dupe2');
    const r = await api(c, '/api/profile', {
      method: 'PUT',
      body: JSON.stringify({ign: 'DUPE'}),
    });
    expect(r.status).toBe(409);
  });
  it('admins create invites; members cannot', async () => {
    await invite('ADMNCD23', 1, true);
    const admin = await signIn('boss', 'ADMNCD23');
    const r = await api(admin, '/api/admin/invites', {
      method: 'POST',
      body: JSON.stringify({uses: 3, days: 2}),
    });
    const {code} = (await r.json()) as {code: string};
    expect(code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    const member = await signIn('pleb', code);
    expect((await api(member, '/api/admin/invites')).status).toBe(403);
  });
});

describe('code-only sign-in', () => {
  const post = (
    code: string,
    extra: Record<string, string> = {},
    headers: Record<string, string> = {},
  ) =>
    worker.fetch(`${BASE}/auth/code`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'cf-connecting-ip': extra.ip ?? '1.1.1.1',
        ...headers,
      },
      body: JSON.stringify({code, ...extra}),
    });
  const cookieOf = (r: Response) =>
    (r.headers.get('set-cookie') ?? '').match(/sid=[^;]+/)?.[0] ?? '';

  it("a one-use invite becomes the player's key on every device", async () => {
    await invite('PQ2R3STU', 1);
    const first = await post('pq2r-3stu');
    expect(first.status).toBe(200);
    expect(((await first.json()) as {newKey: string | null}).newKey).toBeNull();
    const accountA = (await (await api(cookieOf(first), '/api/me')).json()) as {
      userId: string;
    };
    // Same code on a second device signs in to the same account.
    const second = await post('PQ2R3STU');
    const accountB = (await (
      await api(cookieOf(second), '/api/me')
    ).json()) as {
      userId: string;
    };
    expect(accountB.userId).toBe(accountA.userId);
  });

  it('opening the app renews the sign-in cookie', async () => {
    await invite('RSTU2345', 1);
    const c = cookieOf(await post('RSTU2345'));
    const me = await api(c, '/api/me');
    expect(me.headers.get('set-cookie')).toMatch(/sid=.+Max-Age=2592000/);
  });

  it('a shared invite gives each player their own new key', async () => {
    await invite('VWXY2345', 3);
    const r = (await (await post('VWXY2345')).json()) as {newKey: string};
    expect(r.newKey).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    const back = await post(r.newKey);
    expect(back.status).toBe(200);
  });

  it('wrong codes are refused and slowed down', async () => {
    let last: Response | null = null;
    for (let i = 0; i < 21; i++) last = await post('ZZZZZZZZ', {ip: '9.9.9.9'});
    expect(last!.status).toBe(429);
    expect((await post('ZZZZZZZZ', {ip: '8.8.8.8'})).status).toBe(401);
  });

  it('gives the overlay app its token, and an admin can reset a lost key', async () => {
    await invite('ABCD2345', 1, true);
    const adminLink = (await (
      await post('ABCD2345', {client: 'overlay'})
    ).json()) as {token: string};
    const auth = {
      authorization: `Bearer ${adminLink.token}`,
      'content-type': 'application/json',
    };
    await worker.fetch(`${BASE}/api/profile`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ign: 'Keymaster'}),
    });
    await invite('EFGH2345', 1);
    const testPlayer = await post('EFGH2345');
    await api(cookieOf(testPlayer), '/api/profile', {
      method: 'PUT',
      body: JSON.stringify({ign: 'Forgetful'}),
    });
    const reset = (await (
      await worker.fetch(`${BASE}/api/admin/reset-key`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ign: 'forgetful'}),
      })
    ).json()) as {key: string};
    expect((await post('EFGH2345')).status).toBe(401); // old key stops working
    expect((await api(cookieOf(testPlayer), '/api/me')).status).toBe(401); // and old sessions end
    expect((await post(reset.key)).status).toBe(200);
  });
});

describe('admin player list', () => {
  it('lists registered players with role, queue and last visit; members cannot see it', async () => {
    await invite('PQRY2345', 1, true);
    const admin = await signIn('listadmin', 'PQRY2345');
    await api(admin, '/api/profile', {
      method: 'PUT',
      body: JSON.stringify({ign: 'Lister'}),
    });
    await invite('TESTCD23');
    const testPlayer = await player('listed', 'Glade');
    await api(testPlayer.cookie, '/api/me');
    const rows = (await (
      await api(admin, '/api/admin/players')
    ).json()) as Array<{
      ign: string;
      role: string;
      guild: string | null;
      lastSeen: number | null;
      joinedAt: number;
    }>;
    const me = rows.find(r => r.ign === 'Lister')!;
    const them = rows.find(r => r.ign === 'Listed')!;
    expect(me.role).toBe('admin');
    expect(them).toMatchObject({role: 'member', guild: 'Glade'});
    expect(them.lastSeen).toBeGreaterThan(0);
    expect((await api(testPlayer.cookie, '/api/admin/players')).status).toBe(
      403,
    );
  });
});

describe('admin roles and the player picker', () => {
  it('admins can promote and demote others, not themselves; members cannot', async () => {
    await invite('RWAD2345', 1, true);
    const admin = await signIn('roleadmin', 'RWAD2345');
    await api(admin, '/api/profile', {
      method: 'PUT',
      body: JSON.stringify({ign: 'RoleBoss'}),
    });
    await invite('TESTCD23');
    const testPlayer = await player('promo');
    const rows = (await (
      await api(admin, '/api/admin/players')
    ).json()) as Array<{id: string; ign: string; role: string}>;
    const them = rows.find(r => r.ign === 'Promo')!;
    const self = rows.find(r => r.ign === 'RoleBoss')!;
    const setRole = (c: string, userId: string, role: string) =>
      api(c, '/api/admin/role', {
        method: 'POST',
        body: JSON.stringify({userId, role}),
      });
    expect((await setRole(testPlayer.cookie, them.id, 'admin')).status).toBe(
      403,
    );
    expect((await setRole(admin, self.id, 'member')).status).toBe(400);
    expect((await setRole(admin, them.id, 'admin')).status).toBe(200);
    expect(
      (
        (await (await api(testPlayer.cookie, '/api/me')).json()) as {
          admin: boolean;
        }
      ).admin,
    ).toBe(true);
    expect((await api(testPlayer.cookie, '/api/admin/players')).status).toBe(
      200,
    );
    expect((await setRole(testPlayer.cookie, self.id, 'member')).status).toBe(
      200,
    ); // the new admin can change others too
    expect(
      ((await (await api(admin, '/api/me')).json()) as {admin: boolean}).admin,
    ).toBe(false);
  });
  it('any signed-in player can list registered players (profile fields only)', async () => {
    await invite('TESTCD23');
    const p = await player('picker', 'Glade');
    const rows = (await (await api(p.cookie, '/api/players')).json()) as Array<
      Record<string, unknown>
    >;
    const mine = rows.find(r => r.ign === 'Picker')!;
    expect(Object.keys(mine).sort()).toEqual(['guild', 'ign', 'userId']);
  });
});

describe('group invite link', () => {
  it('anyone with the link signs up with their own key; turning it off stops new sign-ups', async () => {
    await invite('GRPA2345', 1, true);
    const admin = await signIn('groupadmin', 'GRPA2345');
    const link = (await (
      await api(admin, '/api/admin/group-link', {method: 'POST'})
    ).json()) as {token: string};
    const cookieOf = (r: Response) =>
      (r.headers.get('set-cookie') ?? '').match(/sid=[^;]+/)?.[0] ?? '';
    const join = (token: string) =>
      worker.fetch(`${BASE}/auth/join`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: BASE,
          'cf-connecting-ip': '10.9.9.9',
        },
        body: JSON.stringify({token}),
      });
    const first = await join(link.token);
    const second = await join(link.token);
    expect(first.status).toBe(200);
    const firstKey = ((await first.json()) as {newKey: string}).newKey;
    const secondKey = ((await second.json()) as {newKey: string}).newKey;
    expect(firstKey).toMatch(/^[2-9A-Z]{8}$/);
    expect(firstKey).not.toBe(secondKey);
    const me = (await (await api(cookieOf(first), '/api/me')).json()) as {
      admin: boolean;
      profile: unknown;
    };
    expect(me).toMatchObject({admin: false, profile: null});
    expect(
      (
        (await (await api(admin, '/api/admin/group-link')).json()) as {
          uses: number;
        }
      ).uses,
    ).toBe(2);
    // A new link replaces the old one; turning it off stops the new one too.
    const next = (await (
      await api(admin, '/api/admin/group-link', {method: 'POST'})
    ).json()) as {token: string};
    expect((await join(link.token)).status).toBe(404);
    expect(
      (await api(admin, '/api/admin/group-link', {method: 'DELETE'})).status,
    ).toBe(200);
    expect((await join(next.token)).status).toBe(404);
    expect(await (await api(admin, '/api/admin/group-link')).json()).toBeNull();
  });
});

describe('maps', () => {
  it('starts with Perilous Descent III, and admins can add and delete maps', async () => {
    await invite('ADMN2345', 1, true);
    const admin = await signIn('mapadmin', 'ADMN2345');
    const list = (await (await api(admin, '/api/maps')).json()) as Array<{
      id: string;
      name: string;
      slots: {tag: string}[];
    }>;
    expect(list.map(m => m.name)).toEqual(['Perilous Descent III']);
    expect(list[0].slots.map(s => s.tag)).toEqual([
      'Octo spot 1',
      'Octo spot 2',
      'Duskmander spot 1',
      'Duskmander spot 2',
      'Duskmander spot 3',
    ]);
    const saved = await api(admin, '/api/admin/maps', {
      method: 'PUT',
      body: JSON.stringify({
        name: 'Wolf Territory',
        slots: [{tag: 'Top'}, {tag: 'Bottom'}],
      }),
    });
    const created = (await saved.json()) as {id: string};
    expect(created.id).toBe('wolf-territory');
    expect(
      ((await (await api(admin, '/api/maps')).json()) as unknown[]).length,
    ).toBe(2);
    expect(
      (await api(admin, `/api/admin/maps/${created.id}`, {method: 'DELETE'}))
        .status,
    ).toBe(200);
    expect(
      ((await (await api(admin, '/api/maps')).json()) as unknown[]).length,
    ).toBe(1);
  });
});

describe('overlay app access', () => {
  it('answers CORS preflight for the app origin and accepts bearer tokens', async () => {
    const before = await worker.fetch(`${BASE}/api/me`, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://tauri.localhost',
        'access-control-request-headers': 'authorization',
      },
    });
    expect(before.status).toBe(204);
    expect(before.headers.get('access-control-allow-origin')).toBe(
      'http://tauri.localhost',
    );
    await invite('TESTCD23');
    const cookie = await signIn('bearer');
    const token = cookie.slice(4);
    const response = await worker.fetch(`${BASE}/api/me`, {
      headers: {
        origin: 'http://tauri.localhost',
        authorization: `Bearer ${token}`,
      },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe(
      'http://tauri.localhost',
    );
    const ticket = (await (
      await worker.fetch(`${BASE}/api/ticket`, {
        method: 'POST',
        headers: {authorization: `Bearer ${token}`},
      })
    ).json()) as {ticket: string};
    const ws = await worker.fetch(
      `${BASE}/ws/inbox?ticket=${encodeURIComponent(ticket.ticket)}`,
      {headers: {upgrade: 'websocket'}},
    );
    expect(ws.status).toBe(101);
  });
  it('sends the overlay its token on the loopback port after sign-in', async () => {
    await invite('TESTCD23');
    const r = await worker.fetch(
      `${BASE}/auth/dev?name=ovl&invite=TESTCD23&client=overlay&port=45678`,
      {redirect: 'manual'},
    );
    expect(r.headers.get('location')).toMatch(
      /^http:\/\/127\.0\.0\.1:45678\/done\?token=/,
    );
  });
  it('rejects cross-site cookie writes', async () => {
    await invite('TESTCD23');
    const cookie = await signIn('csrf');
    const response = await worker.fetch(`${BASE}/api/profile`, {
      method: 'PUT',
      headers: {
        cookie,
        origin: 'https://evil.example',
        'content-type': 'application/json',
      },
      body: '{}',
    });
    expect(response.status).toBe(403);
  });
});

describe('rooms over WebSockets', () => {
  it('queues are gone: only rooms can be opened', async () => {
    await invite('TESTCD23');
    const lead = await player('oldlead');
    const r = await api(lead.cookie, '/api/queues', {
      method: 'POST',
      body: JSON.stringify({mapId: 'perilous-descent-iii', channel: 3}),
    });
    expect(r.status).toBe(403);
    expect(((await r.json()) as {error: string}).error).toBe('queues_gone');
  });

  it('a room shows in the lobby and anyone walks in', async () => {
    await invite('TESTCD23');
    const lead = await player('ashwind', 'Brightvane');
    const member = await player('tidewren', 'Oakhollow');
    const id = await createRoom(lead.cookie, 'Bishop leech');
    const leaderSocket = await socket(lead.cookie, `/ws/queue/${id}`);
    expect(
      (
        (await leaderSocket.next(m => m.t === 'snap')) as Extract<
          ServerMessage,
          {t: 'snap'}
        >
      ).role,
    ).toBe('leader');
    const lobby = await socket<LobbyMessage>(member.cookie, '/ws/lobby');
    const list = (await lobby.next(m => m.t === 'lobby')) as Extract<
      LobbyMessage,
      {t: 'lobby'}
    >;
    expect(list.queues.find(q => q.id === id)?.room?.name).toBe('Bishop leech');
    const M = await socket(member.cookie, `/ws/queue/${id}`);
    await M.next(m => m.t === 'snap');
    expect((await M.act({a: 'join'})).t).toBe('ack');
    const seen = await leaderSocket.next(m =>
      m.t === 'snap' || m.t === 'delta'
        ? JSON.stringify(m).includes('Tidewren')
        : false,
    );
    expect(JSON.stringify(seen)).toContain('Tidewren');
  });

  it('survives the object being evicted (sleep and wake)', async () => {
    await invite('TESTCD23');
    const lead = await player('sleepy');
    const member = await player('waker');
    const id = await createRoom(lead.cookie);
    const memberSocket = await socket(member.cookie, `/ws/queue/${id}`);
    await memberSocket.act({a: 'join'});
    memberSocket.ws.close();
    // Put just this room's object to sleep; it must reload everything from its storage.
    const queueNamespace = (env as unknown as {QUEUE: DurableObjectNamespace})
      .QUEUE;
    await evictDurableObject(queueNamespace.get(queueNamespace.idFromName(id)));
    const leaderSocket = await socket(lead.cookie, `/ws/queue/${id}`);
    const snap = (await leaderSocket.next(m => m.t === 'snap')) as Extract<
      ServerMessage,
      {t: 'snap'; role: 'leader'}
    >;
    expect(Object.values(snap.state.entries).map(e => e.ign)).toContain(
      'Waker',
    );
    // Versions keep counting after wake, and a client can ask for a fresh snapshot.
    leaderSocket.send({t: 'sync'});
    const again = (await leaderSocket.next(m => m.t === 'snap')) as Extract<
      ServerMessage,
      {t: 'snap'}
    >;
    expect(again.v).toBe(snap.v);
  }, 20_000);

  it('limits each socket to 30 actions a minute', async () => {
    await invite('TESTCD23');
    const lead = await player('spammer');
    const id = await createRoom(lead.cookie);
    const L = await socket(lead.cookie, `/ws/queue/${id}`);
    let last: ServerMessage | null = null;
    for (let i = 0; i < 31; i++)
      last = await L.act({a: 'update', note: `n${i}`});
    expect(last).toMatchObject({t: 'nack', error: 'rate_limited'});
  });

  it('one open room per host', async () => {
    await invite('TESTCD23');
    const lead = await player('greedy');
    await createRoom(lead.cookie);
    const r = await api(lead.cookie, '/api/queues', {
      method: 'POST',
      body: JSON.stringify({room: {name: 'Second', size: 6}}),
    });
    expect(r.status).toBe(409);
  });
});

describe('first admin from the ADMIN_INVITE_CODE secret', () => {
  it('works once, only while there is no admin', async () => {
    await testEnv.DB.prepare("DELETE FROM users WHERE role = 'admin'").run();
    expect(
      (
        (await (
          await worker.fetch(`${BASE}/api/invite-check?code=K7Q2XMPA`)
        ).json()) as {ok: boolean}
      ).ok,
    ).toBe(true);
    const first = await signIn('bootadmin', 'K7Q2XMPA');
    const me = (await (await api(first, '/api/me')).json()) as {admin: boolean};
    expect(me.admin).toBe(true);
    const again = await worker.fetch(
      `${BASE}/auth/dev?name=second-boot&invite=K7Q2XMPA`,
      {redirect: 'manual'},
    );
    expect(again.headers.get('location')).toContain('error=bad_invite');
  });
});
