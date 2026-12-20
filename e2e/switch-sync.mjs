// The website and the overlay share one sign-in: switching character in one updates the other.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const BASE = 'http://localhost:8787';
let fails = 0;
const check = (ok, what, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + x}`); if (!ok) fails++; };
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const c = await b.newContext({ viewport: { width: 700, height: 800 } });
await c.addInitScript(() => { localStorage.setItem('tq.lang', 'en'); localStorage.setItem('tq.hidePopBar', '1'); localStorage.setItem('tq.pickedAt', String(Date.now())); });
const W = await c.newPage();
const start = async (ign) => W.evaluate(async (ign) => (await fetch('/auth/quick', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ign }) })).status, ign);
await W.goto(BASE + '/');
await start('Firsty');
await start('Secondy'); // the browser now remembers both; Secondy is signed in
await W.goto(BASE + '/');
await W.getByText('Secondy').first().waitFor();
const O = await c.newPage(); // the overlay (same browser, same sign-in)
await O.goto(BASE + '/overlay');
await O.getByText(/Not in a queue/).waitFor();
check(/Secondy/.test(await O.locator('body').innerText()), 'the overlay starts as the signed-in character');
// Switch on the website
await W.evaluate(async () => { const a = await (await fetch('/auth/accounts')).json(); const f = a.accounts.find((x) => x.ign === 'Firsty'); await fetch('/auth/switch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: f.userId }) }); });
await W.reload();
await W.getByText('Firsty').first().waitFor();
await O.waitForTimeout(2500);
await O.getByText(/Not in a queue/).waitFor().catch(() => {});
check(/Firsty/.test(await O.locator('body').innerText()), 'after switching on the website, the overlay follows', (await O.locator('body').innerText()).slice(0, 200));
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
