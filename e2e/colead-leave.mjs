// A co-leader leaves the queue for good ("Leave queue"); I'm done alone keeps them co-leading.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const [LC, AC] = process.argv.slice(2);
const BASE = 'http://localhost:8787';
let fails = 0;
const check = (ok, what, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + x}`); if (!ok) fails++; };
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
async function ov(code, ign) {
  const c = await b.newContext({ viewport: { width: 380, height: 900 } });
  await c.addInitScript(() => { localStorage.setItem('tq.lang', 'en'); localStorage.setItem('tq.hidePopBar', '1'); localStorage.setItem('tq.settings', JSON.stringify({ shareExp: false, expanded: true, v: 2, sound: false, opacity: 0.5, apiBase: '' })); });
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
const L = await ov(LC, 'Leaddo');
await L.getByRole('button', { name: 'New queue' }).click();
await L.locator('.dlg select').nth(1).selectOption('7');
await L.locator('.dlg__actions button').last().click();
await L.getByText('Waiting line', { exact: true }).first().waitFor();
const A = await ov(AC, 'Coleo');
await A.getByRole('button', { name: 'Search', exact: true }).click();
  await A.getByLabel('Search map, channel, room or leader').fill('7');
await A.locator('.r', { hasText: 'Ch 7' }).getByRole('button', { name: 'More ways to join' }).first().click(); // unnamed spots: leader is under ⋯
await A.getByRole('button', { name: 'As leader', exact: true }).click();
await L.waitForTimeout(1500);
await L.locator('.list-row', { hasText: 'Coleo' }).first().getByRole('button', { name: 'Bring in' }).click();
await A.getByText('Leaders', { exact: true }).first().waitFor({ timeout: 8000 });
const me = A.locator('.r--leader', { hasText: 'Coleo' }).first();
check(await me.getByRole('button', { name: 'Leave queue' }).isVisible(), 'a co-leader has Leave queue on their own row');
check(!(await L.locator('.r--leader', { hasText: 'Leaddo' }).getByRole('button', { name: 'Leave queue' }).count()), 'the leader doesn’t (they close or hand over the queue instead)');
await me.getByRole('button', { name: 'Leave queue' }).click();
await A.getByText(/Find a party/).waitFor({ timeout: 8000 }).catch(() => {});
check(/Find a party/i.test(await A.locator('body').innerText()), 'Leave queue takes the co-leader out of the queue entirely');
await L.waitForTimeout(1200);
check(!(await L.locator('.r--leader', { hasText: 'Coleo' }).count()), 'and they’re gone from the leader’s Leaders list');
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
