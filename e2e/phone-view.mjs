// On a phone: partyquest.gg is the website (no redirect), with an Overlay view card; the overlay view
// fills the screen, has a Website button in its top bar, and doesn't offer to track EXP (no game here).
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium, devices} = require('/opt/npm-tools/node_modules/playwright');
const [LC] = process.argv.slice(2);
const BASE = 'http://localhost:8787';
let fails = 0;
const check = (ok, what, x = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + x}`);
  if (!ok) fails++;
};
const b = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const c = await b.newContext({
  ...devices['iPhone 13'],
  userAgent: devices['Pixel 7'].userAgent,
});
await c.addInitScript(() => {
  localStorage.setItem('tq.lang', 'en');
});
const P = await c.newPage();
// A host opens a room on a computer first, so the phone has something to look at.
const d = await (
  await b.newContext({viewport: {width: 380, height: 800}})
).newPage();
await d.goto(BASE + '/overlay?code');
await d
  .getByRole('button', {name: 'Have a code or key?'})
  .click({timeout: 4000})
  .catch(() => {});
await d.getByLabel('Your code').fill(LC);
await d.getByRole('button', {name: 'Sign in', exact: true}).click();
const s = d.getByRole('button', {name: 'I’ve saved it'});
if (await s.isVisible({timeout: 2500}).catch(() => false)) await s.click();
await d.getByLabel('IGN', {exact: true}).fill('Leaddo');
await d.getByRole('button', {name: 'Save and start'}).click();
await d.getByText(/Find a party/).waitFor();
if (!(await d.getByRole('button', {name: 'New room'}).isVisible()))
  await d.locator('.section-fold').click();
await d.getByRole('button', {name: 'New room'}).click();
await d.getByLabel('Room name').fill('Phone room');
await d.getByRole('button', {name: 'Open room'}).click();
await d.locator('.here-fold').waitFor({timeout: 8000});

await P.goto(BASE + '/');
await P.waitForTimeout(2000);
check(
  !/\/overlay/.test(P.url()),
  'on a phone, partyquest.gg opens the website (no redirect to the overlay)',
  P.url(),
);
await P.getByRole('textbox').first().fill('Phoney');
await P.getByRole('button', {name: 'Start', exact: true}).click();
const card = P.locator('.home-overlay-card');
check(
  await card.waitFor({timeout: 8000}).then(
    () => true,
    () => false,
  ),
  'the phone home leads with an Overlay view card',
  await P.locator('main')
    .innerText()
    .catch(() => ''),
);
check(
  !(await P.getByText('put it over the game').count()) &&
    !(await P.locator('.hero-art').count()),
  'and no “put it over the game” pitch or desktop overlay picture',
);
check(
  await P.evaluate(
    () => document.documentElement.scrollWidth <= innerWidth + 1,
  ),
  'it fits the phone (no sideways scroll)',
  String(await P.evaluate(() => document.documentElement.scrollWidth)),
);
await P.screenshot({path: '/tmp/shots/p0-phone-home.png'});
await card.click();
await P.waitForURL(/\/overlay/, {timeout: 8000}).catch(() => {});
check(
  /\/overlay/.test(P.url()) &&
    (await P.locator('.overlay')
      .waitFor({timeout: 8000})
      .then(
        () => true,
        () => false,
      )),
  'the card opens the overlay view',
  P.url(),
);
await P.getByText(/Find a party/)
  .waitFor({timeout: 8000})
  .catch(() => {});
check(
  !(await P.getByRole('button', {name: /Track my EXP/}).count()) &&
    !(await P.getByText('Your EXP', {exact: true}).count()),
  'the overlay view on a phone doesn’t offer to track EXP',
);
if (
  (await P.locator('.section-fold').getAttribute('aria-expanded')) === 'false'
)
  await P.locator('.section-fold').click();
await P.locator('.lobby-row-room', {hasText: 'Phone room'})
  .getByRole('button', {name: /^Join/})
  .click();
await P.waitForTimeout(1500);
const ov = await P.evaluate(() => [
  Math.round(document.querySelector('.overlay').getBoundingClientRect().width),
  window.innerWidth,
  Math.round(
    document.querySelector('.overlay').getBoundingClientRect().height,
  ) >=
    window.innerHeight - 2,
  !!document.querySelector('.overlay-browser-bar'),
]);
check(
  Math.abs(ov[0] - ov[1]) <= 2 && ov[2] && !ov[3],
  'it fills the phone screen, without the “keep on top of the game” tip',
  JSON.stringify(ov),
);
await P.screenshot({path: '/tmp/shots/p1-phone.png'});
const site = P.getByRole('link', {name: 'Website'});
check(await site.isVisible(), 'a Website button in the overlay view’s top bar');
await site.click();
await P.waitForTimeout(1500);
check(
  !/\/overlay/.test(P.url()) &&
    (await P.locator('.home-overlay-card').isVisible()),
  'Website goes to the website, with the Overlay view card to go back',
  P.url(),
);
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
