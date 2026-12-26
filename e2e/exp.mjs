// EXP sharing end to end, as real as it gets without the game: a "game" tab draws a real
// screenshot of the status bar and ticks the EXP number up in the game's own font. The
// player's overlay shares that tab (Chrome picks it by title), reads it, and the leader's
// overlay shows the server-checked level and EXP/hr.
// Needs a screenshot of the status bar at the game's normal size (EXP_SHOT); it shows
// players' names, so it isn't kept in the repo.
// Run: node e2e/exp.mjs <code> <code>
import {createRequire} from 'node:module';
import fs from 'node:fs';
// The game font, from the overlay's own font file.
import {
  LEVEL_GLYPHS as lvFont,
  TEXT_GLYPHS as font,
} from '../apps/web/src/lib/exp_glyphs.ts';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
const [LC, AC] = process.argv.slice(2);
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
// NO_THREAD=1: a browser without OffscreenCanvas, so the reader falls back to reading on the page.
const NO_THREAD = !!process.env.NO_THREAD;
const newCtx = async () => {
  const c = await b.newContext({viewport: {width: 380, height: 900}});
  await c.addInitScript(() => {
    localStorage.setItem('tq.lang', 'en');
    localStorage.setItem('tq.hidePopBar', '1');
    localStorage.setItem('tq.lobbyOpen', '1');
  });
  if (NO_THREAD)
    await c.addInitScript(() => {
      delete window.OffscreenCanvas;
    });
  return c;
};

const L = await ov(await newCtx(), LC, 'Leaddo');
await L.getByRole('button', {name: 'New room'}).click();
await L.getByLabel('Room name').fill('Exp room');
await L.getByRole('button', {name: 'Open room'}).click();
await L.locator('.here-fold').waitFor({timeout: 8000});

const actx = await newCtx();
const A = await ov(actx, AC, 'TofuDew');
const frames = [];
A.on('websocket', ws =>
  ws.on('framereceived', f => {
    if (/exp_done|"t":"exp"/.test(f.payload))
      frames.push(String(f.payload).slice(0, 300));
  }),
);
await A.locator('.lobby-row-room', {hasText: 'Exp room'})
  .getByRole('button', {name: /^Join/})
  .click({timeout: 8000});
await A.locator('.here-fold').waitFor({timeout: 8000});

// The "game": the real status bar along the bottom of an 800×600 picture, the EXP number and %
// redrawn every 2 s. Only the browser's "choose a window" box is stood in for (it can't be driven
// headless): sharing hands the overlay a live stream of this picture.
await A.evaluate(
  ({FONT, LVF, png}) => {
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
        if (!w.__freeze) w.__exp += 150;
        draw();
      }, 2000);
      setInterval(draw, 250);
    };
    img.src = `data:image/png;base64,${png}`;
    navigator.mediaDevices.getDisplayMedia = async () => {
      const st = c.captureStream(4);
      w.__stop = () =>
        st.getTracks().forEach(t => {
          t.stop();
          t.dispatchEvent(new Event('ended'));
        });
      return st;
    };
  },
  {FONT: font, LVF: lvFont, png},
);
check(
  await A.locator('.exp-ask').isVisible(),
  'in the party, the Share my EXP button shows by default (sharing is opt-out)',
);
check(
  /Nobody sees your screen/.test(
    await A.getByRole('button', {name: /Share my EXP/}).getAttribute('title'),
  ),
  'the button explains that nobody sees your screen (on hover)',
);
await A.getByRole('button', {name: /Share my EXP/}).click();
await A.locator('.exp-found')
  .waitFor({timeout: 20000})
  .catch(() => {});
check(
  /Found your EXP bar · Lv 72/.test(await A.locator('body').innerText()),
  'the overlay finds the EXP bar by itself and the server confirms Lv 72',
  (await A.locator('body').innerText()).slice(0, 400),
);
check(
  (await A.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .some(e => /exp_read_worker/.test(e.name)),
  )) === !NO_THREAD,
  NO_THREAD
    ? 'without OffscreenCanvas it reads on the page instead'
    : 'the reading runs on its own background thread',
);
await A.screenshot({path: '/tmp/shots/x1-found.png'});

const row = L.locator('.person-row', {hasText: 'TofuDew'}).first();
await row
  .locator('.person-row-level')
  .waitFor({timeout: 15000})
  .catch(() => {});
check(
  /Lv 72/.test(await row.innerText()),
  'the leader sees TofuDew’s level on their row',
  await row.innerText(),
);
check(
  /—/.test(await row.innerText()) || /\/hr/.test(await row.innerText()),
  'and their EXP/hr',
);
// After a minute the rate shows: 150 EXP every 2 s = 270k/hr.
await L.waitForTimeout(MIN + 10_000);
const t = await row.innerText();
const m = t.match(/([\d.]+)k\/hr/);
check(
  m && Math.abs(Number(m[1]) - 270) <= 30,
  'after a minute the leader sees about 270k EXP/hr',
  t,
);
check(/→ 73 in \d/.test(t), 'and the time to the next level', t);
check(
  (await row.locator('.group-meter-dot-training').count()) === 1,
  'a training dot on their row (worked out from their EXP)',
  t,
);
await L.screenshot({path: '/tmp/shots/x2-leader.png'});
// A friend on a phone, not in the queue, opens it on the website: they see the EXP too.
const qid = (await L.evaluate(async () => (await fetch('/api/me')).json()))
  .currentQueueId;
const fctx = await b.newContext({
  viewport: {width: 390, height: 844},
  isMobile: true,
  hasTouch: true,
});
await fctx.addInitScript(() => {
  localStorage.setItem('tq.lang', 'en');
  localStorage.setItem('tq.hidePopBar', '1');
  localStorage.setItem('tq.lobbyOpen', '1');
});
const F = await fctx.newPage();
await F.goto(BASE + '/');
await F.getByLabel('IGN', {exact: true}).fill('Friendo');
await F.getByRole('button', {name: 'Start', exact: true}).click();
await F.waitForTimeout(1500);
await F.goto(BASE + '/q/' + qid);
const frow = F.locator('.party-row', {hasText: 'TofuDew'}).first();
await frow
  .locator('.level-badge')
  .waitFor({timeout: 10000})
  .catch(() => {});
const ft = await frow.innerText().catch(() => '');
check(
  /Lv 72/.test(ft) && /k\/hr/.test(ft),
  'a friend on a phone (not in the queue) sees TofuDew’s level and EXP/hr on the website',
  ft,
);
await frow.scrollIntoViewIfNeeded().catch(() => {});
await F.screenshot({path: '/tmp/shots/x6-phone.png'});
await fctx.close();
const until = async (fn, ms = 15000) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn().catch(() => false)) return true;
    await new Promise(r => setTimeout(r, 500));
  }
  return false;
};
// The big number: last minute's EXP/hr, with a pace bar against your average.
check(
  await until(
    async () =>
      /\d+(\.\d)?k/.test(await A.locator('.exp-hero-big').innerText()),
    80000,
  ),
  'your card leads with last minute’s EXP/hr, big',
  await A.locator('.exp-mine')
    .innerText()
    .catch(() => ''),
);
check(
  await until(
    async () => (await A.locator('.speed-dial-average').count()) === 1,
    20000,
  ),
  'with a speedometer marking your average',
  await A.locator('.exp-mine')
    .innerText()
    .catch(() => ''),
);
check(
  /avg \d/.test(await A.locator('.exp-hero-side').innerText()) &&
    !/3 min/.test(await A.locator('.exp-mine').innerText()) &&
    !/…/.test(await A.locator('.exp-hero-side').innerText()),
  'with how you compare to your average beside it, and no 3-minute rate',
  await A.locator('.exp-hero-side')
    .innerText()
    .catch(() => ''),
);
check(
  !(await A.locator('.exp-mine .parse').count()),
  'no parse on the overlay',
);
check(
  /\d+m/.test(await A.locator('.exp-hero-time-to-level-value').innerText()) &&
    /to Lv 73/.test(await A.locator('.exp-hero-time-to-level').innerText()),
  'the time to the next level sits beside EXP/hr, just as big',
  await A.locator('.exp-hero-time-to-level')
    .innerText()
    .catch(() => ''),
);
await A.screenshot({path: '/tmp/shots/x3e-hero.png'});
// The graph (in Your session): one bar per 30 s, in three colours, with a tooltip for each.
await A.locator('.exp-hero').click();
await A.locator('.exp-stats-segmented')
  .getByRole('button', {name: '15m'})
  .click();
const bars = A.locator('.exp-panel-card .exp-bars rect.exp-bars-bar');
const t0 = Date.now();
while (Date.now() - t0 < 75_000 && (await bars.count()) < 2)
  await A.waitForTimeout(1000);
check(
  (await bars.count()) >= 2,
  'your card’s graph draws a bar every 30 seconds',
  String(await bars.count()),
);
check(
  (await A.locator(
    '.exp-panel-card .exp-bars-bar-up, .exp-panel-card .exp-bars-bar-mid, .exp-panel-card .exp-bars-bar-low',
  ).count()) ===
    (await bars.count()) -
      (await A.locator('.exp-panel-card .exp-bars-bar-current').count()),
  'each finished bar is gold, grey or red against your average',
);
check(
  (await A.locator('.exp-panel-card .exp-bars-bar-current').count()) <= 1,
  'and at most one bar is the live one for the running 30 s',
);
const gb = await A.locator('.exp-panel-card .exp-bars').first().boundingBox();
if (gb) await A.mouse.move(gb.x + gb.width - 4, gb.y + gb.height - 6);
await A.locator('.exp-panel-card .exp-bars-tip')
  .waitFor({timeout: 3000})
  .catch(() => {});
check(
  /EXP in those 30 s/.test(
    await A.locator('.exp-panel-card .exp-bars-tip')
      .innerText()
      .catch(() => ''),
  ) &&
    /\d:\d\d:\d\d/.test(
      await A.locator('.exp-panel-card .exp-bars-tip')
        .innerText()
        .catch(() => ''),
    ),
  'hovering a bar shows those 30 seconds',
  await A.locator('.exp-panel-card .exp-bars-tip')
    .innerText()
    .catch(() => 'no tip'),
);
await A.screenshot({path: '/tmp/shots/x3d-bars.png'});
await A.mouse.move(5, 5);
await A.locator('.exp-hero').click(); // close Your session again
// This session's total, and Reset.
check(
  /^\+[\d.]+%$/.test(
    await A.locator('.level-progress-gained')
      .innerText()
      .catch(() => ''),
  ) &&
    /\+[\d.]+[kM]? EXP/.test(
      (await A.locator('.level-progress-gained')
        .getAttribute('title')
        .catch(() => '')) ?? '',
    ) &&
    /^\d+:\d\d:\d\d$/.test(
      await A.locator('.session-timer')
        .innerText()
        .catch(() => ''),
    ),
  'your card shows level gained by the level bar (EXP in its tooltip) and a ticking session time',
  `${await A.locator('.level-progress')
    .innerText()
    .catch(() => '')} | ${await A.locator('.session-timer')
    .innerText()
    .catch(() => '')}`,
);
check(
  !(await A.locator('.exp-meter-controls')
    .getByRole('button', {name: /Pause/})
    .count()),
  'there’s no Pause button (taken out)',
);
await A.locator('.exp-meter-controls')
  .getByRole('button', {name: /Reset/})
  .click();
check(
  await A.getByRole('alertdialog', {name: 'Start a new session?'}).isVisible(),
  'Reset asks first',
);
await A.getByRole('button', {name: 'Start new'}).click();
await A.locator('.exp-panel-recap')
  .waitFor({timeout: 8000})
  .catch(() => {});
check(
  /Last session: \+[\d.]+[kM]? EXP/.test(
    await A.locator('.exp-panel-recap')
      .innerText()
      .catch(() => ''),
  ),
  'then a one-line recap of the old session',
  await A.locator('body')
    .innerText()
    .then(t => t.slice(0, 400)),
);
await A.locator('.exp-mine')
  .waitFor({timeout: 10000})
  .catch(() => {});
check(
  /^0:00:/.test(
    await A.locator('.session-timer')
      .innerText()
      .catch(() => ''),
  ),
  'and the card starts over at once',
  await A.locator('.session-timer')
    .innerText()
    .catch(() => ''),
);
await A.screenshot({path: '/tmp/shots/x3c-reset.png'});
await A.locator('.exp-panel-recap')
  .getByRole('button', {name: 'Close'})
  .click();
await L.waitForTimeout(MIN + 5000); // the new session measures its rate after a minute
// Standing still (no kills, the EXP doesn't change): the rate still updates as time passes.
await A.evaluate(() => {
  window.__freeze = true;
});
const before = await row.locator('.person-row-rate').innerText();
await L.waitForTimeout(Math.max(8000, MIN * 0.6));
const after = await row.locator('.person-row-rate').innerText();
check(
  before !== after && /\/hr/.test(after),
  'with no new EXP, the rate keeps updating (it doesn’t freeze or stay on measuring)',
  `${before} → ${after}`,
);
await A.evaluate(() => {
  window.__freeze = false;
});
await A.locator('.exp-hero').click();
check(
  /last minute/i.test(await A.locator('.exp-panel-card').innerText()),
  'tapping your own EXP opens your session',
);
await A.screenshot({path: '/tmp/shots/x3-session.png'});
await A.getByRole('button', {name: 'Collapse overlay'}).click();
await A.waitForTimeout(800);
check(
  /\/hr|—|paused/.test(
    await A.locator('.mini-exp')
      .innerText()
      .catch(() => ''),
  ),
  'the collapsed bar keeps your EXP/hr',
  await A.locator('.overlay').innerText(),
);
check(
  !(await A.locator('.mini-exp').getByRole('button', {name: 'Pause'}).count()),
  'and no Pause button',
);
// The leader, collapsed, sees each person's EXP bar filling their row (option B).
await L.getByRole('button', {name: 'Collapse overlay'}).click();
await L.locator('.group-meter-row-bar', {hasText: 'TofuDew'})
  .waitFor({timeout: 6000})
  .catch(() => {});
const lr = L.locator('.group-meter-row-bar', {hasText: 'TofuDew'});
check(
  (await lr.locator('.group-meter-fill').count()) >= 1 &&
    /\d+\.\d%/.test(await lr.innerText()),
  'collapsed, everyone’s EXP bar fills their row, with the %',
  await L.locator('.overlay').innerText(),
);
check(
  /Lv 73 in/.test((await lr.getAttribute('title')) ?? ''),
  'and the time to level is in the tooltip',
  await lr.getAttribute('title'),
);
await L.screenshot({path: '/tmp/shots/x4-collapsed-group.png'});
await L.getByRole('button', {name: 'Expand overlay'}).click();
await A.getByRole('button', {name: 'Expand overlay'}).click();
await A.waitForTimeout(800);
if (!(await A.locator('.exp-stats-segmented').count()))
  await A.locator('.exp-hero').click();

// A level-up: 🎉 for everyone, with gz to copy a congrats.
// TofuDew has the overlay collapsed when it happens: the celebration still shows (a slim band).
await A.getByRole('button', {name: 'Collapse overlay'}).click();
await A.evaluate(() => {
  window.__freeze = true;
  window.__exp = 2295216 - 300;
});
await A.waitForTimeout(4500);
await A.evaluate(() => {
  window.__lv = 73;
  window.__exp = 2900;
});
await L.locator('.level-up', {hasText: 'TofuDew reached Lv 73!'})
  .waitFor({timeout: 20000})
  .catch(() => {});
check(
  await L.locator('.level-up', {hasText: 'TofuDew reached Lv 73!'}).isVisible(),
  'when TofuDew levels, the leader gets a 🎉 banner',
  (await L.locator('body').innerText()).slice(0, 200),
);
check(
  await L.locator('.level-up').getByRole('button', {name: 'gz'}).isVisible(),
  'with a gz button to copy a congrats for game chat',
);
await A.locator('.level-up-mini', {hasText: 'Level 73!'})
  .waitFor({timeout: 8000})
  .catch(() => {});
check(
  await A.locator('.level-up-mini', {hasText: 'Level 73!'}).isVisible(),
  'and TofuDew, collapsed, gets the level-up band too',
  await A.locator('.overlay').innerText(),
);
await A.screenshot({path: '/tmp/shots/x7-levelup-mini.png'});
await A.getByRole('button', {name: 'Expand overlay'}).click();
await A.waitForTimeout(600);
if (!(await A.locator('.exp-stats-segmented').count()))
  await A.locator('.exp-hero').click();
await L.screenshot({path: '/tmp/shots/x7-levelup.png'});
await A.evaluate(() => {
  window.__freeze = false;
});

// "Report a problem" from the overlay: picture + everything the reader saw, to the admin.
await A.locator('.exp-panel-card')
  .getByRole('button', {name: 'Report a problem'})
  .click();
await A.getByPlaceholder('What went wrong? (optional)').fill(
  'test report: level looks fine',
);
await A.getByRole('button', {name: 'Send report'}).click();
await A.getByText('Thanks! Report sent.')
  .waitFor({timeout: 8000})
  .catch(() => {});
check(
  await A.getByText('Thanks! Report sent.').isVisible(),
  'Report a problem sends from the overlay',
);
const reps = await L.evaluate(async () =>
  (await fetch('/api/admin/bugs')).json(),
);
const rep = reps[0] ?? {};
const ri = JSON.parse(rep.info ?? '{}');
check(
  rep.hasImage &&
    rep.note === 'test report: level looks fine' &&
    /^7/.test(ri.diag?.read?.lv?.[0] ?? '') &&
    ri.frame === '800x600' &&
    ri.reader?.scale > 0 &&
    ri.row?.lv === 73,
  'the admin gets the picture, the note, what was read, the reader’s measurements and the server’s row',
  JSON.stringify({
    hasImage: rep.hasImage,
    note: rep.note,
    read: ri.diag?.read,
    frame: ri.frame,
    reader: ri.reader,
    row: ri.row,
  }).slice(0, 400),
);
const img = await L.evaluate(async id => {
  const r = await fetch(`/api/admin/bugs/${id}/image`);
  return [
    r.status,
    r.headers.get('content-type'),
    (await r.arrayBuffer()).byteLength,
  ];
}, rep.id);
check(
  img[0] === 200 && /image\/(png|jpeg)/.test(img[1]) && img[2] > 10_000,
  'the picture opens (the bottom of the game window)',
  JSON.stringify(img),
);
const dl = await L.evaluate(async () => {
  const r = await fetch('/api/admin/bugs/export');
  return [r.headers.get('content-disposition'), (await r.json()).length];
});
check(
  /attachment/.test(dl[0] ?? '') && dl[1] === 1,
  'Download all reports gives a file with the report',
  JSON.stringify(dl),
);
// Developer access: only the key's fingerprint is stored; the key fetches reports.
const devKey = 'k' + 'x'.repeat(40) + Date.now();
const fp = (await import('node:crypto'))
  .createHash('sha256')
  .update(devKey)
  .digest('hex');
await L.evaluate(
  async h =>
    fetch('/api/admin/dev-key', {
      method: 'PUT',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({hash: h}),
    }),
  fp,
);
const viaKey = await (
  await fetch(BASE + '/api/bugs/export', {headers: {'x-dev-key': devKey}})
).json();
const noKey = await fetch(BASE + '/api/bugs/export', {
  headers: {'x-dev-key': 'wrong'.repeat(10)},
});
check(
  Array.isArray(viaKey) &&
    viaKey[0]?.image?.startsWith('data:image/') &&
    noKey.status === 403,
  'a developer key (stored only as a fingerprint) can fetch reports; a wrong key can’t',
  String(noKey.status),
);

// Full-screen mode: the picture goes black. The overlay says why and offers Share again.
await A.evaluate(() => {
  window.__black = true;
});
await A.getByText(/black or frozen/)
  .first()
  .waitFor({timeout: 30000})
  .catch(() => {});
check(
  await A.getByText(/black or frozen/)
    .first()
    .isVisible(),
  'a black picture (full-screen mode) is explained',
  (await A.locator('body').innerText()).slice(0, 300),
);
await A.screenshot({path: '/tmp/shots/x5-black.png'});
await A.evaluate(() => {
  window.__black = false;
});
await A.getByRole('button', {name: 'Share again'}).first().click();
await A.waitForTimeout(8000);
check(
  !(await A.getByText(/black or frozen/).count()) &&
    /Lv 7\d/.test(
      await A.locator('.exp-mine')
        .innerText()
        .catch(() => ''),
    ),
  'Share again picks the window again and reading carries on',
  (await A.locator('body').innerText()).slice(0, 300),
);

await A.getByRole('button', {name: /Finish$/})
  .first()
  .click();
await A.locator('.exp-done')
  .waitFor({timeout: 8000})
  .catch(() => {});
check(
  /Last session/.test(await A.locator('body').innerText()) &&
    (await A.getByRole('link', {name: /Open report/}).count()) > 0,
  'Finish shows the last session with its report',
  frames.slice(-4).join('\n'),
);
await A.screenshot({path: '/tmp/shots/x4-summary.png'});

// The game window closes: the row goes paused, the player can share again.
await A.evaluate(() => window.__stop?.());
await A.getByText('The game window closed.')
  .waitFor({timeout: 10000})
  .catch(() => {});
check(
  await A.getByText('The game window closed.').isVisible(),
  'closing the game window says so, with Share it again',
);

await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
