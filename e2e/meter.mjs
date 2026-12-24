// The room's party EXP meter, with two players sharing EXP from a fake game (see exp.mjs): a "game" tab draws a real
// screenshot of the status bar and ticks the EXP number up in the game's own font. The
// player's overlay shares that tab (Chrome picks it by title), reads it, and the leader's
// overlay shows the server-checked level and EXP/hr.
// Needs a screenshot of the status bar at the game's normal size (EXP_SHOT); it shows
// players' names, so it isn't kept in the repo.
// Run: node e2e/exp.mjs <code> <code>
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const [HC, AC, BC] = process.argv.slice(2);
const SHOT = process.env.EXP_SHOT ?? new URL('../apps/web/test/.screens/w800_lv72.png', import.meta.url).pathname;
const BASE = 'http://localhost:8787';
// A test server's EXP "minute" (tools/test/run.sh runs it 4× fast); long waits scale to it.
const MIN = Number(process.env.EXP_MINUTE_MS) || 60_000;
let fails = 0;
const check = (ok, what, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : '  ' + x}`); if (!ok) fails++; };
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

// The game font, from the overlay's own font file.
const src = fs.readFileSync(new URL('../apps/web/src/lib/expGlyphs.ts', import.meta.url), 'utf8');
const font = JSON.parse(src.match(/TEXT_GLYPHS: Record<string, string\[\]> = (\{[\s\S]*?\});/)[1]);
const lvFont = JSON.parse(src.match(/LEVEL_GLYPHS: Record<string, string\[\]> = (\{[\s\S]*?\});/)[1]);
const png = fs.readFileSync(SHOT).toString('base64');

async function ov(ctx, code, ign) {
  const o = await ctx.newPage(); o.on('dialog', (d) => d.accept());
  await o.goto(BASE + '/overlay?code');
  await o.getByRole('button', { name: 'Have a code or key?' }).click({ timeout: 4000 }).catch(() => {});
  await o.getByLabel('Your code').fill(code);
  await o.getByRole('button', { name: 'Sign in', exact: true }).click();
  const s = o.getByRole('button', { name: 'I’ve saved it' });
  if (await s.isVisible({ timeout: 2500 }).catch(() => false)) await s.click();
  await o.getByLabel('IGN', { exact: true }).fill(ign);
  await o.getByRole('button', { name: 'Save and find a queue' }).click();
  await o.getByText(/Find a party/).waitFor();
  return o;
}
const newCtx = async () => { const c = await b.newContext({ viewport: { width: 380, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] }); await c.addInitScript(() => { localStorage.setItem('tq.lang', 'en'); localStorage.setItem('tq.hidePopBar', '1'); }); return c; };
async function game(P, step) {
await P.evaluate(({ FONT, LVF, png, STEP }) => {
  const TT = { 72: 2295216, 73: 2420993 }; // EXP for levels 72 and 73
  const w = window;
  w.__exp = 1256;
  w.__lv = 72;
  const c = document.createElement('canvas'); c.width = 800; c.height = 600;
  const ctx = c.getContext('2d');
  const img = new Image();
  const text = (s, x, alignRight) => {
    const gl = [...s].map((ch) => FONT[ch]);
    const wd = gl.reduce((m, g) => m + g[0].length + 1, -1);
    let at = alignRight ? x - wd : x;
    for (const g of gl) { g.forEach((row, r) => [...row].forEach((p, cc) => { if (p === '#') ctx.fillRect(at + cc, 463 + 105 + r - 1, 1, 1); })); at += g[0].length + 1; }
    return at;
  };
  const draw = () => {
    if (w.__black) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 800, 600); return; } // full-screen mode: the browser gets black
    ctx.fillStyle = '#334'; ctx.fillRect(0, 0, 800, 463);
    ctx.drawImage(img, 0, 463);
    for (let y = 103; y <= 115; y++) { const p = ctx.getImageData(436, 463 + y, 1, 1).data; ctx.fillStyle = `rgb(${p[0]},${p[1]},${p[2]})`; ctx.fillRect(437, 463 + y, 60, 1); ctx.fillRect(501, 463 + y, 31, 1); }
    ctx.fillStyle = '#fff';
    const T = TT[w.__lv];
    // The level boxes: refill with the box's orange, then the digits (a digit the font lacks, like 3, as a block).
    const orange = ctx.getImageData(48, 463 + 111, 1, 1).data;
    String(w.__lv).split('').forEach((dg, k) => {
      const bx = k ? 60 : 48;
      ctx.fillStyle = `rgb(${orange[0]},${orange[1]},${orange[2]})`; ctx.fillRect(bx, 463 + 112, 9, 9);
      ctx.fillStyle = '#fff';
      const g = LVF[dg] ?? ['#######', '.....##', '..####.', '.....##', '.....##', '##...##', '.#####.'];
      g.forEach((row, r) => [...row].forEach((p, cc) => { if (p === '#') ctx.fillRect(bx + 1 + cc, 463 + 113 + r, 1, 1); }));
    });
    const pct = Math.floor((w.__exp * 10000) / T);
    text(w.__exp.toLocaleString('en-US'), 496, true);
    const end = text(`${Math.floor(pct / 100)}.${String(pct % 100).padStart(2, '0')}%`, 502, false);
    // Like the game, the closing bracket follows the text: move it when the % is wider.
    if (end + 1 > 532) {
      for (let y = 100; y <= 119; y++) { const q = ctx.getImageData(545, 463 + y, 1, 1).data; ctx.fillStyle = `rgb(${q[0]},${q[1]},${q[2]})`; ctx.fillRect(end, 463 + y, 545 - end, 1); }
      ctx.drawImage(img, 532, 100, 6, 20, end + 1, 463 + 100, 6, 20);
      ctx.fillStyle = '#fff';
    }
  };
  img.onload = () => { draw(); setInterval(() => { if (!w.__freeze) w.__exp += STEP; draw(); }, 2000); setInterval(draw, 250); };
  img.src = `data:image/png;base64,${png}`;
  navigator.mediaDevices.getDisplayMedia = async () => { const st = c.captureStream(4); w.__stop = () => st.getTracks().forEach((t) => { t.stop(); t.dispatchEvent(new Event('ended')); }); return st; };
}, { FONT: font, LVF: lvFont, png, STEP: step });
}
const until = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn().catch(() => false)) return true; await new Promise((r) => setTimeout(r, 500)); } return false; };

const H = await ov(await newCtx(), HC, 'Mayahost');
await H.getByRole('button', { name: 'New room' }).click();
await H.getByLabel('Room name').fill('Bishop leech');
await H.getByRole('button', { name: 'Open room' }).click();
await H.locator('.here-fold').waitFor({ timeout: 8000 });

async function joiner(code, ign, step) {
  const P = await ov(await newCtx(), code, ign);
  await P.locator('.r--room', { hasText: 'Bishop leech' }).getByRole('button', { name: 'Join' }).click();
  await P.locator('.here-fold').waitFor({ timeout: 8000 });
  await game(P, step);
  await P.getByRole('button', { name: /Share my EXP/ }).click();
  await P.locator('.xp-found').waitFor({ timeout: 20000 }).catch(() => {});
  return P;
}
const A = await joiner(AC, 'Alicat', 150);   // 270k/hr
const B = await joiner(BC, 'Bobcat', 100);   // 180k/hr
check(await H.locator('.mt').isVisible(), 'the room’s people list is the meter');
check(!(await H.getByText('Inside', { exact: true }).count()), 'with no "Inside" heading');
await H.waitForTimeout(MIN + 15_000); // a minute for EXP/hr and the first bars

const rows = H.locator('.lr');
const txt = async () => (await rows.allInnerTexts()).join(' | ');
check((await H.locator('.mt-mode').inputValue()) === 'rate', 'sorted by EXP/hr unless you pick another sort');
check(/Alicat/.test(await rows.nth(0).innerText()) && /Bobcat/.test(await rows.nth(1).innerText()) && /Mayahost/.test(await rows.nth(2).innerText()), 'the fastest first (you, not sharing, last)', await txt());
const ar = rows.filter({ hasText: 'Alicat' });
check(await ar.locator('.lvbar').count() === 1 && /0\.\d\d%/.test(await ar.locator('.lvbar__pct').innerText()), 'each row has their own EXP bar with their %', await ar.innerText());
const neu = parseFloat(await ar.locator('.lvbar__new').evaluate((e) => e.style.width));
check(neu > 0, 'what they gained this session is the brighter part', String(neu));
check(/Lv 72/.test(await ar.innerText()) && /k\/hr/.test(await ar.innerText()) && /Lv 73 in/.test(await ar.innerText()), 'with level, EXP/hr and time to level', await ar.innerText());
check(/\+[\d.]+k this session · from 0\.\d%/.test(await ar.innerText()), 'and “+N this session · from X%”', await ar.innerText());
check(/not sharing EXP/.test(await rows.nth(2).innerText()), 'not sharing says so', await rows.nth(2).innerText());
check(!(await H.locator('.mt-tabs').count()) && !(await H.locator('.mt-row').count()), 'no meter modes or time ranges any more');
await H.screenshot({ path: '/tmp/shots/m1-meter.png' });
// It refreshes by itself: the bar keeps growing with no clicks.
const p0 = await ar.locator('.lvbar__pct').innerText();
await H.waitForTimeout(9000);
check((await ar.locator('.lvbar__pct').innerText()) !== p0, 'rows update by themselves', `${p0} → ${await ar.locator('.lvbar__pct').innerText()}`);
// Optional sort: Joined puts you first, then who joined first.
await H.locator('.mt-mode').selectOption('joined');
check(/Alicat/.test(await rows.nth(0).innerText()) && /Bobcat/.test(await rows.nth(1).innerText()) && /Mayahost \(you\)/.test(await rows.nth(2).innerText()) && /Not sharing EXP/.test(await H.locator('.mt').innerText()), 'Sort: Joined goes by who joined first within each map; you (not sharing) under “Not sharing EXP”', await txt());
// Copy for chat: one click copies
await H.evaluate(() => navigator.clipboard.writeText(''));
await H.getByRole('button', { name: '⧉ Copy top 3' }).click();
check(await until(async () => /Copied\. In game: Enter, Ctrl\+V, Enter/.test(await H.locator('body').innerText()), 4000), 'one click copies and tells you how to paste it in game');
const line = await H.evaluate(() => navigator.clipboard.readText());
check(/^\[party.quest\] Bishop leech EXP\/hr: 1\. Alicat \d+k 2\. Bobcat \d+k$/.test(line), 'the line is ranked by EXP/hr, whatever the sort', line);
check(line.length <= 100, 'short enough for one chat line', String(line.length));
await H.getByRole('button', { name: 'Choose what to copy' }).click();
check(!(await H.getByRole('menuitem', { name: 'Just me' }).count()), '"Just me" isn’t offered when you aren’t sharing EXP');
await H.screenshot({ path: '/tmp/shots/m2-copy.png' });
await H.getByRole('menuitem', { name: 'Everyone' }).click();
check(await until(async () => (await H.getByRole('button', { name: '⧉ Copy everyone' }).count()) === 1, 3000), 'picking from ▾ copies and becomes the default');
await H.getByRole('button', { name: '⧉ Copy everyone' }).click();

// A player's card
await ar.locator('.lr__nm').click();
check(await until(async () => (await H.locator('.mt-card .xgraph').count()) === 1, 6000), 'tapping a name shows their card with their per-minute graph');
check(/this session/.test(await H.locator('.mt-card').innerText()) && /no deaths/.test(await H.locator('.mt-card').innerText()), 'and their session numbers and deaths', await H.locator('.mt-card').innerText());
await H.screenshot({ path: '/tmp/shots/m3-card.png' });
await ar.locator('.lr__nm').click();

// The host's menu is still there
await H.getByRole('button', { name: 'More for Bobcat' }).click();
check(await H.getByRole('button', { name: 'Make host' }).isVisible(), 'the host still has ⋯ for each person');
await H.getByRole('button', { name: 'More for Bobcat' }).click();

// Collapsed: each row fills to their level %, this session brighter
await H.getByRole('button', { name: 'Collapse overlay' }).click();
await H.locator('.mt-mini').first().waitFor({ timeout: 5000 }).catch(() => {});
const am = H.locator('.mt-mini', { hasText: 'Alicat' });
check(await am.locator('.mg__fill').count() === 2 && /\d\.\d%/.test(await am.innerText()) && /Lv 73 in/.test(await am.getAttribute('title') ?? ''), 'collapsed rows fill to their level %, with time to level in the tooltip', (await am.innerText().catch(() => '')) + ' ' + (await am.getAttribute('title').catch(() => '')));
await H.screenshot({ path: '/tmp/shots/m4-collapsed.png' });
await H.getByRole('button', { name: 'Expand overlay' }).click();

// Members see the meter too, and past sessions are kept
check(await until(async () => /Alicat/.test(await B.locator('.lr').first().innerText()) && /Bobcat \(you\)/.test(await B.locator('.lr').nth(1).innerText()) && (await B.locator('.lr .lvbar').count()) === 2), 'members see everyone’s bars too, fastest first', await B.locator('.mt').innerText().catch(() => ''));
// Reloading the overlay (an update) and sharing again carries on the same session.
const sesBefore = await A.locator('.xm__sess b').first().innerText();
await A.reload();
await A.locator('.here-fold').waitFor({ timeout: 10000 });
await game(A, 150);
await A.getByRole('button', { name: /Share my EXP/ }).click();
await A.locator('.xp-found').waitFor({ timeout: 20000 }).catch(() => {});
check(await until(async () => /\+[\d.]+k/.test(await A.locator('.xm__sess b').first().innerText()), 15000) && !/^\+0$/.test(await A.locator('.xm__sess b').first().innerText()), 'sharing again after a reload keeps the session', `${sesBefore} → ${await A.locator('.xm__sess b').first().innerText().catch(() => '')}`);
check(!(await A.locator('.xm__t', { hasText: 'just started' }).count()), 'and its time (not "just started")', await A.locator('.xm__sess').innerText().catch(() => ''));
await A.getByRole('button', { name: 'Choose what to copy' }).click();
await A.getByRole('menuitem', { name: 'Just me' }).click();
const mine = await until(async () => /^Alicat: /.test(await A.evaluate(() => navigator.clipboard.readText())), 4000) ? await A.evaluate(() => navigator.clipboard.readText()) : '';
check(/^Alicat: \d+k\/hr · Lv 73 in .* · \+[\d.]+k this session$/.test(mine), '"Just me" is a one-line brag about you', mine);
await A.locator('.xm__ctl').getByRole('button', { name: /Reset/ }).click();
await A.getByRole('button', { name: 'Start new' }).click();
await A.getByRole('button', { name: /Session details/ }).click();
await A.getByRole('button', { name: 'Past sessions' }).click();
check(await until(async () => (await A.locator('.xp-past__li').count()) === 1, 6000), 'a finished session shows in Past sessions', await A.locator('.xp-past').innerText().catch(() => ''));
check(/Today[\s\S]*Bishop leech[\s\S]*\+[\d.]+k/.test(await A.locator('.xp-past__li').first().innerText()), 'with when, where and how much', await A.locator('.xp-past__li').first().innerText().catch(() => ''));
await A.screenshot({ path: '/tmp/shots/m5-past.png' });
await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
