// Party logs: three players train together. Two have Display HP on (the fake game draws the party
// panel's HP bars with everyone's names, plus Pebbleton, who isn't on partyquest.gg); the third has it
// off, so their overlay asks to turn it on, but they still count because the others' bars show them.
// They finish in any order (the one with no bars first); the reports link the party log, which has
// the group, the players and Pebbleton, its Discord picture draws, and the map page lists them as a
// party of 4.
// Needs the status bar screenshot (EXP_SHOT), like map-detect.
// Run: node e2e/party.mjs <code> <code> <code> <code>
import {createRequire} from 'node:module';
import fs from 'node:fs';
// The game font, from the overlay's own font file.
import {
  LEVEL_GLYPHS as lvFont,
  TEXT_GLYPHS as font,
} from '../apps/web/src/lib/exp_glyphs.ts';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
const [, AC, BC, CC] = process.argv.slice(2);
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
    await new Promise(r => setTimeout(r, 500));
  }
  return false;
};

const MAP = ['Deep Passage', 'Perilous Descent III'];
const PANEL = ['*Kirra', 'Maya', 'Alicat', 'Pebbleton'];
async function player(code, ign, panel) {
  const ctx = await newCtx();
  await ctx.addInitScript(() =>
    localStorage.setItem('tq.test.partyEvery', '2000'),
  );
  const o = await ov(ctx, code, ign);
  await game(o, 150);
  await o.evaluate(
    ({mm, pt}) => {
      window.__mm = mm;
      window.__party = pt;
    },
    {mm: MAP, pt: panel},
  );
  await o.getByRole('button', {name: /Track my EXP/}).click();
  check(
    await until(
      async () => /Lv 72/.test(await o.locator('.exp-mine').innerText()),
      30000,
    ),
    `${ign}: tracking starts`,
    await o
      .locator('.overlay')
      .innerText()
      .catch(() => ''),
  );
  return o;
}
const A = await player(AC, 'Kirra', PANEL);
const B = await player(BC, 'Maya', PANEL);
const C = await player(CC, 'Alicat', null); // Display HP off

// Kirra opens a room; the others join with their sessions.
await A.getByRole('button', {name: 'New room'}).click();
await A.getByLabel('Room name').fill('Party night');
await A.getByRole('button', {name: 'Open room'}).click();
for (const P of [B, C]) {
  const jb = P.locator('.lobby-row-room', {hasText: 'Party night'}).getByRole(
    'button',
  );
  check(
    await until(
      async () => /Join with my session/i.test(await jb.innerText()),
      10000,
    ),
    'the room offers “Join with my session”',
    await jb.innerText().catch(() => ''),
  );
  await jb.click();
}
const t0 = Date.now();
check(
  await until(
    async () =>
      (await A.locator('.person-row').count()) >= 3 ||
      /Alicat/.test(await A.locator('.overlay').innerText()),
    15000,
  ),
  'all three are in the room',
  await A.locator('.overlay')
    .innerText()
    .catch(() => ''),
);
check(
  await until(
    async () =>
      /Perilous Descent III\s*3 here/.test(
        await A.locator('.meter-map').first().innerText(),
      ),
    15000,
  ),
  'the room groups people under the map they’re on',
  await A.locator('.meter')
    .innerText()
    .catch(() => ''),
);
check(!(await A.getByText('YOU’RE HERE').count()), 'with no “you’re here” tag');
// Kirra's phone, while her computer tracks in the room: the same card, view only.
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
  const P = await pc.newPage();
  await P.goto(BASE + '/overlay?code');
  await P.getByRole('button', {name: 'Have a code or key?'})
    .click({timeout: 4000})
    .catch(() => {});
  await P.getByLabel('Your code').fill(AC);
  await P.getByRole('button', {name: 'Sign in', exact: true}).click();
  const sv = P.getByRole('button', {name: 'I’ve saved it'});
  if (await sv.isVisible({timeout: 2500}).catch(() => false)) await sv.click();
  const mir = P.locator('.exp-mine-mirror');
  check(
    await until(
      async () =>
        /Lv 72/.test(await mir.innerText()) &&
        /Tracking on your computer/.test(await mir.innerText()),
      20000,
    ),
    'in a room too, your phone shows your EXP card live from your computer',
    await P.locator('.overlay')
      .innerText()
      .catch(() => ''),
  );
  await P.screenshot({path: '/tmp/shots/phone-mirror-room.png'});
  await pc.close();
}

// No party bars for Alicat: after a little while, the overlay asks to turn on Display HP. Not for the others.
const hint = P => P.locator('.exp-meter-party');
check(
  await until(async () => await hint(C).isVisible(), 60000),
  'with Display HP off, the overlay asks to turn it on',
  await C.locator('.exp-mine')
    .innerText()
    .catch(() => ''),
);
check(
  /Display HP/.test(await hint(C).innerText()),
  'naming the setting',
  await hint(C)
    .innerText()
    .catch(() => ''),
);
check(
  !(await hint(A).isVisible()) && !(await hint(B).isVisible()),
  'players whose party bars show get no prompt',
);
await C.screenshot({path: '/tmp/shots/party-hint.png'});
await hint(C).getByRole('button', {name: 'Not in a party'}).click();
check(!(await hint(C).isVisible()), '“Not in a party” hides it');

// Train together long enough for a group (10 minutes in a row on one map).
const need = 12 * MIN - (Date.now() - t0);
if (need > 0) await A.waitForTimeout(need);

// Finish in any order: Alicat (no bars of their own) first.
async function finish(P) {
  const [tab] = await Promise.all([
    P.context().waitForEvent('page'),
    P.getByRole('button', {name: /Finish$/})
      .first()
      .click(),
  ]);
  await tab.locator('.report-table').waitFor({timeout: 15000});
  return tab;
}
const RC = await finish(C);
await finish(B);
const RA = await finish(A);
await RA.waitForTimeout(1500);
await RA.reload();
await RA.locator('.report-table').waitFor();
const link = RA.locator('a', {hasText: /party/i}).filter({hasText: '↗'});
check(
  await until(async () => (await link.count()) === 1, 8000),
  'Kirra’s report links the party log',
  await RA.locator('.report-head')
    .innerText()
    .catch(() => ''),
);
check(
  /Kirra’s party/.test(await link.innerText()),
  'named after the leader (the star)',
  await link.innerText().catch(() => ''),
);
await RC.reload();
await RC.locator('.report-table').waitFor();
check(
  (await RC.locator('a', {hasText: 'Kirra’s party'}).count()) === 1,
  'Alicat’s report links it too (Display HP off, but in the others’ bars)',
  await RC.locator('.report-head')
    .innerText()
    .catch(() => ''),
);
const href = await link.getAttribute('href');

// The party log page.
await RA.setViewportSize({width: 1200, height: 900});
await RA.goto(BASE + href);
await RA.locator('.parse-groups').waitFor({timeout: 10000});
const body = await RA.locator('.report').innerText();
check(
  /Kirra’s party/.test(body),
  'the page is named after the leader',
  body.slice(0, 200),
);
// Pebbleton isn't tracked, so their name is shown as read (small game text can be misspelt).
const off = await RA.locator('.parse-roster .parse-who-off').allInnerTexts();
check(
  off.length === 1 && /not on partyquest\.gg/.test(off[0]),
  'Pebbleton is in the party but not on partyquest.gg (one outsider, no misread extras)',
  JSON.stringify(off),
);
const g = await RA.locator('.parse-groups').innerText();
check(
  /Kirra/.test(g) &&
    /Maya/.test(g) &&
    /Alicat/.test(g) &&
    /Perilous Descent III/.test(g),
  'one group: all three at Perilous Descent III',
  g,
);
const pl = await RA.locator('.parse-players').innerText();
check(
  ['Kirra', 'Maya', 'Alicat'].every(n => pl.includes(n)),
  'the players table has all three',
  pl,
);
check(
  (await RA.locator('.parse-lane-row').count()) === 4,
  'who was where: a lane for each player and Pebbleton',
  String(await RA.locator('.parse-lane-row').count()),
);
await RA.screenshot({path: '/tmp/shots/party-log.png', fullPage: true});
await RA.locator('.parse-groups .report-row').first().click();
check(
  /Group A combined/.test(await RA.locator('.report-graph').innerText()),
  'clicking the group shows its combined line',
  await RA.locator('.report-graph')
    .innerText()
    .catch(() => ''),
);
await RA.screenshot({path: '/tmp/shots/party-log-group.png', fullPage: true});
await RA.setViewportSize({width: 390, height: 844});
check(
  await RA.evaluate(
    () => document.documentElement.scrollWidth <= innerWidth + 1,
  ),
  'fits a phone (no sideways scroll)',
  String(await RA.evaluate(() => document.documentElement.scrollWidth)),
);
await RA.screenshot({path: '/tmp/shots/party-log-phone.png', fullPage: true});

// The Discord picture and link preview.
const id = href.split('/').pop();
const og = await fetch(`${BASE}/og/party/${id}.png`);
const ogb = Buffer.from(await og.arrayBuffer());
fs.writeFileSync('/tmp/shots/og-party.png', ogb);
check(
  og.status === 200 && ogb[1] === 80 && ogb[2] === 78,
  'the Discord picture draws',
  String(og.status),
);
const page = await (await fetch(BASE + href)).text();
check(
  /og:title" content="Kirra’s party · 4 players"/.test(page),
  'the link’s title names the party',
  (page.match(/og:title" content="[^"]+"/) ?? [''])[0],
);

// The map page: they trained as a party of 4, so they're under 4–6, not solo.
const M = await RA.context().newPage();
await M.setViewportSize({width: 1100, height: 900});
await M.goto(BASE + '/m/perilous-descent-iii?size=4');
await M.locator('.leaderboard, .list-empty').first().waitFor({timeout: 10000});
const lb = await M.locator('.page').innerText();
check(
  ['Kirra', 'Maya', 'Alicat'].every(n => lb.includes(n)),
  'the map page lists all three under parties of 4–6 (Alicat too)',
  lb.slice(0, 600),
);
await M.screenshot({path: '/tmp/shots/party-map.png', fullPage: true});
await M.getByRole('radio', {name: 'Solo'}).click();
await M.waitForTimeout(1500);
check(
  !/Kirra|Maya|Alicat/.test(await M.locator('.page').innerText()),
  'and not under solo',
  (await M.locator('.page').innerText()).slice(0, 400),
);

await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
