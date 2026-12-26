// Map detection: the fake game has a minimap (drawn like the game's: title bar with − + WORLD, and
// a name panel), and the overlay reads the map off it with the text reader served from /ocr/.
// The player moves between maps and to town, closes the minimap, picks by hand, and finishes; the
// report has a row for each map.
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
      const draw = () => {
        if (w.__black || w.__fade) {
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, 800, 600);
          return;
        } // full-screen mode (or the fade between maps): black
        ctx.fillStyle = '#334';
        ctx.fillRect(0, 0, 800, 463);
        minimap();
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

const ctxA = await newCtx();
const reqs = [];
ctxA.on('request', r => reqs.push(r.url()));

const A = await ov(ctxA, AC, 'Kirra');
await A.evaluate(() => {
  window.__mm = ['Deep Passage', 'Perilous Descent III'];
});
await game(A, 150);
await A.evaluate(() => {
  window.__mm = ['Deep Passage', 'Perilous Descent III'];
});
await A.getByRole('button', {name: /Track my EXP/}).click();
check(
  await until(
    async () => /Lv 72/.test(await A.locator('.exp-mine').innerText()),
    30000,
  ),
  'tracking starts with one click',
  await A.locator('.overlay')
    .innerText()
    .catch(() => ''),
);
const at = () =>
  A.locator('.exp-meter-location')
    .innerText()
    .catch(() => '');
check(
  await until(
    async () =>
      /Perilous Descent III/.test(await at()) && /auto/.test(await at()),
    45000,
  ),
  'the map is read off the minimap (no picking)',
  await at(),
);
// The same player on a phone: a live, view-only copy of the card (a phone can't read the game).
{
  const pc = await b.newContext({
    viewport: {width: 390, height: 844},
    isMobile: true,
    hasTouch: true,
  });
  await pc.addInitScript(() => {
    localStorage.setItem('tq.lang', 'en');
    localStorage.setItem('tq.hidePopBar', '1');
    localStorage.setItem('tq.lobbyOpen', '1');
  });
  // The overlay tells you: a tip under your card, then a QR code that signs your phone in.
  check(
    await until(async () => await A.locator('.phone-tip').isVisible(), 10000),
    'the overlay tells you about the phone view (a tip under your card)',
    await A.locator('.exp-mine')
      .innerText()
      .catch(() => ''),
  );
  await A.locator('.phone-tip').getByRole('button', {name: 'Show me'}).click();
  check(
    (await until(
      async () => await A.locator('.phone-card-show').isVisible(),
      8000,
    )) && !(await A.locator('.phone-card-qr-code img').count()),
    'the code stays hidden until you ask for it (the panel loads when opened)',
    await A.locator('.exp-mine')
      .innerText()
      .catch(() => ''),
  );
  const [linkRes] = await Promise.all([
    A.waitForResponse(r => r.url().endsWith('/api/phone-link')),
    A.locator('.phone-card-show').click(),
  ]);
  const link = (await linkRes.json()).url;
  check(
    (await A.locator('.phone-card-qr-code img').isVisible()) &&
      /Works once, for [12]:\d\d/.test(
        await A.locator('.phone-card').innerText(),
      ),
    'Show code: a QR code that works once, for 2 minutes',
    await A.locator('.phone-card')
      .innerText()
      .catch(() => ''),
  );
  const P = await pc.newPage();
  await P.goto(link);
  check(
    /\/overlay/.test(P.url()),
    'scanning it opens the overlay view on the phone',
    P.url(),
  );
  const mir = P.locator('.exp-mine-mirror');
  check(
    await until(
      async () =>
        /Lv 72/.test(await mir.innerText()) &&
        /Tracking on your computer/.test(await mir.innerText()),
      20000,
    ),
    'on a phone signed in as you, your EXP card shows live from your computer',
    await P.locator('.overlay')
      .innerText()
      .catch(() => ''),
  );
  check(
    /Perilous Descent III/.test(await mir.innerText()) &&
      !(await mir.locator('button').count()) &&
      !(await P.getByRole('button', {name: /Track my EXP/}).count()),
    'view only: your map, no buttons, no Track my EXP',
    await mir.innerText().catch(() => ''),
  );
  await P.screenshot({path: '/tmp/shots/phone-mirror.png'});
  await pc.close();
  // The code works once.
  const pc2 = await b.newContext({
    viewport: {width: 390, height: 844},
    isMobile: true,
  });
  const P2 = await pc2.newPage();
  await P2.goto(link);
  check(/link=expired/.test(P2.url()), 'and only once', P2.url());
  await pc2.close();
  await A.locator('.phone-card').getByRole('button', {name: 'Close'}).click();
  await A.locator('.phone-tip')
    .getByRole('button', {name: /Don’t show/})
    .click();
  check(
    !(await A.locator('.phone-tip').count()),
    'closing the tip hides it for good (it’s in Settings)',
  );
}
check(
  reqs.some(u => /\/ocr\/eng\.traineddata/.test(u)) &&
    !reqs.some(u => /jsdelivr|unpkg|tessdata/.test(u)),
  'the text reader and its data come from our own site',
  reqs.filter(u => /ocr|tess/.test(u)).join(' '),
);

// A map change, as in the game: the screen fades to black, then the new map. It shows within seconds.
await A.evaluate(() => {
  window.__fade = true;
});
await A.waitForTimeout(900);
await A.evaluate(() => {
  window.__mm = ['Shallow Passage', 'The End of Fleeting Light'];
  window.__fade = false;
});
const t0 = Date.now();
check(
  await until(async () => /The End of Fleeting Light/.test(await at()), 15000),
  'after the fade to black, the new map is picked up',
  await at(),
);
const took = (Date.now() - t0) / 1000;
check(took <= 4, `within a few seconds (${took.toFixed(1)} s)`, String(took));

// Moving the minimap somewhere else: found again at once, and no "can't see it" in between.
let lost = false;
await A.evaluate(() => {
  window.__mmX = 420;
});
for (let i = 0; i < 6; i++) {
  if (/Can’t see your minimap/.test(await A.locator('.exp-mine').innerText()))
    lost = true;
  await A.waitForTimeout(500);
}
check(
  !lost && /The End of Fleeting Light/.test(await at()),
  'moving the minimap doesn’t lose it',
  await at(),
);
await A.evaluate(() => {
  window.__mmX = 6;
});
await A.waitForTimeout(MIN + 10_000); // the report keeps maps per whole minute: stay a while

// Town: not a training map.
await A.evaluate(() => {
  window.__mm = ['Victoria Road', 'Henesys Market'];
});
check(
  await until(async () => /In town · Henesys Market/.test(await at()), 10000),
  'in town, the card says so (no fade here: read every second)',
  await at(),
);
await A.waitForTimeout(MIN + 8000);

// Minimap closed: we say how to fix it.
await A.evaluate(() => {
  window.__mm = ['Deep Passage', 'Perilous Descent III'];
});
check(
  await until(async () => /Perilous Descent III/.test(await at()), 10000),
  'back on a map',
  await at(),
);
await A.evaluate(() => {
  window.__mm = null;
});
check(
  await until(
    async () =>
      /Can’t see your minimap/.test(await A.locator('.exp-mine').innerText()),
    15000,
  ),
  'minimap closed: the card says to open it',
  await A.locator('.exp-mine')
    .innerText()
    .catch(() => ''),
);
check(
  /Perilous Descent III/.test(await at()),
  'and keeps the last map',
  await at(),
);
// "Map wrong?" sends a report with a picture of the game window.
check(
  !(await A.getByRole('button', {name: 'Map wrong?'}).count()),
  '“Map wrong?” isn’t on the card any more',
);
await A.getByRole('button', {name: /Details ▾/}).click();
await A.getByRole('button', {name: 'Map wrong?'}).click({timeout: 8000});
await A.getByPlaceholder(/What’s wrong/).fill(
  'minimap is open but it says it can’t see it',
);
const [rep] = await Promise.all([
  A.waitForResponse(r => r.url().endsWith('/api/bugs')),
  A.getByRole('button', {name: 'Send report'}).click(),
]);
const sent = JSON.parse(rep.request().postData() ?? '{}');
check(
  rep.status() === 200 &&
    sent.kind === 'map' &&
    /^data:image\/png/.test(sent.image ?? '') &&
    sent.info?.finder?.frame === '800x600',
  '“Map wrong?” sends a report with the whole window and what the finder saw',
  `${rep.status()} ${sent.kind} ${JSON.stringify(sent.info?.finder ?? null).slice(0, 200)}`,
);
check(
  await until(
    async () => /Report sent/.test(await A.locator('body').innerText()),
    5000,
  ),
  'and says it was sent',
);
await A.getByRole('button', {name: /Hide ▴/}).click();
await A.evaluate(() => {
  window.__mm = ['Deep Passage', 'Perilous Descent III'];
});

// Picking by hand is a one-time fix: the list closes, auto stays on, and the pick holds on this map.
await until(
  async () =>
    /Perilous Descent III/.test(await at()) && /auto/.test(await at()),
  10000,
);
await A.locator('.exp-meter-change').click();
const fix = A.waitForRequest(r => r.url().endsWith('/api/map-fix'), {
  timeout: 10000,
}).catch(() => null);
await A.getByLabel('Training at').selectOption('perilous-descent-ii');
check(
  await until(async () => !(await A.getByLabel('Training at').count()), 3000),
  'after picking, the list closes',
  await at(),
);
await A.waitForTimeout(3000);
check(
  /Perilous Descent II\b/.test(await at()) &&
    !/Perilous Descent III/.test(await at()) &&
    /auto/.test(await at()),
  'the pick shows as plain text with auto still on, even though the minimap says otherwise',
  await at(),
);
const sentFix = JSON.parse((await fix)?.postData() ?? '{}');
check(
  sentFix.map === 'perilous-descent-ii' &&
    sentFix.guess === 'perilous-descent-iii' &&
    /Perilous Descent/.test(sentFix.read ?? ''),
  'the correction goes to the server with what the minimap read',
  JSON.stringify(sentFix),
);
// Moving to another map (the fade to black), the minimap takes over again.
await A.evaluate(() => {
  window.__fade = true;
});
await A.waitForTimeout(900);
await A.evaluate(() => {
  window.__mm = ['Shallow Passage', 'The End of Fleeting Light'];
  window.__fade = false;
});
check(
  await until(
    async () =>
      /The End of Fleeting Light/.test(await at()) && /auto/.test(await at()),
    10000,
  ),
  'after changing maps, it reads the minimap again',
  await at(),
);
await A.evaluate(() => {
  window.__mm = ['Deep Passage', 'Perilous Descent III'];
});
await until(async () => /Perilous Descent III/.test(await at()), 10000);
// A second player makes the same fix: now it's a rule every overlay downloads.
const B = await ov(await newCtx(), HC, 'Saltmarsh');
const learned = await B.evaluate(async read => {
  const r = await fetch('/api/map-fix', {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({
      read,
      guess: 'perilous-descent-iii',
      map: 'perilous-descent-ii',
    }),
  });
  const rules = await (
    await fetch('/api/map-rules', {cache: 'no-store'})
  ).json();
  return {rule: (await r.json()).rule, rules: rules.rules};
}, sentFix.read);
check(
  learned.rule === true &&
    Object.values(learned.rules).includes('perilous-descent-ii'),
  'two players making the same fix make it a rule for every overlay',
  JSON.stringify(learned),
);
await B.goto(BASE + '/admin');
check(
  await B.getByRole('heading', {name: 'Map corrections'})
    .waitFor({timeout: 8000})
    .then(
      () => true,
      () => false,
    ),
  'the admin page lists map corrections',
  (await B.locator('body').innerText()).slice(0, 300),
);
await B.close();
await A.screenshot({path: '/tmp/shots/map-detect.png'});
await A.waitForTimeout(MIN + 8000);

// Finish: the report has a row for each map, and town time.
const [tab] = await Promise.all([
  A.context().waitForEvent('page'),
  A.getByRole('button', {name: /Finish$/}).click(),
]);
await tab.locator('.report-table').waitFor({timeout: 10000});
await tab.setViewportSize({width: 1100, height: 900});
await tab.screenshot({path: '/tmp/shots/map-report-all.png', fullPage: true});
const t = await tab.locator('.report-table').innerText();
// The Discord picture lists each map.
const og = await fetch(tab.url().replace('/s/', '/og/s/') + '.png');
const ogb = Buffer.from(await og.arrayBuffer());
fs.writeFileSync('/tmp/shots/og-maps.png', ogb);
check(
  og.status === 200 && ogb[1] === 80 && ogb[2] === 78,
  'the Discord picture draws',
  String(og.status),
);
const page = await (await fetch(tab.url())).text();
check(
  /og:title" content="Kirra’s session on 2 maps"/.test(page),
  'and the link’s title says how many maps',
  (page.match(/og:title" content="[^"]+"/) ?? [''])[0],
);
check(
  /Perilous Descent III/.test(t) &&
    /The End of Fleeting Light/.test(t) &&
    /Town or no map/.test(t),
  'the report lists each map and the town time',
  t,
);
check(
  (await tab.locator('.report-block').count()) >= 3,
  'with a timeline of where you were',
  String(await tab.locator('.report-block').count()),
);
await tab
  .locator('.report-row', {hasText: 'The End of Fleeting Light'})
  .click();
check(
  /Showing\s+The End of Fleeting Light/.test(
    await tab.locator('.report-scope').innerText(),
  ),
  'clicking a map shows just that map',
  await tab.locator('.report-scope').innerText(),
);
await tab.setViewportSize({width: 1100, height: 900});
await tab.screenshot({path: '/tmp/shots/map-report.png', fullPage: true});

await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
