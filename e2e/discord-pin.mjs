import crypto from 'node:crypto';
import fs from 'node:fs';
const [ADMIN] = process.argv.slice(2);
const BASE = 'http://localhost:8787';
const priv = crypto.createPrivateKey(fs.readFileSync('/tmp/dtest/priv.pem'));
let fails = 0;
const check = (ok, what, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + extra}`);
  if (!ok) fails++;
};
async function send(i) {
  const body = JSON.stringify(i);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.sign(null, Buffer.from(ts + body), priv).toString('hex');
  const r = await fetch(BASE + '/discord/interactions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-signature-ed25519': sig,
      'x-signature-timestamp': ts,
    },
    body,
  });
  return r.json().catch(() => null);
}
const g = (uid, data, type) => ({
  type,
  guild_id: 'G1',
  locale: 'en-US',
  member: {user: {id: uid, username: 'u' + uid}},
  data,
});
const modal = (uid, cid, ign) =>
  send(
    g(
      uid,
      {
        custom_id: cid,
        components: [
          {type: 1, components: [{type: 4, custom_id: 'ign', value: ign}]},
          {
            type: 1,
            components: [{type: 4, custom_id: 'guild', value: 'Dewdrop'}],
          },
        ],
      },
      5,
    ),
  );
const mlog = async () => (await fetch('http://127.0.0.1:8799/__log')).json();

// Admin posts and pins the message
const si = await fetch(BASE + '/auth/code', {
  method: 'POST',
  headers: {'content-type': 'application/json'},
  body: JSON.stringify({code: ADMIN, client: 'web'}),
});
const cookie = (si.headers.getSetCookie?.() ?? [])
  .map(c => c.split(';')[0])
  .join('; ');
await fetch(BASE + '/api/profile', {
  method: 'PUT',
  headers: {cookie, 'content-type': 'application/json'},
  body: JSON.stringify({ign: 'AdminGuy'}),
});
const pr = await (
  await fetch(BASE + '/api/admin/discord/pin', {
    method: 'POST',
    headers: {cookie},
  })
).json();
const log = await mlog();
const posted = log.find(
  x =>
    x.method === 'POST' &&
    /\/messages$/.test(x.url) &&
    /Training Queue/.test(x.body?.content ?? ''),
);
check(
  !!posted && posted.body.components?.[0]?.components?.[0]?.custom_id === 'ov',
  'the admin page posts the message with an Open the overlay button',
  JSON.stringify(pr),
);
check(
  pr.pinned && log.some(x => x.method === 'PUT' && /\/pins\//.test(x.url)),
  'and pins it',
);

// A brand-new Discord user taps it: no form, straight to a link (account linked to their Discord)
const a = await send(g('373737373737373737', {custom_id: 'ov'}, 3));
const link = a?.data?.components?.[0]?.components?.[0]?.url ?? '';
check(
  a?.type === 4 && /\/auth\/magic\?t=/.test(link),
  'a new user tapping it gets a sign-in link right away, no form',
  JSON.stringify(a),
);
const go = await fetch(link, {redirect: 'manual'});
check(
  /\/\?open=overlay$/.test(go.headers.get('location') ?? ''),
  'the link signs them in and lands on Open the overlay',
  go.headers.get('location'),
);
const ck = (go.headers.getSetCookie?.() ?? [])
  .map(c => c.split(';')[0])
  .join('; ');
const me1 = await (
  await fetch(BASE + '/api/me', {headers: {cookie: ck}})
).json();
check(
  me1.userId && !me1.profile && me1.linked.includes('discord'),
  'they’re signed in, linked to Discord, and the overlay will ask their IGN',
  JSON.stringify(me1),
);
await fetch(BASE + '/api/profile', {
  method: 'PUT',
  headers: {cookie: ck, 'content-type': 'application/json'},
  body: JSON.stringify({ign: 'Pinny'}),
});
const again = await send(g('373737373737373737', {custom_id: 'ov'}, 3));
check(
  /Ready, \*\*Pinny\*\*/.test(again?.data?.content ?? ''),
  'next time it greets them by IGN with a fresh link',
);

// Someone else (same person, other Discord) picks the same IGN: offered "That's me"
const b1 = await modal('474747474747474747', 'signup|o', 'pinny');
const claimBtn = b1?.data?.components?.[0]?.components?.[0];
check(
  /already on another account/.test(b1?.data?.content ?? '') &&
    claimBtn?.custom_id?.startsWith('claim|pinny|'),
  'a taken IGN offers “Yes, that’s me”',
  JSON.stringify(b1),
);
const b2 = await send(
  g('474747474747474747', {custom_id: claimBtn.custom_id}, 3),
);
check(
  /Ready, \*\*Pinny\*\*/.test(b2?.data?.content ?? ''),
  'tapping it links that character to this Discord too and continues to the overlay link',
  JSON.stringify(b2),
);
const c1 = await modal('575757575757575757', 'signup|o', 'AdminGuy');
const c2 = await send(
  g(
    '575757575757575757',
    {custom_id: c1.data.components[0].components[0].custom_id},
    3,
  ),
);
check(
  /admin account/.test(c2?.data?.content ?? ''),
  'an admin’s IGN can’t be taken',
  JSON.stringify(c2),
);

// /setup: only server managers; it sets the channel, the ping role, and posts + pins the message there
const slash = (uid, perms, opts = []) =>
  send({
    type: 2,
    guild_id: 'G1',
    channel_id: '777777777777777777',
    locale: 'en-US',
    member: {user: {id: uid, username: 'u' + uid}, permissions: perms},
    data: {name: 'setup', options: opts},
  });
const no = await slash('575757575757575757', '0');
check(
  /Only people who can manage this server/.test(no?.data?.content ?? ''),
  '/setup is refused for people who can’t manage the server',
  JSON.stringify(no),
);
const yes = await slash('575757575757575757', '32', [
  {name: 'ping_role', type: 8, value: '666666666666666666'},
]);
check(
  /Set up in this channel/.test(yes?.data?.content ?? ''),
  '/setup by a server manager answers right away',
  JSON.stringify(yes),
);
await new Promise(r => setTimeout(r, 1500));
const log2 = await mlog();
check(
  log2.some(
    x =>
      x.method === 'POST' &&
      x.url === '/channels/777777777777777777/messages' &&
      /How to queue/.test(x.body?.content ?? ''),
  ),
  'it posts the How to queue message in that channel',
);
check(
  log2.some(
    x =>
      x.method === 'PUT' &&
      x.url.startsWith('/channels/777777777777777777/') &&
      /pins/.test(x.url),
  ),
  'and pins it',
);
check(
  log2.some(
    x =>
      x.method === 'PUT' &&
      /\/applications\/.+\/commands$/.test(x.url) &&
      x.body?.some?.(c => c.name === 'setup'),
  ),
  'the slash commands registered themselves (with /setup)',
);
const st = await (
  await fetch(BASE + '/api/admin/discord', {headers: {cookie}})
).json();
check(
  st.channelId === '777777777777777777' && st.roleId === '666666666666666666',
  'the channel and ping role are saved for the boards and fill pings',
  JSON.stringify(st),
);

console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
