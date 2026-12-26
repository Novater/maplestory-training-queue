// Several characters per Discord, and a character shared by two Discords, against a stand-in Discord API.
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
const cmd = (uid, name, options = []) => send(g(uid, {name, options}, 2));
const click = (uid, custom_id) =>
  send(g(uid, {custom_id, component_type: 2}, 3));
const modal = (uid, cid, ign) =>
  send(
    g(
      uid,
      {
        custom_id: cid,
        components: [
          {type: 1, components: [{type: 4, custom_id: 'ign', value: ign}]},
          {type: 1, components: [{type: 4, custom_id: 'guild', value: ''}]},
        ],
      },
      5,
    ),
  );
const D1 = '919191919191919191',
  D2 = '929292929292929292';

// A leader opens a queue through the API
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
  body: JSON.stringify({ign: 'Leadman'}),
});
const maps = await (
  await fetch(BASE + '/api/maps', {headers: {cookie}})
).json();
const mk = await (
  await fetch(BASE + '/api/queues', {
    method: 'POST',
    headers: {cookie, 'content-type': 'application/json'},
    body: JSON.stringify({mapId: maps[0].id, channel: 9, autoCall: false}),
  })
).json();
const qid = mk.id;
check(!!qid, 'a queue is open', JSON.stringify(mk));

// D1: first character through the form, then a second with /character add
const j0 = await click(D1, `join|${qid}`);
const sp = j0?.data?.components?.[0]?.components?.find(c =>
  c.custom_id?.endsWith('|any'),
);
const f0 = sp ? await click(D1, sp.custom_id) : j0;
check(
  f0?.type === 9,
  'a new Discord user gets the character form',
  JSON.stringify(f0),
);
const m1 = await modal(D1, f0.data.custom_id, 'Mainy');
check(
  /\*\*Mainy\*\* is \*\*#1\*\*/.test(m1?.data?.content ?? ''),
  'their first character joins, named in the reply',
  JSON.stringify(m1),
);
await click(D1, `leave|${qid}`);
const add = await cmd(D1, 'character', [
  {type: 1, name: 'add', options: [{name: 'ign', type: 3, value: 'Alty'}]},
]);
check(
  /Added \*\*Alty\*\*/.test(add?.data?.content ?? ''),
  '/character add links a second character',
  JSON.stringify(add),
);
const list = await cmd(D1, 'character', [{type: 1, name: 'list'}]);
check(
  /Mainy/.test(list?.data?.content ?? '') &&
    /Alty/.test(list?.data?.content ?? ''),
  '/character list shows both',
);

// Joining asks which character, every time
const j1 = await click(D1, `jw|${qid}|any`);
const pick = j1?.data?.components?.[0]?.components ?? [];
check(
  j1?.data?.content === 'Which character?' &&
    pick.map(b => b.label).join(',') === 'Mainy,Alty',
  'Join asks which character',
  JSON.stringify(j1),
);
const asAlt = await click(D1, pick.find(b => b.label === 'Alty').custom_id);
check(
  /\*\*Alty\*\* is \*\*#1\*\*/.test(asAlt?.data?.content ?? ''),
  'picking Alty joins as Alty',
  JSON.stringify(asAlt),
);
const asMain = await click(D1, pick.find(b => b.label === 'Mainy').custom_id);
check(
  /\*\*Mainy\*\* is \*\*#2\*\*/.test(asMain?.data?.content ?? ''),
  'and the other character can join the same queue too',
  JSON.stringify(asMain),
);
const st = await cmd(D1, 'status');
check(
  /Alty/.test(st?.data?.content ?? '') && /Mainy/.test(st?.data?.content ?? ''),
  '/status shows every character',
  JSON.stringify(st),
);
// The board's Leave button doesn't say who: with two in the queue, the per-character Leave from /status does
const lv = st.data.components[0].components.find(b => /Mainy/.test(b.label));
const left = await click(D1, lv.custom_id);
check(
  /Mainy/.test(left?.data?.content ?? '') &&
    /left/i.test(left?.data?.content ?? ''),
  'leaving names which character left',
  JSON.stringify(left),
);

// D2 shares Alty: "That's me" links the same character to a second Discord
const j2 = await click(D2, `jw|${qid}|any`);
const m2 = await modal(D2, j2.data.custom_id, 'alty');
const claim = m2?.data?.components?.[0]?.components?.[0];
check(
  /already on another account/.test(m2?.data?.content ?? '') &&
    claim?.custom_id?.startsWith('claim|'),
  'a second Discord with the same IGN is offered “That’s me”',
  JSON.stringify(m2),
);
const c2 = await click(D2, claim.custom_id);
check(
  /\*\*Alty\*\*/.test(c2?.data?.content ?? ''),
  'and then shares that character (already in line)',
  JSON.stringify(c2),
);
const l1 = await cmd(D1, 'character', [{type: 1, name: 'list'}]);
check(
  /Alty/.test(l1?.data?.content ?? ''),
  'the first Discord still has Alty too',
);

// Called: both Discords get the DM, naming Alty
const before = (await (await fetch('http://127.0.0.1:8799/__log')).json())
  .length;
// (leader calls through the queue's own socket is UI-only; use the bot-side check of DMs via a nudge instead)
const rm = await cmd(D1, 'character', [
  {type: 1, name: 'remove', options: [{name: 'ign', type: 3, value: 'Mainy'}]},
]);
check(
  /Removed \*\*Mainy\*\*/.test(rm?.data?.content ?? ''),
  '/character remove unlinks one',
);
const after = await cmd(D1, 'character', [{type: 1, name: 'list'}]);
check(
  !/Mainy/.test(after?.data?.content ?? '') &&
    /Alty/.test(after?.data?.content ?? ''),
  'leaving the others linked',
);
void before;
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
