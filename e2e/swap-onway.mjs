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
const L = await ov(LC, 'TofuDew');
await L.getByRole('button', { name: 'New queue' }).click();
await L.locator('.dlg select').nth(1).selectOption('7');
await L.getByLabel(/Call players automatically/).uncheck(); // this test calls players by hand
await L.locator('.dlg__actions button').last().click();
await L.getByText('Waiting line', { exact: true }).first().waitFor();
const A = await ov(AC, 'Alpha'); const B = await ov(BC, 'Bravo');
for (const P of [A, B]) {
  await P.getByRole('button', { name: 'Search', exact: true }).click();
  await P.getByLabel('Search map, channel, room or leader').fill('7');
  await P.locator('.r', { hasText: 'Ch 7' }).getByRole('button', { name: /^Join/ }).first().click();
  const any = P.getByRole('button', { name: 'Any spot', exact: true });
  if (await any.isVisible({ timeout: 1500 }).catch(() => false)) await any.click();
  await P.waitForTimeout(800);
}
await L.locator('button', { hasText: /Call next/i }).first().click();
await A.getByRole('button', { name: 'On my way' }).click();
await L.waitForTimeout(1000);
const row = L.locator('.r', { hasText: 'Alpha' }).first();
check(/On the way/.test(await row.innerText()), 'the auto-seated row says On the way', await row.innerText());
check(await row.getByRole('button', { name: 'No-show' }).isVisible(), 'and has a No-show button');
check(!(await row.getByRole('button', { name: /^Swap/ }).count()), 'no swap icon on the row');
await L.screenshot({ path: '/tmp/shots/s1-onway.png' });
await row.getByRole('button', { name: /^More for/ }).click();
await L.getByRole('button', { name: 'Swap with…' }).click();
await L.screenshot({ path: '/tmp/shots/s2-swapmenu.png' });
await L.getByRole('button', { name: /#1 Bravo/ }).click();
await L.waitForTimeout(1000);
const bt = await B.locator('body').innerText(); check(/up|party|Octo spot 2/i.test(bt) && !/#1s*in line/.test(bt), 'Swap with… from the ⋯ menu swaps Bravo in', bt.slice(0, 200));
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
