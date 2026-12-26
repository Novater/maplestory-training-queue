// The website and the overlay share one sign-in: switching character in one updates the other.
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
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
const c = await b.newContext({viewport: {width: 700, height: 800}});
await c.addInitScript(() => {
  localStorage.setItem('tq.lang', 'en');
  localStorage.setItem('tq.hidePopBar', '1');
  localStorage.setItem('tq.lobbyOpen', '1');
  localStorage.setItem('tq.pickedAt', String(Date.now()));
});
const W = await c.newPage();
const start = async ign =>
  W.evaluate(
    async ign =>
      (
        await fetch('/auth/quick', {
          method: 'POST',
          headers: {'content-type': 'application/json'},
          body: JSON.stringify({ign}),
        })
      ).status,
    ign,
  );
await W.goto(BASE + '/');
await start('Firsty');
await start('Secondy'); // the browser now remembers both; Secondy is signed in
await W.goto(BASE + '/');
await W.getByText('Secondy').first().waitFor();
const O = await c.newPage(); // the overlay (same browser, same sign-in)
await O.goto(BASE + '/overlay');
await O.getByText(/Find a party/).waitFor();
check(
  /Secondy/.test(await O.locator('body').innerText()),
  'the overlay starts as the signed-in character',
);
// Switch on the website
await W.evaluate(async () => {
  const a = await (await fetch('/auth/accounts')).json();
  const f = a.accounts.find(x => x.ign === 'Firsty');
  await fetch('/auth/switch', {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({userId: f.userId}),
  });
});
await W.reload();
await W.getByText('Firsty').first().waitFor();
await O.waitForTimeout(2500);
await O.getByText(/Find a party/)
  .waitFor()
  .catch(() => {});
check(
  /Firsty/.test(await O.locator('body').innerText()),
  'after switching on the website, the overlay follows',
  (await O.locator('body').innerText()).slice(0, 200),
);
// The website opened the always-on-top window: switching in the overlay must not reload the
// website (that would close the window). Pretend the window is open, and mark the page.
await W.evaluate(() => {
  Object.defineProperty(window, 'documentPictureInPicture', {
    value: {window: {}},
    configurable: true,
  });
  window.__mark = 1;
});
await O.evaluate(async () => {
  const a = await (await fetch('/auth/accounts')).json();
  const f = a.accounts.find(x => x.ign === 'Secondy');
  await fetch('/auth/switch', {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({userId: f.userId}),
  });
});
await O.reload();
await O.getByText(/Secondy/)
  .first()
  .waitFor({timeout: 8000})
  .catch(() => {});
await W.getByText('Secondy')
  .first()
  .waitFor({timeout: 8000})
  .catch(() => {});
check(
  await W.evaluate(() => window.__mark === 1),
  'switching in the overlay doesn’t reload the website, so the overlay window stays open',
);
check(
  /Secondy/.test(await W.locator('body').innerText()),
  'and the website still follows to the other character',
  (await W.locator('body').innerText()).slice(0, 200),
);
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
