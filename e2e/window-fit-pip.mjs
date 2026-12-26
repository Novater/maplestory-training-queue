// The always-on-top overlay window (Document Picture-in-Picture) fits what it shows. It can only be
// resized just after a click, so Finish fits it to the saved session before opening the report tab.
// Needs a screen: tools/test/run.sh runs it under xvfb-run.
// Run: xvfb-run -a node e2e/window-fit-pip.mjs <code>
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
  headless: false,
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
const ctx = await b.newContext({viewport: null});
// Parts that load on demand take a moment on the real site (the window must wait for them).
await ctx.route(/sessionDetails[^/]*\.js$/, async r => {
  await new Promise(ok => setTimeout(ok, 700));
  await r.continue();
});
await ctx.addInitScript(() => {
  localStorage.setItem('tq.lang', 'en');
  localStorage.setItem('tq.hidePopBar', '1');
  localStorage.setItem('tq.lobbyOpen', '1');
});
const P = await ov(ctx, HC, 'Kirra');
await P.goto(BASE + '/');
await P.waitForTimeout(1500);
await P.getByRole('button', {name: 'Open the overlay'}).click();
await P.waitForTimeout(2500);
const pw = ctx.pages().find(x => x !== P);
await pw.waitForTimeout(1500);
const F = pw.frames().find(f => /pip=1/.test(f.url()));
check(!!F, 'the overlay opens in its always-on-top window');
await F.locator('.ov').waitFor({timeout: 10000});
const size = async () => ({
  win: await pw.evaluate(() => window.innerHeight),
  ov: await F.evaluate(() => {
    const e = document.querySelector('.ov');
    const m = e.style.minHeight;
    e.style.minHeight = '0px';
    const h = Math.ceil(e.getBoundingClientRect().height);
    e.style.minHeight = m;
    return h;
  }),
});
const fits = async () => {
  const x = await size();
  return x.win >= x.ov && x.win - x.ov <= 26;
};
check(
  await until(fits, 5000),
  'at the overlay’s height',
  JSON.stringify(await size()),
);
await game(F, 140);
await F.evaluate(() => {
  window.__mm = ['Deep Passage', 'Perilous Descent III'];
});
await F.locator('button', {hasText: 'Track my EXP'}).click();
await until(
  async () => /Lv 72/.test(await F.locator('.xp-mine').innerText()),
  30000,
);
// No clicks for a while: the card settles (first minute over) and the window can't follow yet.
await pw.waitForTimeout(MIN + 4000);
console.log('before the first click:', JSON.stringify(await size()));
// Everything a click opens or closes: the window follows each time. Clicks are held like a real
// mouse's (the window may resize only once per click, so it must wait for the change to settle).
// A real mouse lets the always-on-top window resize once per click, at mousedown (the browser
// doesn't count the mouseup). So each step presses the mouse on the target, then lets it act on a
// mouseup the browser doesn't count, then waits for the permission to run out before the next.
let down = false;
const press = async loc => {
  if (down) {
    await pw.mouse.move(150, 4);
    await pw.mouse.up();
    down = false;
  }
  await loc.scrollIntoViewIfNeeded();
  const bb = await loc.boundingBox();
  const fb = await pw.evaluate(() => {
    const f = document.querySelector('iframe');
    const r = f.getBoundingClientRect();
    return {x: r.left, y: r.top};
  });
  await pw.mouse.move(fb.x + bb.x + bb.width / 2, fb.y + bb.y + bb.height / 2);
  await pw.mouse.down();
  down = true;
  await pw.waitForTimeout(110); // a normal click's length
  await loc.evaluate(el => {
    el.dispatchEvent(new PointerEvent('pointerup', {bubbles: true}));
    el.click();
  });
};
const step = async (what, act, wait = 1800) => {
  await act();
  await pw.waitForTimeout(wait);
  check(
    await until(fits, 2500),
    `${what}: the window fits`,
    JSON.stringify(await size()),
  );
  await pw.waitForTimeout(5200);
  if (down) {
    await pw.mouse.move(150, 4);
    await pw.mouse.up();
    down = false;
  }
  await pw.waitForTimeout(5200);
};
await step(
  'Details opened',
  () => press(F.getByRole('button', {name: /Details ▾/})),
  2500,
);
await step('Details hidden', () =>
  press(F.getByRole('button', {name: /Hide ▴/})),
);
await step('Find a party folded', () => press(F.locator('.sec-fold')));
await step('Find a party opened', () => press(F.locator('.sec-fold')));
await step('Settings opened', () =>
  press(F.getByRole('button', {name: /Settings/}).first()),
);
await step('Settings closed', () =>
  press(
    F.locator('.dlg')
      .getByRole('button', {name: /Close|Done|×/})
      .first(),
  ),
);
await step('collapsed to the bar', () =>
  press(F.getByRole('button', {name: 'Collapse overlay'})),
);
await step('opened again', () =>
  press(F.getByRole('button', {name: 'Expand overlay'})),
);
await step(
  'room opened',
  async () => {
    await press(F.getByRole('button', {name: 'New room'}));
    await F.getByLabel('Room name').fill('Fit room');
    await press(F.getByRole('button', {name: 'Open room'}));
  },
  2500,
);
await step('Names only', () =>
  press(F.getByRole('radio', {name: 'Names only'})),
);
await step('Details again', () =>
  press(F.getByRole('radio', {name: 'Details'})),
);
await step('Room settings opened', async () => {
  await press(F.getByRole('button', {name: 'Room ▾'}));
  await press(F.getByRole('menuitem', {name: /Room settings/}));
});
await step('Room settings closed', () =>
  press(F.getByRole('button', {name: 'Done'})),
);
await step('your card opened', () => press(F.locator('.lr__nm').first()));
await step('your card closed', () => press(F.locator('.lr__nm').first()));
await step(
  'room left',
  async () => {
    await press(F.getByRole('button', {name: 'Room ▾'}));
    await press(F.getByRole('menuitem', {name: 'Leave room'}));
  },
  2500,
);
await pw.waitForTimeout(MIN + 2000);
const pages = ctx.pages().length;
await F.locator('button', {hasText: 'Finish'}).first().click();
await until(async () => ctx.pages().length > pages, 8000);
await pw.waitForTimeout(3000);
check(
  await fits(),
  'Finish: the window shrinks to the saved session, no empty room',
  JSON.stringify(await size()),
);
check(
  ctx.pages().some(x => /\/s\/[a-z0-9]{10}$/.test(x.url())),
  'and the report opens in a new tab',
  ctx
    .pages()
    .map(x => x.url())
    .join(' '),
);
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
