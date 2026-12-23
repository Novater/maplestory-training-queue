// 1. A leader has one in/out-of-party button (on the Leaders row) and the party row's ⋯ only
//    moves them off their spot. 2. The overlay window fits its width and height to the overlay:
//    after folding to the small bar and back, and after the window was dragged wide.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const [LC] = process.argv.slice(2);
const BASE = 'http://localhost:8787';
let fails = 0;
const check = (ok, what, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + x}`); if (!ok) fails++; };
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const c = await b.newContext({ viewport: null }); // unpinned, so the pop-up's own size is real
await c.addInitScript(() => { localStorage.setItem('tq.lang', 'en'); localStorage.setItem('tq.hidePopBar', '1'); });
const opener = await c.newPage();
await opener.goto(BASE + '/');
// The overlay in a pop-up window (which, like the always-on-top window, can be resized by the page).
let [L] = await Promise.all([c.waitForEvent('page'), opener.evaluate(() => window.open('/overlay.html?code', 'ov', 'popup,width=700,height=700'))]);
await L.waitForLoadState();
await L.getByRole('button', { name: 'Have a code or key?' }).click({ timeout: 4000 }).catch(() => {});
await L.getByLabel('Your code').fill(LC);
await L.getByRole('button', { name: 'Sign in', exact: true }).click();
const s = L.getByRole('button', { name: 'I’ve saved it' });
if (await s.isVisible({ timeout: 2500 }).catch(() => false)) await s.click();
await L.getByLabel('IGN', { exact: true }).fill('Leaddo');
await L.getByRole('button', { name: 'Save and find a queue' }).click();
await L.getByText(/Find a party/).waitFor();
const width = () => L.evaluate(() => window.innerWidth);
await L.getByRole('button', { name: 'Search', exact: true }).click();
await L.waitForTimeout(400);
check(Math.abs((await width()) - 380) <= 4, 'the first click fits the window to the overlay’s width (380)', String(await width()));

await L.getByRole('button', { name: 'New queue' }).click();
await L.locator('.dlg select').nth(1).selectOption('7');
await L.locator('.dlg__actions button').last().click();
await L.getByText('Waiting line', { exact: true }).first().waitFor();

// Opening the overlay again: the window opens at the size it last fitted to, and fits itself
// without waiting for a click.
await L.close();
const saved = await opener.evaluate(() => JSON.parse(localStorage.getItem('tq.ovSize') ?? 'null'));
check(saved && Math.abs(saved.w - 380) <= 4 && saved.h > 100, 'closing the overlay remembers its size for next time', JSON.stringify(saved));
const [L2] = await Promise.all([c.waitForEvent('page'), opener.evaluate(() => window.open('/overlay.html', 'ov2', 'popup,width=700,height=900'))]);
await L2.waitForLoadState();
await L2.getByText('Waiting line', { exact: true }).first().waitFor();
await L2.waitForTimeout(3000);
// (Content taller than the screen is capped at the screen's height.)
const h2 = await L2.evaluate(() => [window.innerWidth, window.innerHeight, Math.min(screen.availHeight - 40, Math.ceil(document.querySelector('.ov').getBoundingClientRect().height))]);
check(Math.abs(h2[0] - 380) <= 4 && Math.abs(h2[1] - h2[2]) <= 30, 'a newly opened overlay fits itself without a click (no empty space below)', JSON.stringify(h2));
await L2.close();
const [L3] = await Promise.all([c.waitForEvent('page'), opener.evaluate(() => window.open('/overlay.html', 'ov3', 'popup,width=700,height=700'))]);
await L3.waitForLoadState();
await L3.getByText('Waiting line', { exact: true }).first().waitFor();
L = L3;
// Leader controls: training in a spot.
const leadRow = L.locator('.r--leader', { hasText: 'Leaddo' }).first();
check(await leadRow.getByRole('button', { name: 'Out', exact: true }).isVisible(), 'a leader in a spot has the Out button on the Leaders row');
const partyRow = L.locator('.r:not(.r--leader)', { hasText: 'Leaddo' }).first();
await partyRow.getByRole('button', { name: /More for/ }).click();
check(await L.getByRole('button', { name: 'Off spot' }).isVisible(), 'their party row’s ⋯ has Off spot');
check(!(await L.getByRole('button', { name: 'Out of party' }).count()), 'and no second “Out of party”');
await L.keyboard.press('Escape');
await leadRow.getByRole('button', { name: 'Out', exact: true }).click();
await L.waitForTimeout(800);
check(/running the queue/.test(await leadRow.innerText()), 'Out takes the leader out of the party (still running the queue)', await leadRow.innerText());
check(!(await L.locator('.r:not(.r--leader)', { hasText: 'Leaddo' }).count()), 'and frees their spot');
await leadRow.getByRole('button', { name: 'Join party' }).click();
await L.waitForTimeout(800);
check(/in the party, no spot/.test(await leadRow.innerText()), 'Join party brings them back without a spot', await leadRow.innerText());

// Window fitting: fold to the bar and back.
await L.getByRole('button', { name: 'Collapse overlay' }).click();
await L.waitForTimeout(500);
check(Math.abs((await width()) - 250) <= 4, 'folding to the small bar shrinks the window to 250 wide', String(await width()));
await L.getByRole('button', { name: 'Expand overlay' }).click();
await L.waitForTimeout(500);
check(Math.abs((await width()) - 380) <= 4, 'opening it back up returns to 380 wide', String(await width()));
// Something else widens the window (the way the share box can): the next click puts it back.
await L.evaluate(() => { window.resizeTo(900, window.outerHeight); });
await L.waitForTimeout(300);
await L.evaluate(() => localStorage.setItem('tq.ovWidth', '380')); // as if that wasn't the player
await L.getByText('Waiting line', { exact: true }).first().click();
await L.waitForTimeout(500);
check(Math.abs((await width()) - 380) <= 4, 'a click fits a too-wide window back to the overlay', String(await width()));
// A width the player drags to sticks.
await L.evaluate(() => { window.resizeTo(460 + (window.outerWidth - window.innerWidth), window.outerHeight); });
await L.waitForTimeout(1300);
await L.getByText('Waiting line', { exact: true }).first().click();
await L.waitForTimeout(500);
check(Math.abs((await width()) - 460) <= 4, 'but a width the player chose is kept', String(await width()));
// The window grows for something temporary (here a dialog); closed and opened again, it fits
// the overlay without it.
await L.getByRole('button', { name: 'Settings' }).click();
await L.waitForTimeout(600);
const grown = await L.evaluate(() => window.innerHeight);
await L.close();
const [L4] = await Promise.all([c.waitForEvent('page'), opener.evaluate(() => window.open('/overlay.html', 'ov4', `popup,width=${JSON.parse(localStorage.getItem('tq.ovSize')).w},height=${JSON.parse(localStorage.getItem('tq.ovSize')).h}`))]);
await L4.waitForLoadState();
await L4.getByText('Waiting line', { exact: true }).first().waitFor();
await L4.waitForTimeout(300);
const fit4 = await L4.evaluate(() => [window.innerHeight, Math.min(screen.availHeight - 40, Math.ceil(document.querySelector('.ov').getBoundingClientRect().height))]);
check(Math.abs(fit4[0] - fit4[1]) <= 30, 'after growing for something temporary, a reopened overlay opens at the overlay’s normal height', JSON.stringify({ grown, fit4 }));
// Content changes without a click (someone joins, a notice appears): the window follows by itself.
const h0 = await L4.evaluate(() => window.innerHeight);
await L4.evaluate(() => { const d = document.createElement('div'); d.id = 'grow'; d.style.height = '150px'; document.querySelector('.ov__body').appendChild(d); });
await L4.waitForTimeout(900);
const h1 = await L4.evaluate(() => window.innerHeight);
await L4.evaluate(() => document.getElementById('grow')?.remove());
await L4.waitForTimeout(900);
const h2b = await L4.evaluate(() => window.innerHeight);
check(h1 >= Math.min(h0 + 120, 560 - 5) && Math.abs(h2b - h0) <= 30, 'when the content grows or shrinks without a click, the window follows', JSON.stringify({ h0, h1, h2b }));
await L4.close();
// Inside the always-on-top window the overlay fills it: spare room is overlay, not a blue gap.
const P = await c.newPage();
await P.setViewportSize({ width: 380, height: 800 });
await P.goto(BASE + '/overlay.html?pip=1');
await P.getByText('Waiting line', { exact: true }).first().waitFor();
const fill = await P.evaluate(() => [window.innerHeight, Math.round(document.querySelector('.ov').getBoundingClientRect().height), document.body.classList.contains('pip')]);
check(fill[2] && Math.abs(fill[0] - fill[1]) <= 2, 'in the always-on-top window, the overlay fills the whole window (no blue gap)', JSON.stringify(fill));
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
