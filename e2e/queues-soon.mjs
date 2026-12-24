// Training queues are on hold (coming soon): only rooms can be opened. Run with the server's QUEUES off
// (tools/test/run.sh does: NO_QUEUES=1). Also checks the landing page: just an IGN and Start.
// Run: node e2e/queues-soon.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const BASE = 'http://localhost:8787';
let fails = 0;
const check = (ok, what, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + x}`); if (!ok) fails++; };
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const c = await b.newContext({ viewport: { width: 1280, height: 800 } });
await c.addInitScript(() => { localStorage.setItem('tq.lang', 'en'); localStorage.setItem('tq.hidePopBar', '1'); });
const W = await c.newPage(); W.on('dialog', (d) => d.accept());

// Landing: one field and Start; no other ways to sign in.
await W.goto(BASE + '/');
await W.getByRole('button', { name: 'Start', exact: true }).waitFor();
check(await W.getByRole('heading', { name: /Hang out,\s*train together\./ }).isVisible(), 'the landing leads with the slogan');
check(!(await W.getByText('Have a code or key?').count()) && !(await W.getByRole('link', { name: /Sign in with Discord/ }).count()) && !(await W.getByText('Guild (optional)').count()), 'only an IGN and Start: no code, Discord or guild', await W.locator('.hero__form').innerText());
check(await W.locator('img.hero__shot').evaluate((i) => i.complete && i.naturalWidth > 0), 'the overlay picture loads');
await W.getByLabel('IGN', { exact: true }).fill('Kirra');
await W.getByRole('button', { name: 'Start', exact: true }).click();
await W.getByRole('heading', { name: 'Your overlay is ready.' }).waitFor({ timeout: 8000 }).catch(() => {});
check(await W.getByRole('heading', { name: 'Your overlay is ready.' }).isVisible(), 'signed in, home says the overlay is ready');

// The server refuses a new queue, but rooms open.
const r = await W.evaluate(async () => { const x = await fetch('/api/queues', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mapId: 'x', channel: 3 }) }); return [x.status, (await x.json()).error]; });
check(r[0] === 403 && r[1] === 'queues_soon', 'the server says queues are coming soon', JSON.stringify(r));

// Find a party: New queue is marked Soon and only explains; the dialog's Queue choice can't be picked.
await W.goto(BASE + '/queues');
const soon = W.getByRole('button', { name: /New queue\s*Soon/i });
check(await soon.getAttribute('aria-disabled') === 'true', 'New queue is marked Soon');
await soon.click({ force: true });
check(await W.getByText('Training queues are coming soon. Start a room to train together.').first().isVisible(), 'and tapping it says so');
await W.getByRole('button', { name: /New room/ }).click();
const qOpt = W.getByRole('radio', { name: /Queue/ });
check(await qOpt.getAttribute('aria-disabled') === 'true' && await W.getByRole('radio', { name: /Room/ }).getAttribute('aria-checked') === 'true', 'the dialog starts on Room; Queue is marked Soon');
await qOpt.click({ force: true });
check(await W.getByRole('radio', { name: /Room/ }).getAttribute('aria-checked') === 'true', 'and Queue can’t be picked');
await W.getByRole('button', { name: 'Open room' }).click();
await W.waitForURL(/\/q\//, { timeout: 8000 });
check(/\/q\//.test(W.url()), 'opening a room still works');

// The overlay: New queue marked Soon too (leave the room first so the lobby shows).
const O = await c.newPage();
await W.getByRole('button', { name: 'Close room' }).click().catch(() => {});
await O.goto(BASE + '/overlay');
const ob = O.locator('.b--soon');
await ob.waitFor({ timeout: 8000 }).catch(() => {});
check(/New queue\s*Soon/i.test(await ob.innerText().catch(() => '')), 'the overlay marks New queue Soon', await O.locator('body').innerText().catch(() => ''));

// Signed-out overlay: just the IGN.
const c2 = await b.newContext({ viewport: { width: 380, height: 500 } });
const O2 = await c2.newPage();
await O2.goto(BASE + '/overlay');
await O2.getByRole('button', { name: 'Start' }).waitFor();
check(!(await O2.getByText('Have a code or key?').count()) && !(await O2.getByText('Guild (optional)').count()), 'the overlay asks only for the IGN');

await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
