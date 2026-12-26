// Rooms: people who go away are marked away after a short grace, folded under "Away", moved out
// after the room's limit, and told why with Rejoin. Run with a short "minute":
//   tools/test/fresh.sh --var ROOM_MINUTE_MS:1000   (3 s grace; limits in seconds)
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
const [HC, AC, BC] = process.argv.slice(2);
const BASE = 'http://localhost:8787';
const SHOTS = process.env.SHOTS;
let fails = 0;
const check = (ok, what, x = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + x}`);
  if (!ok) fails++;
};
const b = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const shot = async (p, n) => {
  if (SHOTS) await p.screenshot({path: `${SHOTS}/${n}.png`, fullPage: true});
};
async function ov(code, ign) {
  const c = await b.newContext({viewport: {width: 380, height: 900}});
  await c.addInitScript(() => {
    localStorage.setItem('tq.lang', 'en');
    localStorage.setItem('tq.hidePopBar', '1');
    localStorage.setItem('tq.lobbyOpen', '1');
    localStorage.setItem(
      'tq.settings',
      JSON.stringify({
        shareExp: false,
        expanded: true,
        v: 2,
        sound: false,
        opacity: 0.5,
        apiBase: '',
      }),
    );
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
  await o.getByLabel('IGN', {exact: true}).fill(ign);
  await o.getByRole('button', {name: 'Save and start'}).click();
  await o.getByText(/Find a party/).waitFor();
  return {o, c};
}
const until = async (fn, ms = 15000) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn().catch(() => false)) return true;
    await new Promise(r => setTimeout(r, 300));
  }
  return false;
};

const {o: H} = await ov(HC, 'Mayahost');
await H.getByRole('button', {name: 'New room'}).click();
await H.getByLabel('Room name').fill('Bishop leech');
for (let i = 0; i < 4; i++)
  await H.getByRole('button', {name: 'Smaller room'}).click(); // 6 → 2
await H.getByRole('button', {name: 'Open room'}).click();
await H.locator('.here-fold').waitFor({timeout: 8000});
check(
  !(await H.getByText('Inside', {exact: true}).count()),
  'no "Inside" heading over the people who are here',
);
check(
  !(await H.getByRole('group', {name: /away for/i}).count()),
  'host settings are out of the way',
);
await H.getByRole('button', {name: 'Room ▾'}).click();
check(
  /2 people · away 20 min/.test(
    await H.getByRole('menuitem', {name: /Room settings/}).innerText(),
  ),
  'the Room menu shows them in short',
  await H.locator('.room-menu-list')
    .innerText()
    .catch(() => ''),
);
await H.getByRole('menuitem', {name: /Room settings/}).click();
check(
  (await H.getByRole('group', {name: /away for/i})
    .getByRole('button', {name: '20 min', pressed: true})
    .count()) === 1,
  'the host’s away setting starts at 20 min',
);

const A = await ov(AC, 'Alicat');
await A.o
  .locator('.lobby-row-room', {hasText: 'Bishop leech'})
  .getByRole('button', {name: 'Join'})
  .click();
await A.o.locator('.here-fold').waitFor({timeout: 8000});
await H.waitForTimeout(800);
check(
  /2\/2 here/i.test(await H.locator('.here-fold').innerText()),
  'two here fills a 2-person room',
  await H.locator('.here-fold').innerText(),
);

// Alicat closes everything: after the grace she's away, folded under Away, and her seat frees up.
await A.o.close();
check(
  await until(async () =>
    /Away\s*· 1/i.test(
      await H.locator('.away-section')
        .innerText()
        .catch(() => ''),
    ),
  ),
  'gone a few minutes: marked away',
  await H.locator('.away-section')
    .innerText()
    .catch(() => ''),
);
check(
  /1\/2 here/i.test(await H.locator('.here-fold').innerText()),
  'the here line counts the one still here',
  await H.locator('.here-fold').innerText(),
);
const sec = H.locator('.away-section');
check(
  /Away\s*· 1/i.test(await sec.innerText()) &&
    /out after 20 min/.test(await sec.innerText()),
  'an Away section says when people are moved out',
  await sec.innerText(),
);
check(
  (await sec.getAttribute('aria-expanded')) === 'false' &&
    (await H.locator('.name-chip-away', {hasText: 'Alicat'}).count()) === 1,
  'Away starts folded, as name chips',
);
await sec.click();
check(
  /leaves in \d+ min/.test(
    await H.locator('.lobby-row-away', {hasText: 'Alicat'}).innerText(),
  ),
  'opened, each away person says when they leave',
  await H.locator('.lobby-row-away')
    .innerText()
    .catch(() => ''),
);
await shot(H, 'away-open');
// Fold the people here with the control right above them (under your own EXP).
check(
  !(await H.locator('.room-strip').count()) &&
    (await H.locator('.here-fold').count()) === 1,
  'no room strip: the fold control and count sit right above the people',
);
await H.locator('.here-fold').click();
check(
  (await H.locator('.nchips .name-chip', {hasText: 'Mayahost'}).count()) ===
    1 && !(await H.locator('.lobby-row', {hasText: 'Mayahost (you)'}).count()),
  'Fold to names folds the people here',
);
await H.reload();
await H.locator('.here-fold').waitFor({timeout: 8000});
check(
  (await H.locator('.here-fold').getAttribute('aria-expanded')) === 'false' &&
    (await H.locator('.away-section').getAttribute('aria-expanded')) === 'true',
  'folding is remembered',
);
await H.locator('.here-fold').click();

// Away people don't take a seat: Bobcat can walk in to the 2-person room.
const {o: B} = await ov(BC, 'Bobcat');
const brow = B.locator('.lobby-row-room', {hasText: 'Bishop leech'});
await brow.waitFor({timeout: 8000});
check(
  await until(async () => /1\/2 here · 1 away/.test(await brow.innerText())),
  'the lobby row shows here and away',
  await brow.innerText(),
);
check(
  await brow.getByRole('button', {name: 'Join'}).isEnabled(),
  'an away person doesn’t make the room full',
);

// The host picks 10 "minutes" (10 s here): Alicat is moved out.
await H.getByRole('button', {name: 'Room ▾'}).click();
await H.getByRole('menuitem', {name: /Room settings/}).click();
await H.getByRole('group', {name: /away for/i})
  .getByRole('button', {name: '10 min'})
  .click();
check(
  await until(async () =>
    /out after 10 min/.test(await H.locator('.away-section').innerText()),
  ),
  'the host can shorten it',
);
check(
  await until(
    async () =>
      !(await H.locator('.away-section').count()) &&
      /1\/2 here/i.test(await H.locator('.here-fold').innerText()),
    20000,
  ),
  'after the limit, the away person is moved out',
  await H.locator('.here-fold').innerText(),
);

// Alicat comes back: told why, with Rejoin.
const A3 = await A.c.newPage();
await A3.goto(BASE + '/overlay');
if (A3) {
  const note = await until(
    async () =>
      /You left Bishop leech after 10 min away/.test(
        await A3.locator('body').innerText(),
      ),
    6000,
  );
  check(
    note,
    'coming back, she’s told she left after 10 min away',
    (await A3.locator('body').innerText()).slice(0, 300),
  );
  const rj = A3.locator('.rejoin');
  check(
    (await rj.count()) === 1 && /Your last room/.test(await rj.innerText()),
    'with a Rejoin card for the room',
  );
  await shot(A3, 'away-rejoin');
  await rj.getByRole('button', {name: 'Rejoin'}).click();
  await A3.locator('.here-fold')
    .waitFor({timeout: 8000})
    .catch(() => {});
  check(
    await A3.getByRole('button', {name: 'Room ▾'})
      .isVisible()
      .catch(() => false),
    'Rejoin walks back in',
  );
}

await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
