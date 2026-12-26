import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
const [ADMIN] = process.argv.slice(2);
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
const ctx = async (w = 520, h = 820) => {
  const c = await b.newContext({viewport: {width: w, height: h}});
  await c.addInitScript(() => {
    localStorage.setItem('tq.lang', 'en');
    localStorage.setItem('tq.hidePopBar', '1');
    localStorage.setItem('tq.lobbyOpen', '1');
  });
  return c.newPage();
};
const meOf = p => p.evaluate(async () => (await fetch('/api/me')).json());

// admin with IGN
const A = await ctx();
await A.goto(BASE + '/?invite=' + ADMIN);
await A.getByText('Set up your profile').waitFor(); // (not the sign-in page's IGN box)
await A.getByLabel('IGN', {exact: true}).fill('BossAdmin');
await A.getByRole('button', {name: /Save/}).first().click();
await A.waitForTimeout(1000);

// 1. website: just an IGN
const P = await ctx();
await P.goto(BASE + '/');
await P.getByRole('heading', {name: /Hang out,\s*train together\./}).waitFor();
await P.screenshot({path: '/tmp/shots/q1-web.png'});
await P.getByLabel('IGN', {exact: true}).fill('Newbie');
await P.getByRole('button', {name: 'Start', exact: true}).click();
await P.waitForTimeout(1500);
const m1 = await meOf(P);
check(
  m1.profile?.ign === 'Newbie',
  'the website signs someone up with just an IGN, no code',
  JSON.stringify(m1.profile),
);
await P.screenshot({path: '/tmp/shots/q2-after.png'});

// 2. same person, new device
const Q = await ctx();
await Q.goto(BASE + '/');
await Q.getByLabel('IGN', {exact: true}).fill('newbie');
await Q.getByRole('button', {name: 'Start', exact: true}).click();
const yes = Q.getByRole('button', {name: /Yes, that’s me/});
await yes.waitFor({timeout: 5000}).catch(() => {});
check(
  await yes.isVisible(),
  'on a new device, the same IGN offers “Yes, that’s me”',
);
await Q.screenshot({path: '/tmp/shots/q3-claim.png'});
await yes.click();
await Q.waitForTimeout(1500);
check(
  (await meOf(Q)).userId === m1.userId,
  'which signs them back into the same account',
);

// 3. overlay
const O = await ctx(380, 700);
await O.goto(BASE + '/overlay');
await O.getByLabel('IGN', {exact: true}).fill('Ovy');
await O.screenshot({path: '/tmp/shots/q4-overlay.png'});
await O.getByRole('button', {name: 'Start', exact: true}).click();
await O.getByText(/Find a party/)
  .waitFor({timeout: 8000})
  .catch(() => {});
check(
  /Find a party/i.test(await O.locator('body').innerText()),
  'the overlay signs up with just an IGN too',
);

// 4. admin's IGN is protected
const R = await ctx();
await R.goto(BASE + '/');
await R.getByLabel('IGN', {exact: true}).fill('BossAdmin');
await R.getByRole('button', {name: 'Start', exact: true}).click();
await R.waitForTimeout(1200);
check(
  /admin account/.test(await R.locator('body').innerText()),
  'an admin’s IGN can’t be used to sign in',
);

// 5. admin closes sign-up
const off = await A.evaluate(async () =>
  (
    await fetch('/api/admin/signup', {
      method: 'PUT',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({open: false}),
    })
  ).json(),
);
const r = await R.evaluate(
  async () =>
    (
      await fetch('/auth/quick', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({ign: 'Late'}),
      })
    ).status,
);
check(
  off.open === false && r === 403,
  'the admin can turn open sign-up off',
  `${JSON.stringify(off)} ${r}`,
);
await A.evaluate(async () =>
  fetch('/api/admin/signup', {
    method: 'PUT',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({open: true}),
  }),
);
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
