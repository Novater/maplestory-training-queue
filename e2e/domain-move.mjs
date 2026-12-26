// Moving to the site's own address: a page at the old address goes to the same page at the new
// one, still signed in (a one-time link carries the session; cookies don't cross addresses).
// The test server's "own address" is 127.0.0.1 and the "old" one localhost (APP_URL is set by run.sh).
// Run: node e2e/domain-move.mjs <code>
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
const [HC] = process.argv.slice(2);
const OLD = 'http://localhost:8787',
  NEW = 'http://127.0.0.1:8787';
let fails = 0;
const check = (ok, what, x = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + x}`);
  if (!ok) fails++;
};
const b = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const ctx = await b.newContext({viewport: {width: 1100, height: 800}});
await ctx.addInitScript(() => {
  localStorage.setItem('tq.lang', 'en');
  localStorage.setItem('tq.hidePopBar', '1');
});
// Signed in at the old address.
const o = await ctx.newPage();
await o.goto(OLD + '/overlay?code');
await o
  .getByRole('button', {name: 'Have a code or key?'})
  .click({timeout: 4000})
  .catch(() => {});
await o.getByLabel('Your code').fill(HC);
await o.getByRole('button', {name: 'Sign in', exact: true}).click();
const s = o.getByRole('button', {name: 'I’ve saved it'});
if (await s.isVisible({timeout: 2500}).catch(() => false)) await s.click();
await o.getByLabel('IGN', {exact: true}).fill('Movecat');
await o.getByRole('button', {name: 'Save and start'}).click();
await o.getByText(/Find a party/).waitFor();
const before = (await ctx.cookies(NEW)).filter(c => c.name === 'sid').length;
check(before === 0, 'not signed in at the new address yet');
// The move: same page, new address, still signed in.
await o.goto(OLD + '/auth/move?r=' + encodeURIComponent('/maps?size=4'));
await o.waitForLoadState('networkidle');
check(
  o.url().startsWith(NEW + '/maps?size=4'),
  'a page at the old address moves to the same page at the new one',
  o.url(),
);
check(
  await o
    .locator('.nav')
    .getByText('Movecat')
    .isVisible({timeout: 8000})
    .catch(() => false),
  'still signed in there',
  await o
    .locator('.nav')
    .innerText()
    .catch(() => ''),
);
// The one-time link works once.
const r1 = await fetch(OLD + '/auth/move?r=/', {
  redirect: 'manual',
  headers: {
    cookie: (await ctx.cookies(OLD))
      .map(c => `${c.name}=${c.value}`)
      .join('; '),
  },
});
const link = r1.headers.get('location');
check(
  /\/auth\/magic\?t=/.test(link ?? ''),
  'signed in: the move goes through a one-time sign-in link',
  link,
);
await fetch(link, {redirect: 'manual'});
const again = await fetch(link, {redirect: 'manual'});
check(
  /link=expired/.test(again.headers.get('location') ?? ''),
  'which works only once',
  again.headers.get('location'),
);
// Signed out: just the same page there.
const r2 = await fetch(
  OLD + '/auth/move?r=' + encodeURIComponent('/s/abc123def0'),
  {redirect: 'manual'},
);
check(
  r2.headers.get('location') === NEW + '/s/abc123def0',
  'signed out: straight to the same page',
  r2.headers.get('location'),
);
// Never off to another site.
const r3 = await fetch(
  OLD + '/auth/move?r=' + encodeURIComponent('//evil.example/x'),
  {redirect: 'manual'},
);
check(
  r3.headers.get('location') === NEW + '/',
  'a link to another site goes to the home page instead',
  r3.headers.get('location'),
);
// Already at the new address: back with ?stay=1 (the page stops asking).
const r4 = await fetch(NEW + '/auth/move?r=/maps', {redirect: 'manual'});
check(
  r4.headers.get('location') === '/maps?stay=1',
  'already there: back to the page, told to stay',
  r4.headers.get('location'),
);
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
