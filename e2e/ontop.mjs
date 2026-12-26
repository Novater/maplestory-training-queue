import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
const [CODE] = process.argv.slice(2);
let fails = 0;
const check = (ok, w, x = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${w}${ok ? '' : '  ' + x}`);
  if (!ok) fails++;
};
const b = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const c = await b.newContext({viewport: {width: 1200, height: 800}});
await c.addInitScript(() => {
  localStorage.setItem('tq.lang', 'en');
  localStorage.setItem('tq.hidePopBar', '1');
  localStorage.setItem('tq.lobbyOpen', '1');
});
const o = await c.newPage();
await o.goto('http://localhost:8787/overlay?code');
await o
  .getByRole('button', {name: 'Have a code or key?'})
  .click({timeout: 4000})
  .catch(() => {});
await o.getByLabel('Your code').fill(CODE);
await o.getByRole('button', {name: 'Sign in', exact: true}).click();
const s = o.getByRole('button', {name: 'I’ve saved it'});
if (await s.isVisible({timeout: 2500}).catch(() => false)) await s.click();
await o.getByLabel('IGN', {exact: true}).fill('Topper');
await o.getByRole('button', {name: 'Save and start'}).click();
await o.getByText(/Find a party/).waitFor();
// turn it off via the saved setting, then open the overlay from the website
await o.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('tq.settings') || '{}');
  s.onTop = false;
  localStorage.setItem('tq.settings', JSON.stringify(s));
});
const w = await c.newPage();
await w.goto('http://localhost:8787/');
const [pop] = await Promise.all([
  c.waitForEvent('page'),
  w
    .getByRole('button', {name: /Open (the )?overlay/i})
    .first()
    .click(),
]);
await pop.waitForLoadState();
check(
  /\/overlay(\.html)?\?win=1/.test(pop.url()),
  'with Keep on top off, Open overlay opens an ordinary window',
  pop.url(),
);
await pop.getByText(/Find a party/).waitFor({timeout: 8000});
check(
  !(await pop.locator('.overlay-browser-bar').count()),
  'and it doesn’t nag to pop out',
);
await pop.getByRole('button', {name: 'Settings'}).click();
const box = pop.getByRole('checkbox', {name: /Keep on top of the game/});
check(
  (await box.count()) === 1 && !(await box.isChecked()),
  'settings show Keep on top of the game, off',
);
await pop.screenshot({path: '/tmp/ontop.png'});
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
