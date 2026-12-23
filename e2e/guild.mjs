import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const [LC, AC, BC] = process.argv.slice(2);
const BASE = 'http://localhost:8787';
let fails = 0;
const check = (ok, what, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + x}`); if (!ok) fails++; };
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
async function ov(code, ign, guild) {
  const c = await b.newContext({ viewport: { width: 380, height: 820 } });
  await c.addInitScript(() => { localStorage.setItem('tq.lang', 'en'); localStorage.setItem('tq.hidePopBar', '1'); });
  const o = await c.newPage(); o.on('dialog', (d) => d.accept());
  await o.goto(BASE + '/overlay?code');
  await o.getByRole('button', { name: 'Have a code or key?' }).click({ timeout: 4000 }).catch(() => {});
  await o.getByLabel('Your code').fill(code);
  await o.getByRole('button', { name: 'Sign in', exact: true }).click();
  const s = o.getByRole('button', { name: 'I’ve saved it' });
  if (await s.isVisible({ timeout: 2500 }).catch(() => false)) await s.click();
  await o.getByLabel('IGN', { exact: true }).fill(ign);
  await o.getByLabel('Guild (optional)').fill(guild);
  await o.getByRole('button', { name: 'Save and find a queue' }).click();
  await o.getByText(/Find a party/).waitFor();
  return o;
}
const L = await ov(LC, 'TofuDew', 'Dewdrop');
await L.getByRole('button', { name: 'New queue' }).click();
await L.locator('.dlg select').nth(1).selectOption('7');
await L.getByLabel(/Call players automatically/).uncheck(); // this test calls players by hand
await L.getByLabel(/Name the spots/).check(); // uses the map's spot names
await L.locator('.dlg__actions button').last().click();
await L.getByText('Waiting line', { exact: true }).first().waitFor();
const open = () => L.locator('.r--free').first();
const tag = (await open().locator('.r__k .sr').textContent()).trim(); // the spot's full name, e.g. "Octo spot 2"
await open().getByRole('button', { name: /^More for/ }).click();
await L.getByRole('button', { name: 'Reserve for guild…' }).click();
await L.getByLabel('Guild').fill('Dewdrop');
await L.screenshot({ path: '/tmp/shots/g1-reserve.png' });
await L.getByRole('button', { name: 'Reserve', exact: true }).click();
await L.waitForTimeout(800);
check(/Dewdrop/.test(await L.locator('.r', { hasText: tag }).first().innerText()), 'the spot shows its guild tag', await L.locator('.r', { hasText: tag }).first().innerText());
const A = await ov(AC, 'Lumen', 'Mapleleaf');
const B = await ov(BC, 'Sakuraa', 'dewdrop');
for (const P of [A, B]) {
  await P.getByRole('button', { name: 'Search', exact: true }).click();
  await P.getByLabel('Search map, channel, room or leader').fill('7');
  await P.locator('.r', { hasText: 'Ch 7' }).getByRole('button', { name: /^Join/ }).first().click();
  await P.getByRole('button', { name: 'Any spot', exact: true }).click();
  await P.waitForTimeout(900);
}
await L.waitForTimeout(1000);
const lineTxt = await L.locator('.list-row').allInnerTexts();
check(lineTxt.some((x) => /Sakuraa[\s\S]*Dewdrop/.test(x)) && !lineTxt.some((x) => /Lumen[\s\S]*Dewdrop/.test(x)), 'only the guild member gets a priority tag in the line', JSON.stringify(lineTxt));
await B.waitForTimeout(500);
check(/Dewdrop priority/.test(await B.locator('body').innerText()), 'the guild member sees their priority note');
await L.screenshot({ path: '/tmp/shots/g2-line.png' }); await B.screenshot({ path: '/tmp/shots/g3-member.png' });
// Call next on the reserved spot specifically: guild member first even though Lumen joined first
check(/Call Sakuraa/i.test(await L.locator('.r', { hasText: tag }).first().innerText()), 'the reserved spot’s button offers the guild member (Call Sakuraa), not the earlier Lumen');
await L.locator('button', { hasText: /Call next/i }).first().click();
await L.waitForTimeout(1000);
const rowS = await L.locator('.r', { hasText: 'Sakuraa' }).first().innerText().catch(() => '');
const bt = await L.locator("body").innerText(); check(/Sakuraa[\s\S]{0,120}Called to Octo spot 2/.test(bt), 'Call next calls the guild member (Sakuraa) to the reserved spot first', rowS);
await L.screenshot({ path: '/tmp/shots/g4-called.png' });
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
