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
  await o.goto(BASE + '/overlay');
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
await H.locator('.room-strip').waitFor({ timeout: 8000 });

async function joiner(code, ign, step) {
  const P = await ov(await newCtx(), code, ign);
  await P.locator('.r--room', { hasText: 'Bishop leech' }).getByRole('button', { name: 'Join' }).click();
  await P.locator('.room-strip').waitFor({ timeout: 8000 });
  await game(P, step);
  await P.getByRole('button', { name: 'Share my EXP', exact: true }).click();
  await P.locator('.xp-found').waitFor({ timeout: 20000 }).catch(() => {});
  return P;
}
const A = await joiner(AC, 'Alicat', 150);   // 270k/hr
const B = await joiner(BC, 'Bobcat', 100);   // 180k/hr
check(await H.locator('.mt').isVisible(), 'the room’s people list is the meter');
check(!(await H.getByText('Inside', { exact: true }).count()), 'with no "Inside" heading');
await H.waitForTimeout(75_000); // a minute for EXP/hr and the first bars

const rows = H.locator('.mt-row');
const txt = async () => (await rows.allInnerTexts()).join(' | ');
check(await until(async () => /^1\s*Alicat/.test((await rows.nth(0).innerText()).trim())), 'ranked by EXP/hr: the faster player is 1st', await txt());
check(/2\s*Bobcat/.test(await rows.nth(1).innerText()), 'the slower one 2nd', await txt());
const w0 = await rows.nth(0).locator('.mt-fill').evaluate((e) => e.style.width);
const w1 = parseInt(await rows.nth(1).locator('.mt-fill').evaluate((e) => e.style.width));
check(w0 === '100%' && w1 > 45 && w1 < 85, 'bars are against the top person (about 2/3 for 180k vs 270k)', `${w0} ${w1}%`);
check(/\+[\d.]+k[\s\S]*k\/hr/.test(await rows.nth(0).innerText()) && !/%/.test(await rows.nth(0).innerText()), 'each row has EXP and EXP/hr (no share %)', await rows.nth(0).innerText());
check(/Mayahost \(you\)/.test(await txt()) && /not sharing/.test(await rows.last().innerText()), 'people not sharing go last', await txt());
await H.screenshot({ path: '/tmp/shots/m1-meter.png' });
// It refreshes by itself: no clicks, the EXP column keeps moving (watched on the host and a member).
const v0 = await rows.nth(0).locator('.mt-v').innerText();
const bv0 = await B.locator('.mt-row').first().locator('.mt-v').innerText();
await H.waitForTimeout(8000);
check((await rows.nth(0).locator('.mt-v').innerText()) !== v0, 'the meter updates by itself (host)', `${v0} → ${await rows.nth(0).locator('.mt-v').innerText()}`);
check((await B.locator('.mt-row').first().locator('.mt-v').innerText()) !== bv0, 'the meter updates by itself (member)', `${bv0} → ${await B.locator('.mt-row').first().locator('.mt-v').innerText()}`);

// Segments and modes
await H.locator('.mt-tabs').getByRole('button', { name: '15m' }).click();
check(/15m/.test(await H.locator('.mt-foot').innerText()), 'the 15m segment', await H.locator('.mt-foot').innerText());
await H.locator('.mt-tabs').getByRole('button', { name: 'Today' }).click();
check(await until(async () => /Alicat/.test(await rows.nth(0).innerText())), 'Today still ranks (finished sessions plus this one)', await txt());
await H.locator('.mt-tabs').getByRole('button', { name: 'Session' }).click();
await H.locator('.mt-mode').selectOption('ttl');
check(/Soonest first/.test(await H.locator('.mt-foot').innerText()) && /Lv 72/.test(await txt()) && /\d+%/.test(await txt()), 'Time to level mode (with % into the level)', await txt());
check(!(await H.locator('.mt-tabs').count()), 'Time to level needs no segment');
await H.locator('.mt-mode').selectOption('deaths');
check(/0 ✕/.test(await txt()), 'Deaths mode', await txt());
await H.locator('.mt-mode').selectOption('rate');

// Copy for chat
await H.getByRole('button', { name: '⧉ Copy' }).click();
const line = await H.locator('.mt-chat').innerText();
check(/^\[Maya's House\] Bishop leech EXP\/hr: 1\. Alicat \d+k 2\. Bobcat \d+k$/.test(line), 'Copy for chat makes one ranked line', line);
check(line.length <= 100, 'short enough for one chat line', String(line.length));
check(!(await H.getByRole('radio', { name: 'Just me' }).count()), '"Just me" isn’t offered when you aren’t sharing EXP');
await H.screenshot({ path: '/tmp/shots/m2-copy.png' });
await H.locator('.mt-pop').getByRole('button', { name: 'Copy', exact: true }).click();
check(await until(async () => /Copied\. In game: Enter, Ctrl\+V, Enter/.test(await H.locator('body').innerText()), 4000), 'then tells you how to paste it in game');
check((await H.evaluate(() => navigator.clipboard.readText())) === line, 'and the line is on the clipboard');

// A player's card
await rows.nth(1).locator('.mt-nm').click();
check(await until(async () => (await H.locator('.mt-card .xgraph').count()) === 1, 6000), 'tapping a name shows their card with their per-minute graph');
check(/this session/.test(await H.locator('.mt-card').innerText()), 'and their session numbers', await H.locator('.mt-card').innerText());
await H.screenshot({ path: '/tmp/shots/m3-card.png' });
await rows.nth(1).locator('.mt-nm').click();

// The host's menu is still there
await rows.filter({ hasText: 'Bobcat' }).getByRole('button', { name: 'More for Bobcat' }).click();
check(await H.getByRole('button', { name: 'Make host' }).isVisible(), 'the host still has ⋯ for each person');
await H.getByRole('button', { name: 'More for Bobcat' }).click();

// Collapsed: ranked like the meter
await H.getByRole('button', { name: 'Collapse overlay' }).click();
await H.locator('.mt-mini').first().waitFor({ timeout: 5000 }).catch(() => {});
check(/Alicat/.test(await H.locator('.mt-mini').first().innerText()) && /Session ▾/.test(await H.locator('.mg__h').innerText()), 'collapsed rows rank like the meter, segment one tap away', await H.locator('.mg').innerText().catch(() => ''));
await H.screenshot({ path: '/tmp/shots/m4-collapsed.png' });
await H.getByRole('button', { name: 'Expand overlay' }).click();

// Members see the meter too, and past sessions are kept
check(await until(async () => /1\s*Alicat/.test(await B.locator('.mt-row').first().innerText())), 'members see the same meter', await B.locator('.mt').innerText().catch(() => ''));
await A.getByRole('button', { name: '⧉ Copy' }).click();
await A.getByRole('radio', { name: 'Just me' }).check();
check(/^Alicat: \d+k\/hr · Lv 73 in .* · \+[\d.]+k this session$/.test(await A.locator('.mt-chat').innerText()), '"Just me" is a one-line brag about you', await A.locator('.mt-chat').innerText());
await A.locator('.mt-pop').getByRole('button', { name: 'Cancel' }).click();
await A.locator('.xm__ctl').getByRole('button', { name: /Reset/ }).click();
await A.getByRole('button', { name: 'Start new' }).click();
await A.getByRole('button', { name: /Your session/ }).click();
await A.getByRole('button', { name: 'Past sessions' }).click();
check(await until(async () => (await A.locator('.xp-past__li').count()) === 1, 6000), 'a finished session shows in Past sessions', await A.locator('.xp-past').innerText().catch(() => ''));
check(/Today[\s\S]*Bishop leech[\s\S]*\+[\d.]+k/.test(await A.locator('.xp-past__li').first().innerText()), 'with when, where and how much', await A.locator('.xp-past__li').first().innerText().catch(() => ''));
await A.screenshot({ path: '/tmp/shots/m5-past.png' });
await H.locator('.mt-tabs').getByRole('button', { name: 'Today' }).click();
await H.waitForTimeout(1500);
check(/Alicat/.test(await txt()), 'Today adds the finished session', await txt());

await b.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
