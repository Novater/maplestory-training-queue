// Discord: queues are gone, rooms post live in the bot's channel. Against a stand-in Discord API
// (e2e/discord-mock.mjs, started here): /setup pins the "Train together" message; opening a room
// posts it with a Join link, people walking in update it, closing greys it out; the old queue
// commands and buttons just say queues are gone.
// Run by tools/test/run.sh (it makes the signing key and points the bot at the stand-in).
import {createRequire} from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import './discord-mock.mjs';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
const [HC, AC] = process.argv.slice(2);
const BASE = 'http://localhost:8787';
const priv = crypto.createPrivateKey(fs.readFileSync('/tmp/dtest/priv.pem'));
let fails = 0;
const check = (ok, what, x = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + x}`);
  if (!ok) fails++;
};
const until = async (fn, ms = 15000) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn().catch(() => false)) return true;
    await new Promise(r => setTimeout(r, 400));
  }
  return false;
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
const mlog = async () => (await fetch('http://127.0.0.1:8799/__log')).json();
const inGuild = (data, type = 2, extra = {}) => ({
  type,
  guild_id: 'G1',
  channel_id: 'C1',
  locale: 'en-US',
  member: {
    user: {id: '111111111111111111', username: 'boss'},
    permissions: '32',
  },
  data,
  ...extra,
});

// /setup pins the message in this channel.
const setup = await send(inGuild({name: 'setup'}));
check(
  /Open rooms will post here/.test(setup?.data?.content ?? ''),
  '/setup says open rooms will post in this channel',
  JSON.stringify(setup),
);
check(
  await until(
    async () =>
      (await mlog()).some(
        m =>
          m.method === 'POST' &&
          m.url === '/channels/C1/messages' &&
          /Train together/.test(m.body?.content ?? ''),
      ),
    6000,
  ),
  'and posts the “Train together” message (rooms, not queues)',
);
const pin = (await mlog()).find(m =>
  /Train together/.test(m.body?.content ?? ''),
);
check(
  !/queue/i.test(pin?.body?.content ?? 'queue'),
  'which doesn’t mention queues',
  pin?.body?.content,
);

// The old queue commands and buttons.
for (const name of ['queues', 'join', 'status', 'leave', 'follow']) {
  const r = await send(inGuild({name}));
  check(
    /Queues are gone/.test(r?.data?.content ?? ''),
    `/${name} says queues are gone`,
    JSON.stringify(r),
  );
}
const btn = await send(
  inGuild({custom_id: 'join|abc123def0', component_type: 2}, 3, {
    message: {id: 'm1', components: []},
  }),
);
check(
  /Queues are gone/.test(btn?.data?.content ?? ''),
  'so does an old queue board’s Join button',
  JSON.stringify(btn),
);

// A room opens in the overlay: it's posted with a Join link.
const b = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
async function ov(code, ign) {
  const c = await b.newContext({viewport: {width: 380, height: 760}});
  await c.addInitScript(() => {
    localStorage.setItem('tq.lang', 'en');
    localStorage.setItem('tq.hidePopBar', '1');
    localStorage.setItem('tq.lobbyOpen', '1');
  });
  const o = await c.newPage();
  o.on('dialog', d => d.accept());
  await o.goto(BASE + '/overlay?code');
  await o
    .getByRole('button', {name: 'Have a code or key?'})
    .click({timeout: 4000})
    .catch(() => {});
  await o.getByLabel('Your code').fill(code);
  await o.getByRole('button', {name: 'Sign in', exact: true}).click();
  const s = o.getByRole('button', {name: 'I’ve saved it'});
  if (await s.isVisible({timeout: 2500}).catch(() => false)) await s.click();
  await o.getByLabel('IGN', {exact: true}).fill(ign);
  await o.getByRole('button', {name: 'Save and start'}).click();
  await o.getByText(/Find a party/).waitFor();
  return o;
}
const H = await ov(HC, 'Mayahost');
await H.getByRole('button', {name: 'New room'}).click();
await H.getByLabel('Room name').fill('Bishop leech');
await H.getByRole('button', {name: 'Open room'}).click();
await H.locator('.here-fold').waitFor({timeout: 8000});
const roomPost = m => m.body?.embeds?.[0]?.title === '🍄 Bishop leech';
check(
  await until(
    async () =>
      (await mlog()).some(
        m =>
          m.method === 'POST' &&
          m.url === '/channels/C1/messages' &&
          roomPost(m),
      ),
    12000,
  ),
  'opening a room posts it in the channel',
);
const post = (await mlog()).find(m => m.method === 'POST' && roomPost(m));
const join = post?.body?.components?.[0]?.components?.find(c => c.style === 5);
check(
  /1\/6 here/.test(post?.body?.embeds?.[0]?.description ?? '') &&
    /Mayahost/.test(post?.body?.embeds?.[0]?.description ?? ''),
  'with who’s inside',
  JSON.stringify(post?.body?.embeds?.[0]),
);
check(
  join?.label === 'Join room' &&
    /\/q\/[a-z0-9]+\?join=1$/.test(join?.url ?? ''),
  'and a Join room link',
  JSON.stringify(join),
);

// Someone walks in: the post updates.
const A = await ov(AC, 'Alicat');
await A.locator('.lobby-row-room', {hasText: 'Bishop leech'})
  .getByRole('button', {name: /^Join/})
  .click({timeout: 8000});
check(
  await until(
    async () =>
      (await mlog()).some(
        m =>
          m.method === 'PATCH' &&
          roomPost(m) &&
          /2\/6 here/.test(m.body.embeds[0].description) &&
          /Alicat/.test(m.body.embeds[0].description),
      ),
    12000,
  ),
  'when someone walks in, the post updates',
);

// The host closes it: the post greys out.
await H.getByRole('button', {name: 'Room ▾'}).click();
await H.getByRole('menuitem', {name: /Close room/}).click();
await H.getByRole('menuitem', {name: /Close for everyone\?/}).click();
check(
  await until(
    async () =>
      (await mlog()).some(
        m =>
          m.method === 'PATCH' &&
          roomPost(m) &&
          /closed/.test(m.body.embeds[0].description) &&
          !(m.body.components ?? []).length,
      ),
    12000,
  ),
  'closing the room greys the post out',
);
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
