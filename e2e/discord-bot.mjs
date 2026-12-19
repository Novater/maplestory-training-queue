// End-to-end: Discord bot <-> queue <-> leader's overlay, against a stand-in Discord API.
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const [LEAD, WEB] = process.argv.slice(2);
const BASE = 'http://localhost:8787';
const priv = crypto.createPrivateKey(fs.readFileSync(process.env.DISCORD_TEST_KEY ?? 'discord-test-key.pem'));
let fails = 0;
const check = (ok, what, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + extra}`); if (!ok) fails++; };

async function send(i, sign = true) {
  const body = JSON.stringify(i);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.sign(null, Buffer.from(ts + body), priv).toString('hex');
  const r = await fetch(BASE + '/discord/interactions', { method: 'POST', headers: { 'content-type': 'application/json', 'x-signature-ed25519': sign ? sig : '00'.repeat(64), 'x-signature-timestamp': ts }, body });
  return { status: r.status, j: await r.json().catch(() => null) };
}
const user = (id, name) => ({ id, username: name });
const guild = (uid, data, type = 2, extra = {}) => ({ type, guild_id: 'G1', locale: 'en-US', member: { user: user(uid, 'u' + uid) }, data, ...extra });
const dmI = (uid, data, type, extra = {}) => ({ type, locale: 'en-US', user: user(uid, 'u' + uid), data, ...extra });
const mlog = async () => (await fetch('http://127.0.0.1:8799/__log')).json();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// --- signature and handshake
check((await send({ type: 1 }, false)).status === 401, 'rejects a request without a valid Discord signature');
check((await send({ type: 1 })).j?.type === 1, 'answers Discord’s endpoint check');

// --- leader opens a queue in the overlay
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const c = await b.newContext({ viewport: { width: 380, height: 760 } });
await c.addInitScript(() => { localStorage.setItem('tq.lang', 'en'); localStorage.setItem('tq.hidePopBar', '1'); });
const L = await c.newPage();
L.on('dialog', (d) => d.accept());
await L.goto(BASE + '/overlay');
await L.getByLabel('Your code').fill(LEAD);
await L.getByRole('button', { name: /Sign in/ }).click();
const save = L.getByRole('button', { name: 'I’ve saved it' });
if (await save.isVisible({ timeout: 2500 }).catch(() => false)) await save.click();
await L.getByLabel('IGN', { exact: true }).fill('Leadbot');
await L.getByRole('button', { name: 'Save and find a queue' }).click();
await L.getByRole('button', { name: 'New queue' }).click();
await L.locator('.dlg select').nth(1).selectOption('5');
await L.locator('.dlg__actions button').last().click();
await L.getByText('Waiting line', { exact: true }).first().waitFor();
await wait(4500);

// --- autocomplete and sign-up
const ac = await send(guild('111111111111111111', { name: 'join', options: [{ name: 'queue', value: '5', type: 3, focused: true }] }, 4));
const qChoice = ac.j?.data?.choices?.[0];
check(ac.j?.type === 8 && /Ch 5/.test(qChoice?.name ?? ''), 'autocomplete lists the open queue', JSON.stringify(ac.j));
const qid = qChoice?.value;
const sp = await send(guild('111111111111111111', { name: 'join', options: [{ name: 'queue', value: qid, type: 3 }, { name: 'spot', value: '', type: 3, focused: true }] }, 4));
check(sp.j?.data?.choices?.some((x) => x.name === 'Octo'), 'autocomplete offers the queue’s spot types', JSON.stringify(sp.j));
const j1 = await send(guild('111111111111111111', { name: 'join', options: [{ name: 'queue', value: qid, type: 3 }, { name: 'spot', value: 'Octo', type: 3 }] }));
check(j1.j?.type === 9 && j1.j.data.custom_id.startsWith('signup|j|'), 'a new Discord user gets the “your character” form', JSON.stringify(j1.j));
const modal = (uid, cid, ign) => send(guild(uid, { custom_id: cid, components: [{ type: 1, components: [{ type: 4, custom_id: 'ign', value: ign }] }, { type: 1, components: [{ type: 4, custom_id: 'guild', value: '' }] }] }, 5));
const m1 = await modal('111111111111111111', j1.j.data.custom_id, 'Discordo');
check(/#1\*\* in line for Ch 5/.test(m1.j?.data?.content ?? ''), 'after the form they’re in line, and told their place', JSON.stringify(m1.j));

// --- the join reply has a one-time "Open the overlay" link that signs them in
const link = m1.j?.data?.components?.[0]?.components?.find((x) => x.style === 5)?.url ?? '';
check(/\/auth\/magic\?t=/.test(link), 'the join reply has an “Open the overlay” link', JSON.stringify(m1.j?.data?.components));
{
  const c2 = await b.newContext({ viewport: { width: 1000, height: 700 } });
  await c2.addInitScript(() => localStorage.setItem('tq.lang', 'en'));
  const P = await c2.newPage();
  await P.goto(link.replace(/^https?:\/\/[^/]+/, BASE)); await P.waitForTimeout(1500);
  const me = await P.evaluate(() => fetch('/api/me').then((r) => r.json()));
  check(me?.profile?.ign === 'Discordo' && me.currentQueueId === qid, 'opening it signs them in as their character, in their queue', JSON.stringify(me).slice(0, 120));
  check(await P.getByRole('button', { name: /Open overlay/i }).count() > 0, 'and lands on the page with Open overlay');
  await P.screenshot({ path: '/tmp/shots/magic-home.png' });
  const c3 = await b.newContext();
  const P3 = await c3.newPage();
  await P3.goto(link.replace(/^https?:\/\/[^/]+/, BASE)); await P3.waitForTimeout(1200);
  const me3 = await P3.evaluate(() => fetch('/api/me').then((r) => r.status));
  check(me3 === 401 && /expired or was already used/.test(await P3.locator('body').innerText()), 'the same link can’t be used twice');
  await c2.close(); await c3.close();
}

// --- the leader's overlay updates live, with the DISCORD badge
await L.waitForTimeout(1500);
const row = L.locator('.list-row', { hasText: 'Discordo' });
check(await row.count() === 1, 'the leader’s overlay shows the Discord player in the line');
check((await row.locator('.ovdot').innerText().catch(() => '')).toLowerCase().includes('discord'), 'with a DISCORD badge', await row.innerText().catch(() => ''));
await L.screenshot({ path: '/tmp/shots/bot-leader.png' });

// --- status, a second join is refused politely
const st = await send(guild('111111111111111111', { name: 'status' }));
check(/#1\*\* in line/.test(st.j?.data?.content ?? ''), '/status shows their place');

// --- leader pings a Discord player from the waiting line
await L.locator('.list-row', { hasText: 'Discordo' }).getByRole('button', { name: 'Ping Discordo' }).click();
await wait(2000);
let nlog = await mlog();
check(nlog.some((x) => x.url === '/channels/dm-111111111111111111/messages' && /is pinging you/.test(x.body?.content ?? '') && /#1 in line/.test(x.body?.content ?? '')), 'the leader’s ping reaches a Discord player as a DM');

// --- an existing site player links Discord with a code, then gets pinged in the overlay and on Discord
const cw = await b.newContext({ viewport: { width: 380, height: 760 } });
await cw.addInitScript(() => { localStorage.setItem('tq.lang', 'en'); localStorage.setItem('tq.hidePopBar', '1'); });
const W = await cw.newPage();
await W.goto(BASE + '/overlay');
await W.getByLabel('Your code').fill(WEB);
await W.getByRole('button', { name: /Sign in/ }).click();
const sv = W.getByRole('button', { name: 'I’ve saved it' });
if (await sv.isVisible({ timeout: 2500 }).catch(() => false)) await sv.click();
await W.getByLabel('IGN', { exact: true }).fill('Webby');
await W.getByRole('button', { name: 'Save and find a queue' }).click();
await W.getByText(/Not in a queue/).waitFor();
const taken = await send(guild('444444444444444444', { name: 'join', options: [{ name: 'queue', value: qid, type: 3 }] }));
const tk = await modal('444444444444444444', taken.j.data.custom_id, 'Webby');
check(/Link Discord/.test(tk.j?.data?.content ?? ''), 'signing up in Discord with a taken IGN points to Link Discord', tk.j?.data?.content);
await W.getByRole('button', { name: 'Settings' }).click();
await W.getByRole('button', { name: 'Link Discord' }).click();
const cmd = (await W.locator('.linkcode__cmd').innerText()).trim();
await W.screenshot({ path: '/tmp/shots/link-code.png' });
check(/^\/link code:[2-9A-Z]{6}$/.test(cmd), 'Link Discord in the overlay shows a /link code', cmd);
const lk = await send(guild('444444444444444444', { name: 'link', options: [{ name: 'code', value: cmd.split(':')[1], type: 3 }] }));
check(/Linked ✓.*Webby/.test(lk.j?.data?.content ?? ''), '/link with the code links this Discord to Webby', lk.j?.data?.content);
const reuse = await send(guild('555555555555555555', { name: 'link', options: [{ name: 'code', value: cmd.split(':')[1], type: 3 }] }));
check(/didn’t work/.test(reuse.j?.data?.content ?? ''), 'a code works only once');
await W.keyboard.press('Escape').catch(() => {});
await W.goto(BASE + '/overlay'); await W.waitForTimeout(1500);
await W.getByLabel('Search map, channel or leader').fill('5');
await W.locator('.r', { hasText: 'Ch 5' }).getByRole('button', { name: /^Join/ }).first().click();
await W.getByRole('button', { name: 'Any spot', exact: true }).click().catch(() => {});
await W.waitForTimeout(1500);
await L.locator('.list-row', { hasText: 'Webby' }).getByRole('button', { name: 'Ping Webby' }).click();
await W.waitForTimeout(2000);
check(/Leadbot is pinging you/.test(await W.locator('.banner--nudge').innerText().catch(() => '')), 'the ping shows in the player’s overlay');
await W.screenshot({ path: '/tmp/shots/nudge-overlay.png' });
nlog = await mlog();
check(nlog.some((x) => x.url === '/channels/dm-444444444444444444/messages' && /is pinging you/.test(x.body?.content ?? '')), '…and as a Discord DM, since they linked Discord');
await W.getByRole('button', { name: 'Leave' }).first().click().catch(() => {});
await cw.close();

// --- call: DM with buttons
await L.locator('button', { hasText: /Call next/i }).first().click();
await wait(2500);
let log = await mlog();
const callDm = log.find((x) => x.method === 'POST' && x.url === '/channels/dm-111111111111111111/messages' && /You’re up/.test(x.body?.content ?? ''));
check(!!callDm, 'being called sends a Discord DM', JSON.stringify(log.slice(-4)));
check(callDm?.body?.components?.[0]?.components?.some((c) => c.custom_id?.startsWith('ack|')), 'the DM has an “On my way” button');
check(/\/w Leadbot/.test(callDm?.body?.content ?? ''), 'the DM includes the leader’s whisper command');
const ack = await send(dmI('111111111111111111', { custom_id: `ack|${qid}`, component_type: 2 }, 3, { message: { content: callDm.body.content, components: callDm.body.components } }));
check(ack.j?.type === 7 && JSON.stringify(ack.j.data.components).includes('On your way'), '“On my way” from the DM updates the DM', JSON.stringify(ack.j));
await L.waitForTimeout(1000);
check(/on the way/i.test(await L.locator('.called').first().innerText().catch(() => '')), 'and the leader sees “on the way”');

// --- seat: the DM is edited
await L.mouse.click(5, 5); await L.keyboard.press('s');
await wait(2500);
log = await mlog();
check(log.some((x) => x.method === 'PATCH' && x.url.startsWith('/channels/dm-111111111111111111/') && /You’re in/.test(x.body?.content ?? '')), 'seating them edits the DM to “You’re in”');

// --- live board in the channel
await wait(3500);
log = await mlog();
const boardPost = log.find((x) => x.method === 'POST' && x.url === '/channels/999999999999999999/messages' && x.body?.embeds);
check(!!boardPost, 'the live board is posted in the queue channel', JSON.stringify(log.map((x) => x.method + ' ' + x.url)));
const boardEdits = log.filter((x) => x.method === 'PATCH' && x.url.startsWith('/channels/999999999999999999/') && x.body?.embeds);
check(boardEdits.length >= 1 || /Discordo/.test(JSON.stringify(boardPost?.body ?? '')), 'and kept up to date', String(boardEdits.length));

// --- fill ping: channel post with role mention; a new Discord user takes it
await L.locator('button', { hasText: /Ping for fill/i }).first().click();
await L.waitForTimeout(500);
await L.getByRole('button', { name: 'Send ping' }).click();
await wait(2500);
log = await mlog();
const fill = log.find((x) => x.method === 'POST' && x.url === '/channels/999999999999999999/messages' && /needed now/.test(x.body?.content ?? ''));
check(!!fill && /<@&888888888888888888>/.test(fill.body.content), 'a fill ping posts in the channel and mentions the ping role', JSON.stringify(log.slice(-3)));
const fillId = fill?.body?.components?.[0]?.components?.[0]?.custom_id ?? '';
const f1 = await send(guild('222222222222222222', { custom_id: fillId, component_type: 2 }, 3));
check(f1.j?.type === 9, 'a Discord user without a character gets the form first');
const f2 = await modal('222222222222222222', f1.j?.data?.custom_id ?? '', 'Fillguy');
check(/You got it/.test(f2.j?.data?.content ?? ''), '…then takes the spot', JSON.stringify(f2.j));
const f3 = await send(guild('333333333333333333', { custom_id: fillId, component_type: 2 }, 3));
const f3b = f3.j?.type === 9 ? await modal('333333333333333333', f3.j.data.custom_id, 'Latecomer') : f3;
check(/Too late|ended/.test(f3b.j?.data?.content ?? ''), 'a second taker is told it’s gone', JSON.stringify(f3b.j));
await wait(2000);
log = await mlog();
check(log.some((x) => x.method === 'PATCH' && x.url.startsWith('/channels/999999999999999999/') && /Filled/.test(x.body?.content ?? '')), 'the fill post changes to “Filled”');

// --- leave, /queues
const lv = await send(guild('111111111111111111', { name: 'leave' }));
check(/You left/.test(lv.j?.data?.content ?? ''), '/leave works');
await L.waitForTimeout(1200);
check(await L.locator('.r', { hasText: 'Discordo' }).count() === 0, 'and the leader’s overlay drops them');
const qs = await send(guild('111111111111111111', { name: 'queues' }));
check(/Ch 5/.test(qs.j?.data?.content ?? ''), '/queues lists the queue');

// --- Vietnamese
const vi = await send({ ...guild('111111111111111111', { name: 'status' }), locale: 'vi' });
check(/hàng chờ/i.test(vi.j?.data?.content ?? ''), 'replies in Vietnamese for Vietnamese Discord users', vi.j?.data?.content);

// --- closing updates the board
await L.getByRole('button', { name: 'Settings' }).click();
await L.getByRole('button', { name: 'Close queue' }).click();
await wait(4500);
log = await mlog();
check(log.some((x) => x.method === 'PATCH' && x.url.startsWith('/channels/999999999999999999/') && /closed/.test(JSON.stringify(x.body?.embeds ?? ''))), 'closing the queue marks its board closed');
check(log.every((x) => x.auth === 'Bot test-token'), 'every Discord call uses the bot token');
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
