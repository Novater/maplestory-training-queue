import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
const [LC, AC, BC] = process.argv.slice(2);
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
async function signIn(code) {
  const c = await b.newContext({viewport: {width: 380, height: 700}});
  await c.addInitScript(() => {
    localStorage.setItem('tq.lang', 'en');
    localStorage.setItem('tq.hidePopBar', '1');
    localStorage.setItem('tq.lobbyOpen', '1');
  });
  const o = await c.newPage();
  o.on('dialog', d => d.accept());
  await o.goto(BASE + '/overlay?code');
  await o
    .getByRole('button', {name: 'Have a code or key?'})
    .click({timeout: 4000})
    .catch(() => {});
  await o.getByLabel('Your code').fill(code);
  await o.getByRole('button', {name: 'Sign in', exact: true}).click();
  const s = o.getByRole('button', {name: 'I’ve saved it'});
  if (await s.isVisible({timeout: 2500}).catch(() => false)) await s.click();
  await o.getByLabel('IGN', {exact: true}).waitFor();
  return o;
}
const L = await signIn(LC);
await L.getByLabel('IGN', {exact: true}).fill('BossAdmin');
await L.getByRole('button', {name: 'Save and start'}).click();
await L.getByText(/Find a party/).waitFor();
const A = await signIn(AC);
await A.getByLabel('IGN', {exact: true}).fill('Mochi');
await A.getByRole('button', {name: 'Save and start'}).click();
await A.getByText(/Find a party/).waitFor();
const B = await signIn(BC);
await B.getByLabel('IGN', {exact: true}).fill('mochi');
await B.getByRole('button', {name: 'Save and start'}).click();
const yes = B.getByRole('button', {name: /Yes, that’s me/});
await yes.waitFor({timeout: 5000}).catch(() => {});
check(await yes.isVisible(), 'a taken IGN offers “Yes, that’s me”');
await B.screenshot({path: '/tmp/shots/c1-claim.png'});
await yes.click();
await B.getByText(/Find a party/)
  .waitFor({timeout: 5000})
  .catch(() => {});
check(
  /Find a party/i.test(await B.locator('body').innerText()),
  'claiming it signs the new account in with that IGN',
);
const meA = await A.evaluate(async () => (await fetch('/api/me')).json());
check(
  !meA.profile,
  'the old account gave up the name',
  JSON.stringify(meA.profile),
);
await B.getByRole('button', {name: /^Account/i}).count();
const r = await B.evaluate(async () => {
  const x = await fetch('/api/profile', {
    method: 'PUT',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({ign: 'BossAdmin', claim: true}),
  });
  return [x.status, (await x.json()).error];
});
check(
  r[1] === 'ign_protected',
  'an admin’s IGN can’t be claimed',
  JSON.stringify(r),
);
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
