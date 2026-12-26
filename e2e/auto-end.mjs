// A session nobody finishes: the game closes, and after a quiet spell (shortened to 20 s for this
// test: EXP_IDLE_MS) the session is saved by itself, and the overlay shows "Last session"
// with its report, also after a reload. Uses the fake game from solo.mjs.
// Needs a screenshot of the status bar at the game's normal size (EXP_SHOT); it shows
// players' names, so it isn't kept in the repo.
// Run: node e2e/auto-end.mjs <code> <code> (server started with --var EXP_IDLE_MS:20000)
import {createRequire} from 'node:module';
import fs from 'node:fs';
// The game font, from the overlay's own font file.
import {
  LEVEL_GLYPHS as lvFont,
  TEXT_GLYPHS as font,
} from '../apps/web/src/lib/exp_glyphs.ts';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
const [HC, AC] = process.argv.slice(2); // and a third code for the room member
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

const A = await ov(await newCtx(), AC, 'Alicat');
await game(A, 150);
await A.getByRole('button', {name: /Track my EXP/}).click();
check(
  await until(
    async () => /Lv 72/.test(await A.locator('.exp-mine').innerText()),
    30000,
  ),
  'tracking',
);
await A.waitForTimeout(MIN + 10_000); // over a minute, so the session is kept
await A.evaluate(() => window.__stop());
check(
  await until(async () => await A.locator('.exp-done').isVisible(), 45000),
  'the game closes, nobody presses Finish: the session saves itself and says so',
  await A.locator('.overlay')
    .innerText()
    .catch(() => ''),
);
check(
  /Last session/.test(await A.locator('.exp-done').innerText()) &&
    /\+[\d,]+/.test(await A.locator('.exp-done').innerText()),
  'with what it was',
  await A.locator('.exp-done').innerText(),
);
const href = await A.locator('.exp-done')
  .getByRole('link', {name: /Open report/})
  .getAttribute('href');
check(/\/s\/[a-z0-9]{10}$/.test(href), 'and a link to its report', href);
await A.screenshot({path: '/tmp/shots/auto-end.png'});
// It's still there after closing and reopening the overlay.
await A.reload();
await A.getByText(/Find a party/).waitFor();
check(
  await until(async () => await A.locator('.exp-done').isVisible(), 8000),
  'still shown after reopening the overlay',
);
// In full for 2 minutes: Hide shrinks it to one line, whose × closes it for good.
const hideBtn = A.locator('.exp-done').getByRole('button', {name: 'Hide'});
if (await hideBtn.isVisible().catch(() => false)) await hideBtn.click();
await A.locator('.exp-done').getByRole('button', {name: 'Dismiss'}).click();
check(!(await A.locator('.exp-done').count()), 'dismissed, it goes');
await A.reload();
await A.getByText(/Find a party/).waitFor();
await A.waitForTimeout(2000);
check(!(await A.locator('.exp-done').count()), 'and stays gone');
// The same in a room: the room's server saves the session of someone who went quiet.
const H = await ov(await newCtx(), HC, 'Mayahost');
await H.getByRole('button', {name: 'New room'}).click();
await H.getByLabel('Room name').fill('Quiet room');
await H.getByRole('button', {name: 'Open room'}).click();
await H.locator('.here-fold').waitFor({timeout: 8000});
const B = await ov(await newCtx(), process.argv[4], 'Kirra');
await B.locator('.lobby-row-room', {hasText: 'Quiet room'})
  .getByRole('button')
  .click();
await B.locator('.here-fold').waitFor({timeout: 8000});
await game(B, 150);
await B.getByRole('button', {name: /Share my EXP|Track my EXP/}).click();
check(
  await until(
    async () => /Lv 72/.test(await B.locator('.exp-mine').innerText()),
    30000,
  ),
  'tracking in a room',
);
await B.waitForTimeout(MIN + 10_000);
await B.evaluate(() => window.__stop());
check(
  await until(async () => await B.locator('.exp-done').isVisible(), 60000),
  'in a room too, a quiet session saves itself and says so',
  await B.locator('.overlay')
    .innerText()
    .catch(() => ''),
);
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
