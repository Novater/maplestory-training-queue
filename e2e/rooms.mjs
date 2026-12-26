// Rooms: open one, others walk in (no line), size limits, host handover, close, and the web lobby/page.
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
const [HC, AC, BC, CC] = process.argv.slice(2);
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
async function ov(code, ign) {
  const c = await b.newContext({viewport: {width: 380, height: 900}});
  await c.addInitScript(() => {
    localStorage.setItem('tq.lang', 'en');
    localStorage.setItem('tq.hidePopBar', '1');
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
  return o;
}
const shot = async (p, n) => {
  if (SHOTS) await p.screenshot({path: `${SHOTS}/${n}.png`, fullPage: true});
};

const H = await ov(HC, 'Mayahost');
check(
  /partyquest.gg/.test(await H.title()),
  'the overlay window is called partyquest.gg',
  await H.title(),
);
// Find a party starts folded to one line; opening it shows the rooms and New room (no queues).
const fold = H.locator('.section-fold');
check(
  (await fold.getAttribute('aria-expanded')) === 'false' &&
    !(await H.getByRole('button', {name: 'New room'}).count()),
  'Find a party starts folded to one line',
  await H.locator('.overlay').innerText(),
);
check(
  /No rooms open/.test(await H.locator('.overlay-section-fold').innerText()),
  'saying how many rooms are open',
  await H.locator('.overlay-section-fold').innerText(),
);
await fold.click();
check(
  !(await H.getByRole('button', {name: /New queue/}).count()) &&
    !(await H.getByRole('tab').count()),
  'opened: no New queue and no Queues tab: queues are gone',
);
await H.getByRole('button', {name: 'New room'}).click();
check(
  !(await H.getByRole('radio', {name: /Queue/}).count()) &&
    /Room name/.test(await H.locator('.dialog').innerText()),
  'New room opens a room dialog, with no Queue choice',
  await H.locator('.dialog')
    .innerText()
    .catch(() => ''),
);
check(
  !(await H.locator('.dialog').getByLabel('Channel').count()) &&
    (await H.locator('.dialog').locator('#room-map').inputValue()) === '',
  'a room asks for no channel, and its map is optional',
);
await H.getByLabel('Room name').fill('Chill KPQ');
await H.getByRole('button', {name: 'Smaller room'}).click();
await H.getByRole('button', {name: 'Smaller room'}).click();
await H.getByRole('button', {name: 'Smaller room'}).click(); // 6 → 3
check(
  /Password/.test(await H.locator('.dialog').innerText()),
  'the password option is shown as coming later',
);
await shot(H, 'room-new');
await H.getByRole('button', {name: 'Open room'}).click();
await H.locator('.here-fold').waitFor({timeout: 8000});
const strip = `${await H.locator('.overlay-title').innerText()} ${await H.locator('.here-fold').innerText()}`;
check(
  /Chill KPQ/i.test(strip) && /1\/3 here/i.test(strip),
  'the host is inside a 3-person room',
  strip,
);
check(
  !(await H.getByText('Waiting line', {exact: true}).count()),
  'a room has no waiting line',
);

// The title bar's Room menu holds Room settings, Leave room and Close room.
const roomMenu = async (P, item) => {
  await P.getByRole('button', {name: 'Room ▾'}).click();
  if (item) await P.getByRole('menuitem', {name: item}).click();
};
const hasItem = async (P, item) => {
  await P.getByRole('button', {name: 'Room ▾'})
    .click({timeout: 3000})
    .catch(() => {});
  const on = await P.getByRole('menuitem', {name: item})
    .isVisible()
    .catch(() => false);
  await P.keyboard.press('Escape');
  await P.locator('.overlay-title')
    .click()
    .catch(() => {});
  return on;
};
const A = await ov(AC, 'Alicat');
check(
  await A.locator('.overlay-section-fold', {hasText: '1 room open'})
    .waitFor({timeout: 8000})
    .then(
      () => true,
      () => false,
    ),
  'others see “1 room open” on the folded line',
  await A.locator('.overlay-section-fold')
    .innerText()
    .catch(() => ''),
);
await A.locator('.section-fold').click();
const row = A.locator('.lobby-row-room', {hasText: 'Chill KPQ'});
await row.waitFor({timeout: 8000}).catch(() => {});
check((await row.count()) === 1, 'the room shows in the lobby with a ROOM tag');
check(
  /1\/3 here/.test(await row.innerText()) &&
    !/Ch \d/.test(await row.innerText()),
  'with how many are inside, and no channel',
  await row.innerText(),
);
await shot(A, 'room-lobby');
await row.getByRole('button', {name: 'Join'}).click();
await A.locator('.here-fold').waitFor({timeout: 8000});
await A.waitForTimeout(800);
check(
  /2\/3 here/i.test(await A.locator('.here-fold').innerText()),
  'Join walks straight in, no line',
  await A.locator('.here-fold').innerText(),
);
check(
  (await A.locator('.person-row', {hasText: 'Mayahost'})
    .locator('.meter-host')
    .count()) === 1 && !(await A.locator('.r__k--n').count()),
  'the member sees who hosts (a star), and rooms show no spot numbers',
);
check(await hasItem(A, 'Leave room'), 'and has Leave room in the Room menu');
check(
  !(await hasItem(A, /Room settings/)),
  'but not Room settings (that’s the host’s)',
);
await shot(A, 'room-member');

const B = await ov(BC, 'Bobcat');
await B.locator('.section-fold').click();
await B.locator('.lobby-row-room', {hasText: 'Chill KPQ'})
  .getByRole('button', {name: 'Join'})
  .click();
await B.locator('.here-fold').waitFor({timeout: 8000});
await B.waitForTimeout(800);
check(
  /3\/3 here/i.test(await B.locator('.here-fold').innerText()),
  'a third person fills it',
);

const C = await ov(CC, 'Cocat');
await C.locator('.section-fold').click();
await C.waitForTimeout(800);
check(
  await C.locator('.lobby-row-room', {hasText: 'Chill KPQ'})
    .getByRole('button', {name: 'Full'})
    .isDisabled(),
  'a full room can’t be joined from the lobby',
);

// The host can't shrink below who's inside, can grow it, and C walks in.
await H.waitForTimeout(500);
await roomMenu(H, /Room settings/);
check(
  await H.getByText('Room settings', {exact: true}).isVisible(),
  'the host opens Room settings from the Room menu',
);
check(
  await H.getByRole('button', {name: 'Smaller room'}).isDisabled(),
  'the host can’t shrink the room below who’s inside',
);
await H.getByRole('button', {name: 'Bigger room'}).click();
await C.waitForTimeout(1200);
await C.locator('.lobby-row-room', {hasText: 'Chill KPQ'})
  .getByRole('button', {name: 'Join'})
  .click();
await C.locator('.here-fold').waitFor({timeout: 8000});
await C.waitForTimeout(800);
check(
  /4\/4 here/i.test(await C.locator('.here-fold').innerText()),
  'after the host grows it, the fourth walks in',
  await C.locator('.here-fold').innerText(),
);
await shot(H, 'room-host');

// Remove, then the host leaves: the longest inside (Alicat) becomes host.
await H.getByRole('button', {name: 'More for Cocat'}).click();
await H.getByRole('button', {name: 'Remove from room'}).click();
await C.getByText(/removed from the room/)
  .first()
  .waitFor({timeout: 6000})
  .catch(() => {});
const cb = await C.locator('body').innerText();
check(
  !(await C.getByRole('button', {name: 'Room ▾'}).count()),
  'a removed player is out of the room',
  cb,
);
check(
  /removed from the room “Chill KPQ”/.test(cb),
  'and told which room',
  cb.slice(-200),
);
await roomMenu(H, 'Leave room');
await A.waitForTimeout(1500);
check(
  await hasItem(A, /Close room/),
  'when the host leaves, the longest inside becomes host',
);

// The web: lobby row and room page.
const w = await C.context().newPage();
await C.setViewportSize({width: 380, height: 900});
await w.setViewportSize({width: 1200, height: 800});
await w.goto(BASE + '/');
check(
  await w
    .getByRole('heading', {name: /Your overlay is (ready|open)\./})
    .waitFor({timeout: 5000})
    .then(
      () => true,
      () => false,
    ),
  'the website home leads with the overlay',
);
check(
  await w
    .locator('.player-row', {hasText: 'Chill KPQ'})
    .waitFor({timeout: 6000})
    .then(
      () => true,
      () => false,
    ),
  'and lists the open room under it',
  await w
    .locator('.home-list')
    .innerText()
    .catch(() => ''),
);
check(
  /partyquest.gg/.test(await w.locator('.nav').innerText()),
  'the website header says partyquest.gg',
);
check(
  !(await w.locator('.nav').getByRole('link', {name: 'Find a party'}).count()),
  'no Find a party in the menu any more',
);
const roomHref = await w
  .locator('.player-row', {hasText: 'Chill KPQ'})
  .getAttribute('href');
await w.goto(BASE + roomHref + '?join=1');
await w
  .getByText('In the room', {exact: true})
  .first()
  .waitFor({timeout: 8000});
await w.waitForTimeout(1000);
check(
  await w.getByRole('button', {name: 'Leave room'}).isVisible(),
  'joining from the website works',
);
await shot(w, 'room-web');
await w.getByRole('button', {name: 'Leave room'}).click();

// Close: everyone is told.
check(
  !(await A.locator('.overlay-bar .b--close').count()) &&
    !(await A.getByRole('button', {name: 'Leave room'}).count()),
  'no red Close room or Leave room button: they’re in the Room menu',
);
await roomMenu(A, /Close room/);
await A.getByRole('menuitem', {name: /Close for everyone\?/}).click();
await B.getByText(/The room “Chill KPQ” was closed by the host/)
  .first()
  .waitFor({timeout: 6000})
  .catch(() => {});
check(
  /was closed by the host/.test(await B.locator('body').innerText()),
  'closing tells the others',
  await B.locator('body').innerText(),
);
check(
  /partyquest.gg/i.test(await B.locator('.overlay-title').innerText()),
  'and their title bar goes back to partyquest.gg',
  await B.locator('.overlay-title').innerText(),
);
await A.waitForTimeout(500);
check(
  /This room is closed/.test(await A.locator('body').innerText()),
  'and the host sees it closed',
);
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
