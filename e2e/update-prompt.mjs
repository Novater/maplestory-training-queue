// An overlay left open learns when a newer version has gone live and offers Reload.
import {createRequire} from 'node:module';
import {readFileSync, writeFileSync} from 'node:fs';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
const [CODE] = process.argv.slice(2);
const VER = new URL('../apps/web/dist/version.json', import.meta.url);
let fails = 0;
const check = (ok, what, x = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + x}`);
  if (!ok) fails++;
};
const real = readFileSync(VER, 'utf8');
const b = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
try {
  const c = await b.newContext({viewport: {width: 380, height: 700}});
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
  await o.getByLabel('IGN', {exact: true}).fill('Updater');
  await o.getByRole('button', {name: 'Save and start'}).click();
  await o.getByText(/Find a party/).waitFor();
  await o.waitForTimeout(1500);
  check(
    !(await o.locator('.update').count()),
    'no update bar while the version is current',
  );
  // A deploy: a new version.json, and the server restarts (connections reopen).
  writeFileSync(VER, JSON.stringify({v: 'newer-build'}));
  await o.reload(); // the page still runs the old build; the check runs as its connection opens
  await o.getByText(/Find a party/).waitFor();
  await o
    .locator('.update')
    .waitFor({timeout: 8000})
    .catch(() => {});
  check(
    await o.locator('.update').isVisible(),
    'with a newer version live, the overlay says it was updated',
  );
  check(
    await o.getByRole('button', {name: 'Reload'}).isVisible(),
    'with a Reload button',
  );
} finally {
  writeFileSync(VER, real);
  await b.close();
}
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
