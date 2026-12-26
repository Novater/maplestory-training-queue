import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
let fails = 0;
const check = (ok, what, x = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + x}`);
  if (!ok) fails++;
};
const b = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const c = await b.newContext({viewport: {width: 520, height: 700}});
await c.addInitScript(() => {
  localStorage.setItem('tq.lang', 'en');
  localStorage.setItem('tq.hidePopBar', '1');
  localStorage.setItem('tq.lobbyOpen', '1');
});
const p = await c.newPage();
await p.goto('http://localhost:8787/?open=overlay');
await p.getByRole('button', {name: 'Open the overlay'}).waitFor();
await p.screenshot({path: '/tmp/shots/land1.png'});
const [pop] = await Promise.all([
  c.waitForEvent('page'),
  p.getByRole('button', {name: 'Open the overlay'}).click(),
]);
const F = pop.frameLocator('iframe');
await F.getByLabel('IGN', {exact: true}).waitFor({timeout: 10000});
check(true, 'one tap opens the overlay, which asks for the IGN');
await F.getByLabel('IGN', {exact: true}).fill('Landy');
await pop.screenshot({path: '/tmp/shots/land2.png'});
await F.getByRole('button', {name: 'Start', exact: true}).click();
await F.getByText(/Find a party/)
  .waitFor({timeout: 8000})
  .catch(() => {});
check(
  /Find a party/i.test(await F.locator('body').innerText()),
  'after Start the overlay is ready to pick a queue',
);
await p.waitForTimeout(4000);
check(
  !(await p.getByRole('button', {name: /Open (the overlay|it again)/}).count()),
  'the website tab follows along and leaves the landing page',
);
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
