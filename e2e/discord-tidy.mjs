// Private ("Only you can see this") bot replies in the server are deleted after a while.
import crypto from 'node:crypto';
import fs from 'node:fs';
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
  return (
    await fetch(BASE + '/discord/interactions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-signature-ed25519': sig,
        'x-signature-timestamp': ts,
      },
      body,
    })
  ).json();
}
const r = await send({
  type: 2,
  token: 'tok-guild-1',
  guild_id: 'G1',
  locale: 'en-US',
  member: {user: {id: '515151515151515151', username: 'x'}},
  data: {name: 'queues'},
});
check(
  r?.type === 4 && r.data.flags & 64,
  'a /queues reply in the server is private',
  JSON.stringify(r),
);
await send({
  type: 2,
  token: 'tok-dm-1',
  locale: 'en-US',
  user: {id: '515151515151515151', username: 'x'},
  data: {name: 'queues'},
});
await new Promise(res => setTimeout(res, 7000));
const log = await (await fetch('http://127.0.0.1:8799/__log')).json();
check(
  log.some(
    x =>
      x.method === 'DELETE' &&
      x.url === '/webhooks/123456789012345678/tok-guild-1/messages/@original',
  ),
  'after the delay the bot deletes its private reply',
);
check(
  !log.some(x => x.method === 'DELETE' && x.url.includes('tok-dm-1')),
  'replies in DMs are left alone',
);
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
