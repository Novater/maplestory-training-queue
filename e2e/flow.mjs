// End-to-end: a leader and two members in separate browsers, against `wrangler dev`.
// Usage: node e2e/flow.mjs <adminInvite> <memberInvite> [baseUrl]
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? 'playwright');

const [adminCode, code, BASE = 'http://127.0.0.1:8787'] = process.argv.slice(2);
const SHOTS = process.env.SHOTS ?? '/tmp/shots';
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const results = [];
const RUN = Math.random().toString(36).slice(2, 5);
const onFail = async (e) => {
  console.log('ERROR', e.message.split('\n').slice(0, 3).join(' | '), (e.stack || '').split('\n').find((l) => l.includes('flow.mjs')));
  let i = 0;
  for (const c of browser.contexts()) for (const pg of c.pages()) await pg.screenshot({ path: `${SHOTS}/fail-${i++}.png` }).catch(() => {});
  await browser.close();
  process.exit(1);
};
process.on('unhandledRejection', onFail);
process.on('uncaughtException', onFail);
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`); };

async function player(name, invite, ign, job, level, guild, viewport = { width: 1280, height: 800 }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${name}] page error: ${e.message}`));
  await page.goto(`${BASE}/auth/dev?name=${name}${RUN}&invite=${invite}`);
  await page.getByLabel('IGN', { exact: true }).fill(ign.slice(0, 9) + RUN);
  if (guild) await page.getByLabel('Guild (optional)').fill(guild);
  await page.getByRole('button', { name: 'Save and continue' }).click();
  await page.getByRole('heading', { name: 'Your overlay is ready.' }).waitFor(); // home is the overlay launcher
  // On a phone the header's links are in the menu (☰).
  if (await page.locator('.nav__menu').isVisible()) await page.locator('.nav__menu').click();
  await page.getByRole('link', { name: 'Find a party' }).first().click();
  await page.getByRole('heading', { name: 'Find a party' }).waitFor();
  return { ctx, page };
}

const lead = await player('ashwind', adminCode, 'Ashwind', 'Bishop', 74, 'Brightvane');
check('leader signs in with invite and sets up profile', true);
await lead.page.getByRole('button', { name: 'New queue' }).click();
await lead.page.getByLabel('Channel', { exact: true }).selectOption('7');
await lead.page.getByLabel('Rules note (optional)').fill('Level 50+. No leech. Call grace 3 min.');
await lead.page.getByLabel(/Call players automatically/).uncheck(); // this test calls players by hand
await lead.page.getByRole('button', { name: 'Open queue' }).click();
await lead.page.waitForURL(/\/q\/[a-z0-9]+$/);
const qid = lead.page.url().split('/q/')[1];
await lead.page.getByText('Party · 1 in').first().waitFor();
check('leader opens a queue from a map preset', true, qid);

const m1 = await player('tidewren', code, 'Tidewren', 'Cleric', 58, 'Oakhollow');
await m1.page.getByText('Perilous Descent').first().waitFor();
await m1.page.screenshot({ path: `${SHOTS}/1-lobby.png` });
await m1.page.locator('.qrow', { hasText: `Ashwind${RUN}` }).getByRole('button', { name: 'Join', exact: true }).click();
{ const jl = m1.page.getByRole('button', { name: 'Join the line' }); if (await jl.isVisible({ timeout: 1500 }).catch(() => false)) await jl.click({ timeout: 4000 }).catch(() => {}); } // a spot-type step only when the spots are named
await m1.page.getByText('Your place in line').first().waitFor();
const pos1 = await m1.page.locator('.bigpos').textContent();
check('member joins in one tap and sees only their position', pos1 === '#1', pos1);

const m2 = await player('quillon', code, 'Quillon', 'Fighter', 55, null, { width: 390, height: 844 });
await m2.page.locator('.qrow', { hasText: `Ashwind${RUN}` }).getByRole('button', { name: 'Join', exact: true }).click();
{ const jl = m2.page.getByRole('button', { name: 'Join the line' }); if (await jl.isVisible({ timeout: 1500 }).catch(() => false)) await jl.click({ timeout: 4000 }).catch(() => {}); }
await m2.page.getByText('Your place in line').first().waitFor();
check('second member is #2', (await m2.page.locator('.bigpos').textContent()) === '#2');
await m2.page.screenshot({ path: `${SHOTS}/2-member-phone.png` });

await lead.page.getByText('Quillon').first().waitFor();
await lead.page.screenshot({ path: `${SHOTS}/3-leader.png`, fullPage: true });

// Call next: time from the leader's click to the member's screen.
const t0 = Date.now();
await lead.page.getByRole('button', { name: 'Call next' }).first().click();
const tOwn = Date.now();
await lead.page.getByText('Called ·').first().waitFor();
const own = Date.now() - t0;
await m1.page.getByText('You’re up').first().waitFor();
const other = Date.now() - t0;
check('call next reaches the member', true, `own screen ${own} ms, member screen ${other} ms`);
check('member alert latency under 300 ms', other < 300, `${other} ms`);
void tOwn;
await m1.page.screenshot({ path: `${SHOTS}/4-member-called.png` });
await m1.page.getByRole('button', { name: 'On my way' }).click();
await m1.page.getByText('You’re in the party').first().waitFor();
check('On my way seats the member straight away (auto-seat is on by default)', true);
await lead.page.getByRole('button', { name: 'No-show', exact: true }).first().waitFor();
check('the leader can still mark a no-show while they’re on the way', true);
check('member #2 moves up to #1', (await m2.page.locator('.bigpos').textContent()) === '#1');

// Who's training on the member view.
await m2.page.getByRole('heading', { name: 'Waiting line' }).waitFor();
await m2.page.locator('section[aria-label="Party"]').getByText('Tidewren').first().waitFor();
check('member sees the whole party and waiting line, read-only', true);
await m2.page.screenshot({ path: `${SHOTS}/5-whos-training.png`, fullPage: true });

// Remove from party with a reason.
await lead.page.getByRole('button', { name: /Remove Tidewren.* from party/ }).click();
await lead.page.getByText(/Remove Tidewren.* from the party/).first().waitFor();
await lead.page.screenshot({ path: `${SHOTS}/6-remove-dialog.png` });
await lead.page.getByLabel('Swap out').check?.().catch(() => undefined);
await lead.page.locator('label.radio-row', { hasText: 'Swap out' }).click();
await lead.page.getByRole('button', { name: 'Remove, call next' }).click();
await m2.page.getByText('You’re up').first().waitFor();
check('swap out sends the player back and calls the next', (await m1.page.locator('.bigpos').textContent()) === '#1');
await lead.page.getByRole('button', { name: 'No-show' }).click();
await m1.page.getByText('You’re up').first().waitFor();
await lead.page.waitForTimeout(800);
check('no-show takes the called player out of the line and calls the next', !(await m2.page.locator('.bigpos').count()));

// Fill ping to a subscriber who isn't in the line.
const sub = await player('saltmarsh', code, 'Saltmarsh', 'Hermit', 61, 'Lanternfall');
await sub.page.locator('.qrow', { hasText: `Ashwind${RUN}` }).getByRole('button', { name: /Subscribe to/ }).click();
await sub.page.getByText('Subscribed. You’ll get a ping').first().waitFor();
await lead.page.getByText('1 subscribed').first().waitFor();
await lead.page.getByRole('button', { name: 'Ping for fill' }).first().click();
await lead.page.locator('label.radio-row', { hasText: /^Subscribers/ }).click();
await lead.page.getByRole('button', { name: 'Send ping' }).click();
await sub.page.getByText('Fill needed').first().waitFor();
await sub.page.screenshot({ path: `${SHOTS}/7-fill-ping.png` });
await sub.page.getByRole('button', { name: 'Accept' }).click();
await sub.page.waitForURL(/\/q\//);
await sub.page.getByText('You’re up').first().waitFor();
check('subscriber accepts a fill ping and is called', true);
await lead.page.locator('.slot', { hasText: 'Saltmarsh' }).getByRole('button', { name: 'Seat', exact: true }).click();
await lead.page.getByRole('button', { name: 'Keep' }).waitFor();
check('fill is marked with Keep and Release', true);
await lead.page.screenshot({ path: `${SHOTS}/8-leader-fill.png`, fullPage: true });

// Overlay views in the browser (the same UI the Tauri app loads).
const ov = await m1.ctx.newPage(); // (m2 was taken out as a no-show)
await ov.setViewportSize({ width: 380, height: 520 });
await ov.goto(`${BASE}/overlay.html`);
await ov.getByText('Waiting line').first().waitFor();
await ov.screenshot({ path: `${SHOTS}/9-overlay-member.png` });
check('member overlay shows place and party list', true);
const lov = await lead.ctx.newPage();
await lov.setViewportSize({ width: 380, height: 760 });
await lov.goto(`${BASE}/overlay.html`);
await lov.getByRole('button', { name: 'Collapse overlay' }).waitFor(); // always the full view
await lov.getByText('Waiting line').first().waitFor();
await lov.screenshot({ path: `${SHOTS}/10-overlay-leader.png` });
check('leader overlay expanded view loads', true);
// Hotkey: A opens Add player in the overlay.
await lov.keyboard.press('a');
await lov.getByText('Add a player', { exact: true }).first().waitFor();
await lov.getByLabel('IGN', { exact: true }).fill('Sunnet');
await lov.getByRole('button', { name: /^Add .* to line$/ }).click();
await lead.page.getByText('Sunnet').first().waitFor();
check('overlay hotkey A adds a player by hand; web view updates', true);

// Reconnect: reload the leader page and get the same state back quickly.
const r0 = Date.now();
await lead.page.reload();
await lead.page.getByText('Sunnet').first().waitFor();
check('reload to current state', true, `${Date.now() - r0} ms`);

// Close: everyone told.
lead.page.on('dialog', (d) => d.accept());
await lead.page.locator('.appbar').getByRole('button', { name: 'Close queue' }).click();
await m1.page.getByText(/closed by the leader/).first().waitFor();
check('closing tells everyone in the queue', true);

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
