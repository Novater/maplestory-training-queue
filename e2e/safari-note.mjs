// A browser without the always-on-top window (Safari): the overlay and the site say so plainly.
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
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
  viewport: {width: 380, height: 800},
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
});
await c.addInitScript(() => {
  localStorage.setItem('tq.lang', 'en');
  delete window.documentPictureInPicture;
});
const L = await c.newPage();
await L.goto(BASE + '/overlay?code');
await L.getByRole('button', {name: 'Have a code or key?'})
  .click({timeout: 4000})
  .catch(() => {});
await L.getByLabel('Your code').fill(LC);
await L.getByRole('button', {name: 'Sign in', exact: true}).click();
const s = L.getByRole('button', {name: 'I’ve saved it'});
if (await s.isVisible({timeout: 2500}).catch(() => false)) await s.click();
await L.getByLabel('IGN', {exact: true}).fill('Safarii');
await L.getByRole('button', {name: 'Save and start'}).click();
await L.getByText(/Find a party/).waitFor();
check(
  await L.getByText(
    'Safari can’t keep this on top of the game. Open the site in Chrome or Edge.',
  ).isVisible(),
  'in Safari, the overlay says it can’t stay on top and to use Chrome or Edge',
);
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
