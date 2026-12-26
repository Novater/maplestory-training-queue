// The overlay window fits what it shows: in its own small window (the popup the overlay opens when
// keep-on-top is off), tracking EXP grows it, Finish shrinks it again a moment later (the result
// comes from the server after the click), and a height the player sets is kept until Fit to content.
// Run: node e2e/window-fit.mjs <code>
import {createRequire} from 'node:module';
import fs from 'node:fs';
// The game font, from the overlay's own font file.
import {
  LEVEL_GLYPHS as lvFont,
  TEXT_GLYPHS as font,
} from '../apps/web/src/lib/expGlyphs.ts';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
const [HC] = process.argv.slice(2);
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
      w.__canvas = c;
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
      // The minimap, like the game's at 1×: w.__mm = [street, map] (null: closed).
      const minimap = () => {
        const mm = w.__mm;
        if (!mm) return;
        const X = w.__mmX ?? 6,
          Y = 6,
          Wd = 230;
        ctx.fillStyle = '#223344';
        ctx.fillRect(X - 2, Y - 2, Wd + 4, 108); // window frame
        ctx.fillStyle = '#fff';
        ctx.fillRect(X, Y, Wd, 16); // title bar
        ctx.fillStyle = '#222';
        ctx.font = '9px monospace';
        ctx.fillText('mini map', X + 4, Y + 11);
        ctx.fillStyle = 'rgb(85,204,255)';
        ctx.fillRect(X + Wd - 64, Y + 4, 9, 9); // −
        ctx.fillStyle = 'rgb(68,170,221)';
        ctx.fillRect(X + Wd - 53, Y + 4, 9, 9); // +
        ctx.fillStyle = 'rgb(221,153,17)';
        ctx.fillRect(X + Wd - 40, Y + 4, 36, 9); // WORLD
        ctx.fillStyle = 'rgb(255,238,221)';
        ctx.fillRect(X + Wd - 34, Y + 6, 24, 1);
        ctx.fillStyle = 'rgb(153,187,204)';
        ctx.fillRect(X, Y + 17, Wd, 44); // name panel
        ctx.fillStyle = '#2a6';
        ctx.beginPath();
        ctx.arc(X + 20, Y + 39, 16, 0, 7);
        ctx.fill(); // the map's round icon
        ctx.font = 'bold 13px Arial';
        ctx.letterSpacing = '1px';
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgb(82,117,156)';
        ctx.fillStyle = '#fff';
        for (const [t, ty] of [
          [mm[0], Y + 34],
          [mm[1], Y + 53],
        ]) {
          ctx.strokeText(t, X + 46, ty);
          ctx.fillText(t, X + 46, ty);
        }
        ctx.fillStyle = '#0b1622';
        ctx.fillRect(X, Y + 62, Wd, 40); // the map picture
      };
      // The party panel (Display HP on): w.__party = ['*Leader', 'Name', ...] (null: off). Each row: the
      // leader's star or a member's little sun, the name, and an HP bar (white and black outline, red fill
      // with a pink line near the top, empty grey after).
      const party = () => {
        const pt = w.__party;
        if (!pt) return;
        const X0 = 650,
          BW = 110,
          BH = 11,
          PX = 476,
          PY = 130,
          ROW = 20;
        ctx.fillStyle = 'rgb(150,160,175)';
        ctx.fillRect(PX, PY - 6, 300, pt.length * ROW + 8);
        pt.forEach((raw, i) => {
          const lead = raw.startsWith('*'),
            nm = raw.replace('*', ''),
            y = PY + i * ROW;
          ctx.fillStyle = lead ? 'rgb(255,136,0)' : 'rgb(255,221,68)';
          ctx.beginPath();
          ctx.arc(493, y + 5, lead ? 6 : 3.5, 0, 7);
          ctx.fill();
          ctx.font = 'bold 11px Arial';
          ctx.letterSpacing = '0px';
          ctx.fillStyle = '#000';
          ctx.fillText(nm, 514, y + 9);
          ctx.fillStyle = '#fff';
          ctx.fillRect(X0 - 2, y, BW + 4, BH + 1); // white outline
          ctx.fillStyle = '#000';
          ctx.fillRect(X0 - 1, y + 1, BW + 2, BH - 1); // black inside it
          const fill = Math.round(BW * (0.55 + 0.1 * (i % 3)));
          ctx.fillStyle = 'rgb(90,90,90)';
          ctx.fillRect(X0, y + 1, BW, BH - 1); // empty
          for (let r = 1; r < BH; r++) {
            ctx.fillStyle =
              r === 2 ? 'rgb(255,136,136)' : `rgb(${235 - r * 7},25,25)`;
            ctx.fillRect(X0, y + r, fill, 1);
          }
        });
      };
      const draw = () => {
        if (w.__black || w.__fade) {
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, 800, 600);
          return;
        } // full-screen mode (or the fade between maps): black
        ctx.fillStyle = '#334';
        ctx.fillRect(0, 0, 800, 463);
        minimap();
        party();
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
    await new Promise(r => setTimeout(r, 300));
  }
  return false;
};
const ctx = await b.newContext({
  viewport: null,
  permissions: ['clipboard-read', 'clipboard-write'],
});
await ctx.addInitScript(() => {
  localStorage.setItem('tq.lang', 'en');
  localStorage.setItem('tq.hidePopBar', '1');
  localStorage.setItem('tq.lobbyOpen', '1');
});
const P = await ov(ctx, HC, 'Kirra');
const [W] = await Promise.all([
  ctx.waitForEvent('page'),
  P.evaluate(() => {
    window.open('/overlay.html?win=1', 'tqov', 'popup,width=380,height=700');
  }),
]);
await W.waitForLoadState();
await W.locator('.ov').waitFor({timeout: 10000});
const size = () =>
  W.evaluate(() => ({
    win: window.innerHeight,
    ov: Math.ceil(document.querySelector('.ov').getBoundingClientRect().height),
  }));
const fits = async () => {
  const s = await size();
  return s.win >= s.ov && s.win - s.ov <= 26;
};
check(
  await until(fits, 6000),
  'the window opens at the overlay’s height',
  JSON.stringify(await size()),
);
await game(W, 140);
await W.evaluate(() => {
  window.__mm = ['Deep Passage', 'Perilous Descent III'];
});
await W.getByRole('button', {name: /Track my EXP/}).click();
await until(
  async () => /Lv 72/.test(await W.locator('.xp-mine').innerText()),
  30000,
);
check(
  await until(fits, 6000),
  'tracking EXP: the window grows to the card',
  JSON.stringify(await size()),
);
await W.waitForTimeout(MIN + 3000);
const before = await size();
const [tab] = await Promise.all([
  ctx.waitForEvent('page'),
  W.getByRole('button', {name: /Finish$/}).click(),
]);
await W.locator('.xp-done').waitFor({timeout: 15000});
check(
  await until(fits, 8000),
  'Finish: a moment later the window shrinks to the saved session (no empty room at the bottom)',
  `${JSON.stringify(before)} → ${JSON.stringify(await size())}`,
);
check(
  !(await W.getByText(/won’t grow past/).count()),
  'and our own resizes never count as the player’s',
);
await tab.close();
// The player drags the window shorter: that's the tallest it gets from now on.
await W.getByRole('button', {name: 'Start a new session'}).click();
check(
  await until(fits, 6000),
  'a new session: the window fits the card again',
  JSON.stringify(await size()),
);
await W.waitForTimeout(5000); // after the click's last re-check
await W.evaluate(() =>
  window.resizeTo(window.outerWidth, window.outerHeight - 90),
);
check(
  await until(
    async () => (await W.getByText(/won’t grow past this height/).count()) > 0,
    4000,
  ),
  'a height the player sets becomes the limit, and says so',
);
const cap = (await size()).win;
const scrolls = () =>
  W.evaluate(() => {
    const b = document.querySelector('.ov__body');
    return b.scrollHeight > b.clientHeight + 4;
  });
check(
  await scrolls(),
  'what doesn’t fit scrolls inside it (nothing is cut off)',
);
await W.getByRole('button', {name: /Details ▾/}).click();
await W.waitForTimeout(2000);
check(
  (await size()).win <= cap + 2,
  'more to show: the window doesn’t grow past the limit',
  `${cap} → ${(await size()).win}`,
);
await W.getByRole('button', {name: /Hide ▴/}).click();
await W.getByRole('button', {name: 'Collapse overlay'}).click();
check(
  await until(async () => {
    const x = await size();
    return x.win < cap - 100 && x.win - x.ov <= 26;
  }, 5000),
  'less to show: it still shrinks (no empty space)',
  JSON.stringify(await size()),
);
await W.getByRole('button', {name: 'Expand overlay'}).click();
check(
  await until(async () => Math.abs((await size()).win - cap) <= 4, 5000),
  'and grows back only up to the limit',
  `${cap} → ${(await size()).win}`,
);
await W.getByRole('button', {name: 'Settings'}).click();
await W.getByRole('radio', {name: 'Fit to content'}).click();
await W.locator('.dlg')
  .getByRole('button', {name: /Close|Done|×/})
  .first()
  .click();
check(
  await until(fits, 6000),
  'Fit to content in Settings: it grows to fit everything again',
  JSON.stringify(await size()),
);
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
