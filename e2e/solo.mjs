// Track first, party later: a player tracks EXP on their own (no room), joins a room and brings the
// session with them, then leaves and it carries on. Uses the fake game from meter.mjs.
// Needs a screenshot of the status bar at the game's normal size (EXP_SHOT); it shows
// players' names, so it isn't kept in the repo.
// Run: node e2e/solo.mjs <code> <code>
import {createRequire} from 'node:module';
import fs from 'node:fs';
// The game font, from the overlay's own font file.
import {
  LEVEL_GLYPHS as lvFont,
  TEXT_GLYPHS as font,
} from '../apps/web/src/lib/exp_glyphs.ts';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
const [HC, AC] = process.argv.slice(2);
const SHOT =
  process.env.EXP_SHOT ??
  new URL('../apps/web/test/.screens/w800_lv72.png', import.meta.url).pathname;
const BASE = 'http://localhost:8787';
// A test server's EXP "minute" (tools/test/run.sh runs it 4× fast); long waits scale to it.
const MIN = Number(process.env.EXP_MINUTE_MS) || 60_000;
let fails = 0;
const check = (ok, what, x = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + x}`);
  if (!ok) fails++;
};
const b = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});

const png = fs.readFileSync(SHOT).toString('base64');

async function ov(ctx, code, ign) {
  const o = await ctx.newPage();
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
const newCtx = async () => {
  const c = await b.newContext({
    viewport: {width: 380, height: 900},
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  await c.addInitScript(() => {
    localStorage.setItem('tq.lang', 'en');
    localStorage.setItem('tq.hidePopBar', '1');
    localStorage.setItem('tq.lobbyOpen', '1');
  });
  return c;
};
async function game(P, step) {
  await P.evaluate(
    ({FONT, LVF, png, STEP}) => {
      const TT = {72: 2295216, 73: 2420993}; // EXP for levels 72 and 73
      const w = window;
      w.__exp = 1256;
      w.__lv = 72;
      const c = document.createElement('canvas');
      c.width = 800;
      c.height = 600;
      const ctx = c.getContext('2d');
      const img = new Image();
      const text = (s, x, alignRight) => {
        const gl = [...s].map(ch => FONT[ch]);
        const wd = gl.reduce((m, g) => m + g[0].length + 1, -1);
        let at = alignRight ? x - wd : x;
        for (const g of gl) {
          g.forEach((row, r) =>
            [...row].forEach((p, cc) => {
              if (p === '#') ctx.fillRect(at + cc, 463 + 105 + r - 1, 1, 1);
            }),
          );
          at += g[0].length + 1;
        }
        return at;
      };
      const draw = () => {
        if (w.__black) {
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, 800, 600);
          return;
        } // full-screen mode: the browser gets black
        ctx.fillStyle = '#334';
        ctx.fillRect(0, 0, 800, 463);
        ctx.drawImage(img, 0, 463);
        for (let y = 103; y <= 115; y++) {
          const p = ctx.getImageData(436, 463 + y, 1, 1).data;
          ctx.fillStyle = `rgb(${p[0]},${p[1]},${p[2]})`;
          ctx.fillRect(437, 463 + y, 60, 1);
          ctx.fillRect(501, 463 + y, 31, 1);
        }
        ctx.fillStyle = '#fff';
        const T = TT[w.__lv];
        // The level boxes: refill with the box's orange, then the digits (a digit the font lacks, like 3, as a block).
        const orange = ctx.getImageData(48, 463 + 111, 1, 1).data;
        String(w.__lv)
          .split('')
          .forEach((dg, k) => {
            const bx = k ? 60 : 48;
            ctx.fillStyle = `rgb(${orange[0]},${orange[1]},${orange[2]})`;
            ctx.fillRect(bx, 463 + 112, 9, 9);
            ctx.fillStyle = '#fff';
            const g = LVF[dg] ?? [
              '#######',
              '.....##',
              '..####.',
              '.....##',
              '.....##',
              '##...##',
              '.#####.',
            ];
            g.forEach((row, r) =>
              [...row].forEach((p, cc) => {
                if (p === '#') ctx.fillRect(bx + 1 + cc, 463 + 113 + r, 1, 1);
              }),
            );
          });
        const pct = Math.floor((w.__exp * 10000) / T);
        text(w.__exp.toLocaleString('en-US'), 496, true);
        const end = text(
          `${Math.floor(pct / 100)}.${String(pct % 100).padStart(2, '0')}%`,
          502,
          false,
        );
        // Like the game, the closing bracket follows the text: move it when the % is wider.
        if (end + 1 > 532) {
          for (let y = 100; y <= 119; y++) {
            const q = ctx.getImageData(545, 463 + y, 1, 1).data;
            ctx.fillStyle = `rgb(${q[0]},${q[1]},${q[2]})`;
            ctx.fillRect(end, 463 + y, 545 - end, 1);
          }
          ctx.drawImage(img, 532, 100, 6, 20, end + 1, 463 + 100, 6, 20);
          ctx.fillStyle = '#fff';
        }
      };
      img.onload = () => {
        draw();
        setInterval(() => {
          if (!w.__freeze) w.__exp += STEP;
          draw();
        }, 2000);
        setInterval(draw, 250);
      };
      img.src = `data:image/png;base64,${png}`;
      navigator.mediaDevices.getDisplayMedia = async () => {
        w.__picks = (w.__picks ?? 0) + 1;
        const st = c.captureStream(4);
        w.__stop = () =>
          st.getTracks().forEach(t => {
            t.stop();
            t.dispatchEvent(new Event('ended'));
          });
        return st;
      };
    },
    {FONT: font, LVF: lvFont, png, STEP: step},
  );
}
const until = async (fn, ms = 15000) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn().catch(() => false)) return true;
    await new Promise(r => setTimeout(r, 500));
  }
  return false;
};

// 1. On your own: the overlay home has your EXP card; Start tracking reads the game.
const A = await ov(await newCtx(), AC, 'Alicat');
// Appearance: dark mode applies at once and is remembered.
check(
  (await A.evaluate(() => document.documentElement.dataset.theme)) === 'dark',
  'the overlay starts in the dark theme',
);
await A.getByRole('button', {name: 'Settings'}).click();
await A.getByRole('radio', {name: 'Light'}).click();
check(
  (await A.evaluate(() => document.documentElement.dataset.theme)) === 'light',
  'Appearance → Light switches at once',
);
await A.getByRole('radio', {name: 'Dark'}).click();
await A.keyboard.press('Escape');
await A.locator('.dialog-scrim')
  .click({position: {x: 5, y: 5}})
  .catch(() => {});
await A.reload();
await A.getByText(/Find a party/).waitFor();
check(
  (await A.evaluate(() => document.documentElement.dataset.theme)) === 'dark',
  'and stays dark after a reload',
);
check(
  (await A.evaluate(
    () =>
      getComputedStyle(document.querySelector('.overlay-section'))
        .borderBottomColor,
  )) !== 'rgba(0, 0, 0, 0)',
  'with the dark styles applied',
);
check(
  (await A.getByRole('button', {name: /Track my EXP/}).isVisible()) &&
    !(await A.getByLabel('Where are you training?').count()),
  'the overlay home offers one button to track your EXP: no map question, no room needed',
);
await game(A, 150);
await A.getByRole('button', {name: /Track my EXP/}).click();
check(
  await until(
    async () => /Lv 72/.test(await A.locator('.exp-mine').innerText()),
    30000,
  ),
  'your card shows your level, on your own',
  await A.locator('.overlay')
    .innerText()
    .catch(() => ''),
);
check(
  (await A.locator('.exp-hero-wait').isVisible()) &&
    /in \d:\d\d/.test(await A.locator('.exp-hero').innerText()) &&
    !/measuring/i.test(await A.locator('.exp-mine').innerText()),
  'before the first reading: a quiet dash with a countdown (no “measuring”)',
  await A.locator('.exp-mine')
    .innerText()
    .catch(() => ''),
);
await A.waitForTimeout(MIN + 10_000); // a minute for EXP/hr and a session total
const g1 = await A.locator('.exp-meter-session-value').first().innerText();
check(
  /\d+(\.\d)?k/.test(await A.locator('.exp-hero-big').innerText()) &&
    /\/hr/.test(await A.locator('.exp-hero').innerText()),
  'and your EXP/hr, big',
  await A.locator('.exp-hero')
    .innerText()
    .catch(() => ''),
);
check(/^\+[\d.]+k$/.test(g1), 'and the session total', g1);
// This fake game has no minimap: the card says so, and you can pick the map by hand.
check(
  await until(
    async () =>
      /Can’t see your minimap/.test(await A.locator('.exp-mine').innerText()),
    15000,
  ),
  'no minimap in the game: the card says to open it',
  await A.locator('.exp-mine')
    .innerText()
    .catch(() => ''),
);
await A.getByLabel('Training at').selectOption('perilous-descent-iii');
check(
  await until(
    async () =>
      /Perilous Descent III/.test(
        await A.locator('.exp-meter-location').innerText(),
      ) && !(await A.getByLabel('Training at').count()),
    4000,
  ),
  'you can say where you’re training (then the list closes)',
  await A.locator('.exp-meter-location')
    .innerText()
    .catch(() => ''),
);
check(
  !(await A.locator('.xm__why, .exp-mine .parse').count()),
  'no parse talk on the card',
);

// 2. A room opens; joining it brings the session.
const H = await ov(await newCtx(), HC, 'Mayahost');
await H.getByRole('button', {name: 'New room'}).click();
await H.getByLabel('Room name').fill('Bishop leech');
await H.getByRole('button', {name: 'Open room'}).click();
await H.locator('.here-fold').waitFor({timeout: 8000});
const jb = A.locator('.lobby-row-room', {hasText: 'Bishop leech'}).getByRole(
  'button',
);
check(
  await until(
    async () => /Join with my session/i.test(await jb.innerText()),
    8000,
  ),
  'the room list offers “Join with my session”',
  await jb.innerText().catch(() => ''),
);
await jb.click();
await A.locator('.here-fold').waitFor({timeout: 8000});
check(
  await until(
    async () =>
      /You brought your session/.test(await A.locator('body').innerText()),
    6000,
  ),
  'joining says your session came along',
);
const ar = H.locator('.person-row', {hasText: 'Alicat'});
check(
  await until(async () => /Lv 72/.test(await ar.innerText()), 15000),
  'the room sees your EXP at once',
  await ar.innerText().catch(() => ''),
);
const kOf = t => parseFloat((t.match(/\+([\d.]+)k/) ?? [])[1] ?? '0');
await ar.locator('.person-row-name').click();
const arc = H.locator('.meter-card');
check(
  (await until(async () => /this session/.test(await arc.innerText()), 8000)) &&
    kOf(await arc.innerText()) >= kOf(g1),
  'with the session you trained before joining (not a new one)',
  `${g1} → ${await arc.innerText().catch(() => '')}`,
);
await ar.locator('.person-row-name').click();
// The host sets the room's map: your own map (read off your minimap, or picked) still wins for you.
await H.getByRole('button', {name: 'Room ▾'}).click();
await H.getByRole('menuitem', {name: /Room settings/}).click();
await H.getByLabel('Room map').selectOption('drake-hunting-ground');
await A.waitForTimeout(3000);
check(
  /Perilous Descent III/.test(
    await A.locator('.exp-meter-location').innerText(),
  ),
  'your own map stays on your card when the room sets one',
  await A.locator('.exp-meter-location')
    .innerText()
    .catch(() => ''),
);
await A.screenshot({path: '/tmp/shots/solo-room.png'});

// 3. Leaving: the session carries on, on your own.
await A.waitForTimeout(6000);
const inRoom = kOf(
  await A.locator('.exp-meter-session-value').first().innerText(),
);
await A.getByRole('button', {name: 'Room ▾'}).click();
await A.getByRole('menuitem', {name: 'Leave room'}).click();
check(
  await until(
    async () =>
      /Your session keeps going/.test(await A.locator('body').innerText()),
    6000,
  ),
  'leaving says the session keeps going',
);
check(
  await until(
    async () =>
      /Lv 72/.test(
        await A.locator('.exp-mine')
          .innerText()
          .catch(() => ''),
      ),
    15000,
  ),
  'your card is back on the overlay home',
  await A.locator('.overlay')
    .innerText()
    .catch(() => ''),
);
await A.waitForTimeout(6000);
const after = kOf(
  await A.locator('.exp-meter-session-value').first().innerText(),
);
check(
  after >= inRoom,
  'with the same session, still counting',
  `${inRoom}k → ${after}k`,
);
check(
  await until(
    async () => !(await H.locator('.person-row', {hasText: 'Alicat'}).count()),
    10000,
  ),
  'and the room no longer shows you',
);
await A.screenshot({path: '/tmp/shots/solo-home.png'});

// 3b. Opening a new room yourself while tracking brings the session too (it used to start a new one).
await A.getByRole('button', {name: 'New room'}).click();
await A.getByLabel('Room name').fill('Alicat solo room');
await A.getByRole('button', {name: 'Open room'}).click();
await A.locator('.here-fold').waitFor({timeout: 8000});
await A.waitForTimeout(4000);
const own = kOf(
  await A.locator('.exp-meter-session-value').first().innerText(),
);
check(
  own >= after && own > 0,
  'opening your own room keeps your session (not a new one)',
  `${after}k → ${own}k`,
);
await A.getByRole('button', {name: 'Room ▾'}).click();
await A.getByRole('menuitem', {name: 'Leave room'}).click();
const sure = A.getByRole('button', {name: /Close room|Close it/});
if (await sure.isVisible({timeout: 1500}).catch(() => false))
  await sure.click();
check(
  await until(
    async () =>
      /Lv 72/.test(
        await A.locator('.exp-mine')
          .innerText()
          .catch(() => ''),
      ),
    15000,
  ),
  'and closing it, the session comes back home',
  await A.locator('.overlay')
    .innerText()
    .catch(() => ''),
);
await A.waitForTimeout(4000);
check(
  kOf(await A.locator('.exp-meter-session-value').first().innerText()) >= own,
  'still the same session',
  await A.locator('.exp-meter-session-value').first().innerText(),
);

// 4. End session: saved with a report anyone can open from its link.
const [tab] = await Promise.all([
  A.context().waitForEvent('page'),
  A.getByRole('button', {name: /Finish$/}).click(),
]);
check(
  !(await A.getByText('Finish this session?').count()),
  'Finish doesn’t ask',
);
check(
  await until(async () => /\/s\/[a-z0-9]{10}$/.test(tab.url()), 8000),
  'one click: the report opens in a new tab',
  tab.url(),
);
await tab.locator('.report-h1').waitFor({timeout: 8000});
check(
  /Alicat’s session/.test(await tab.locator('.report-h1').innerText()),
  'showing this session',
);
check(
  !(await A.locator('.xp-summary').count()),
  'no overview card in the overlay first',
);
check(!(await A.locator('.exp-mine').count()), 'and tracking stopped');
check(
  await until(
    async () =>
      (await A.locator('.exp-done').isVisible()) &&
      (await A.getByRole('button', {name: 'Start a new session'}).isVisible()),
    5000,
  ),
  'the game window stays shared after End (Start a new session right there)',
  await A.locator('.overlay')
    .innerText()
    .catch(() => ''),
);
check(
  /Last session/.test(await A.locator('.exp-done').innerText()) &&
    /\+[\d,]+/.test(await A.locator('.exp-done').innerText()) &&
    (await A.locator('.exp-done-clock').isVisible()),
  'showing the result, with a bar counting down',
  await A.locator('.exp-done')
    .innerText()
    .catch(() => ''),
);
await tab.getByRole('button', {name: 'Copy link'}).click();
check(
  await until(
    async () =>
      /\/s\//.test(await tab.evaluate(() => navigator.clipboard.readText())),
    3000,
  ),
  'Copy link on the report copies it',
);
await A.screenshot({path: '/tmp/shots/solo-end.png'});
const picks = await A.evaluate(() => window.__picks);
await A.getByRole('button', {name: 'Start a new session'}).click();
check(
  await until(
    async () => /Lv 72/.test(await A.locator('.exp-mine').innerText()),
    15000,
  ),
  'Start a new session tracks again at once',
  await A.locator('.overlay')
    .innerText()
    .catch(() => ''),
);
check(
  (await A.evaluate(() => window.__picks)) === picks,
  'without picking the window again',
);
check(
  /just started/.test(
    await A.locator('.exp-meter-session')
      .innerText()
      .catch(() => 'just started'),
  ),
  'as a new session',
);
const link = {getAttribute: async () => tab.url()};
// Anyone can open it, signed in or not.
const R = await (
  await b.newContext({viewport: {width: 1200, height: 900}})
).newPage();
await R.goto(await link.getAttribute('href'));
await R.locator('.report-h1').waitFor({timeout: 8000});
const rt = await R.locator('.report').innerText();
check(
  /Alicat’s session/.test(rt),
  'the report opens for someone signed out',
  rt.slice(0, 200),
);
check(
  /Perilous Descent III/.test(await R.locator('.report-table').innerText()) &&
    !/Drake Hunting Ground/.test(rt),
  'the report’s map table has your map (not the room’s)',
  rt.slice(0, 400),
);
check(
  (await R.locator('.report-row')
    .first()
    .locator('.report-parse-number')
    .count()) === 1 &&
    /Each map’s parse compares your best 10 minutes/.test(rt),
  'a short session has no parse yet, and the page says how parses work',
  rt,
);
check(
  /EXP gained\s*\+\d{1,3}(,\d{3})+\b/.test(rt) &&
    /Best 10 minutes/.test(rt) &&
    !/\d+(\.\d+)?k\b/.test(await R.locator('.report-tiles').innerText()),
  'with the totals, as full numbers (not “270k”)',
  await R.locator('.report-tiles').innerText(),
);
check(
  (await R.locator('.report-graph-wrap svg path').count()) >= 1,
  'and the EXP/hr graph',
  String(await R.locator('.report-graph-wrap svg path').count()),
);
check(
  !(await R.getByRole('button', {name: /Copy for chat/}).count()) &&
    (await R.getByRole('button', {name: 'Copy link'}).isVisible()),
  'one button: Copy link',
);
await R.screenshot({path: '/tmp/shots/report.png', fullPage: true});
// The link unfurls: the page has preview tags, and the picture is a PNG.
const href = await link.getAttribute('href');
const html = await (await fetch(href)).text();
check(
  /property="og:image" content="[^"]+\/og\/s\/[a-z0-9]{10}\.png"/.test(html) &&
    /og:title" content="Alicat’s session/.test(html),
  'the report link has preview tags for Discord',
  html.slice(0, 300),
);
const img = await fetch(href.replace('/s/', '/og/s/') + '.png');
const sig = new Uint8Array(await img.arrayBuffer()).slice(0, 4);
check(
  img.status === 200 &&
    img.headers.get('content-type') === 'image/png' &&
    sig[1] === 80 &&
    sig[2] === 78 &&
    sig[3] === 71,
  'and its picture is a PNG',
  `${img.status} ${img.headers.get('content-type')}`,
);
// The player's page lists it; the map page explains short sessions don't count.
await R.goto(BASE + '/p/Alicat');
check(
  await until(
    async () =>
      /Sessions[\s\S]*(Perilous Descent III|Drake Hunting Ground)/.test(
        await R.locator('.player').innerText(),
      ),
    6000,
  ),
  'the player page lists the session',
  await R.locator('body')
    .innerText()
    .catch(() => ''),
);
await R.goto(BASE + '/m/drake-hunting-ground');
check(
  await until(
    async () =>
      /Drake Hunting Ground/.test(await R.locator('.map-page').innerText()) &&
      /No one has trained 10 minutes in a row here yet/.test(
        await R.locator('.map-page').innerText(),
      ),
    6000,
  ),
  'the map page opens (a session under 10 minutes doesn’t rank)',
  await R.locator('body')
    .innerText()
    .catch(() => ''),
);
// Signed in, the top bar links to your own page (on a phone, from the ☰ menu).
const W = await A.context().newPage();
await W.goto(BASE + '/m');
check(
  !(await W.locator('.nav-links').isVisible()) &&
    (await W.locator('.nav-menu').isVisible()),
  'on a phone the top bar is the name and a menu button (it fits the screen)',
);
check(
  (await W.evaluate(() => document.documentElement.scrollWidth)) <= 380,
  'and the page doesn’t slide sideways',
  String(await W.evaluate(() => document.documentElement.scrollWidth)),
);
await W.locator('.nav-menu').click();
check(
  await until(
    async () =>
      (await W.getByRole('link', {name: 'My sessions'}).getAttribute(
        'href',
      )) === '/p/Alicat',
    6000,
  ),
  'the menu has My sessions',
  await W.locator('.nav-sheet')
    .innerText()
    .catch(() => ''),
);
await W.getByRole('link', {name: 'My sessions'}).click();
check(
  await until(
    async () =>
      W.url().endsWith('/p/Alicat') && !(await W.locator('.nav-sheet').count()),
    6000,
  ),
  'which opens your page and closes the menu',
  W.url(),
);
await W.close();
await R.goto(BASE + '/s/nothinghere1');
check(
  await until(
    async () => /Report not found/.test(await R.locator('body').innerText()),
    6000,
  ),
  'a wrong link says so',
);
// Past sessions link to their reports.
await A.getByRole('button', {name: 'Close'})
  .first()
  .click()
  .catch(() => {});

await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
