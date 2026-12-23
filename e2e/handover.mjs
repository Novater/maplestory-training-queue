// Auto-call (default) + auto-seat + "I'm done" + the time's-up prompt: a spot hands itself over.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const [LC, AC, BC] = process.argv.slice(2);
const BASE = 'http://localhost:8787';
let fails = 0;
const check = (ok, what, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + x}`); if (!ok) fails++; };
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
async function ov(code, ign) {
  const c = await b.newContext({ viewport: { width: 380, height: 760 } });
  await c.addInitScript(() => { localStorage.setItem('tq.lang', 'en'); localStorage.setItem('tq.hidePopBar', '1'); });
  const o = await c.newPage(); o.on('dialog', (d) => d.accept());
  await o.clock.install();
  await o.goto(BASE + '/overlay?code');
  await o.getByRole('button', { name: 'Have a code or key?' }).click({ timeout: 4000 }).catch(() => {});
  await o.getByLabel('Your code').fill(code);
  await o.getByRole('button', { name: 'Sign in', exact: true }).click();
  const s = o.getByRole('button', { name: 'I’ve saved it' });
  if (await s.isVisible({ timeout: 2500 }).catch(() => false)) await s.click();
  await o.getByLabel('IGN', { exact: true }).fill(ign);
  await o.getByRole('button', { name: 'Save and find a queue' }).click();
  await o.getByText(/Find a party/).waitFor();
  return o;
}
const join = async (P) => {
  await P.getByRole('button', { name: 'Search', exact: true }).click();
  await P.getByLabel('Search map, channel, room or leader').fill('7');
  await P.locator('.r', { hasText: 'Ch 7' }).getByRole('button', { name: /^Join/ }).first().click();
  const any = P.getByRole('button', { name: 'Any spot', exact: true });
  if (await any.isVisible({ timeout: 1500 }).catch(() => false)) await any.click();
};
const L = await ov(LC, 'Leaddo');
await L.getByRole('button', { name: 'New queue' }).click();
await L.locator('.dlg select').nth(1).selectOption('7');
check(await L.getByLabel(/Call players automatically/).isChecked(), 'new queues call players automatically by default');
await L.locator('.dlg__actions button').last().click();
await L.getByText('Waiting line', { exact: true }).first().waitFor();
// Make it a one-spot party so the hand-over is easy to see.
const A = await ov(AC, 'Alphaa');
await join(A);
await A.getByRole('button', { name: 'On my way' }).waitFor({ timeout: 8000 }).catch(() => {});
check(await A.getByRole('button', { name: 'On my way' }).isVisible(), 'joining with a spot open calls you straight away');
check(await A.locator('.banner--ring').count() > 0, 'the called banner pulses until answered');
await A.getByRole('button', { name: 'On my way' }).click();
await A.getByRole('button', { name: 'I’m done' }).waitFor({ timeout: 8000 }).catch(() => {});
check(await A.getByRole('button', { name: 'I’m done' }).isVisible(), '“On my way” seats them, and they get an I’m done button');
// Time's up: the leader plans 1h for Alphaa; an hour later Alphaa is asked to stay or hand over.
// (For the first 5 minutes the row offers No-show instead of the timer.)
await L.clock.fastForward('05:10');
await L.locator('.r', { hasText: 'Alphaa' }).first().locator('.r__time').click();
await L.getByRole('button', { name: '1h', exact: true }).first().click();
await A.waitForTimeout(800);
await A.clock.fastForward('01:01:00');
await A.getByText('Your planned time is up').waitFor({ timeout: 20000 }).catch(() => {});
check(await A.getByText('Your planned time is up').isVisible(), 'when the planned time runs out, the player is asked: still training or done');
await A.screenshot({ path: '/tmp/shots/h1-timeup.png' });
await A.getByRole('button', { name: '+1h, still training' }).click();
await A.waitForTimeout(1500);
check(!(await A.getByText('Your planned time is up').isVisible()), '+1h keeps them in and the prompt goes away');
await A.getByRole('button', { name: 'I’m done' }).first().click();
await A.getByText(/Find a party/).waitFor({ timeout: 8000 }).catch(() => {});
check(/Find a party/i.test(await A.locator('body').innerText()), 'I’m done takes them out of the party');
await L.waitForTimeout(1000);
check(!(await L.locator('.r:not(.r--leader)', { hasText: 'Alphaa' }).count()), 'and their spot is free for the next player');
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
