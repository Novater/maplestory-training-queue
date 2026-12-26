/**
 * @fileoverview Screenshots of every main screen, for comparing the look before and after
 * a style change. Builds a real room on the local test server: a host and two players who
 * share EXP from a fake game tab, then captures the overlay in dark and light and the
 * website pages.
 *
 * Run against a fresh server (tools/test/fresh.sh) with three invite codes, the first an
 * admin code:
 *   node tools/test/screens.mjs <output folder> <admin code> <code> <code>
 * Needs the status-bar screenshot in apps/web/test/.screens (it shows player names, so it
 * stays out of the repository, and so do these screenshots).
 */

import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';

import {
  LEVEL_GLYPHS as LEVEL_FONT,
  TEXT_GLYPHS as TEXT_FONT,
} from '../../apps/web/src/lib/exp_glyphs.ts';

const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');

const [outputFolder, hostCode, firstCode, secondCode] = process.argv.slice(2);
const BASE_URL = 'http://localhost:8787';
const STATUS_BAR_SHOT = new URL(
  '../../apps/web/test/.screens/w800_lv72.png',
  import.meta.url,
).pathname;
/** The test server's EXP "minute" (tools/test/run.sh runs it 4× fast). */
const MINUTE_MS = Number(process.env.EXP_MINUTE_MS) || 60_000;
const OVERLAY_SIZE = {width: 380, height: 900};
const SITE_SIZE = {width: 1280, height: 900};

fs.mkdirSync(outputFolder, {recursive: true});
const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const statusBarImage = fs.readFileSync(STATUS_BAR_SHOT).toString('base64');

/** Opens a browser context with the overlay's first-run hints turned off. */
async function newContext(viewport) {
  const context = await browser.newContext({viewport});
  await context.addInitScript(() => {
    localStorage.setItem('tq.lang', 'en');
    localStorage.setItem('tq.hidePopBar', '1');
    localStorage.setItem('tq.lobbyOpen', '1');
  });
  return context;
}

/** Signs in to the overlay with an invite code and sets the IGN. */
async function signedInOverlay(code, ign) {
  const page = await (await newContext(OVERLAY_SIZE)).newPage();
  page.on('dialog', dialog => dialog.accept());
  await page.goto(`${BASE_URL}/overlay?code`);
  await page
    .getByRole('button', {name: 'Have a code or key?'})
    .click({timeout: 4000})
    .catch(() => {});
  await page.getByLabel('Your code').fill(code);
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  const saved = page.getByRole('button', {name: 'I’ve saved it'});
  if (await saved.isVisible({timeout: 2500}).catch(() => false)) {
    await saved.click();
  }
  await page.getByLabel('IGN', {exact: true}).fill(ign);
  await page.getByRole('button', {name: 'Save and start'}).click();
  await page.getByText(/rooms? open/i).waitFor();
  return page;
}

/**
 * Turns the page into a stand-in game window: a canvas with the real status bar whose
 * EXP number goes up by `expPerTick` every 2 seconds, offered as the shared screen.
 */
async function startFakeGame(page, expPerTick) {
  await page.evaluate(
    ({textFont, levelFont, image, step}) => {
      const levelExp = 2295216;
      let exp = 1256;
      const canvas = document.createElement('canvas');
      canvas.width = 800;
      canvas.height = 600;
      const context = canvas.getContext('2d');
      const bar = new Image();
      const drawText = (text, x, alignRight) => {
        const glyphs = [...text].map(character => textFont[character]);
        const width = glyphs.reduce(
          (sum, glyph) => sum + glyph[0].length + 1,
          -1,
        );
        let penX = alignRight ? x - width : x;
        for (const glyph of glyphs) {
          glyph.forEach((row, rowIndex) =>
            [...row].forEach((cell, column) => {
              if (cell === '#')
                context.fillRect(penX + column, 567 + rowIndex, 1, 1);
            }),
          );
          penX += glyph[0].length + 1;
        }
      };
      const draw = () => {
        context.fillStyle = '#334';
        context.fillRect(0, 0, 800, 463);
        context.drawImage(bar, 0, 463);
        for (let y = 103; y <= 115; y++) {
          const pixel = context.getImageData(436, 463 + y, 1, 1).data;
          context.fillStyle = `rgb(${pixel[0]},${pixel[1]},${pixel[2]})`;
          context.fillRect(437, 463 + y, 60, 1);
          context.fillRect(501, 463 + y, 31, 1);
        }
        context.fillStyle = '#fff';
        const orange = context.getImageData(48, 574, 1, 1).data;
        ['7', '2'].forEach((digit, index) => {
          const boxX = index ? 60 : 48;
          context.fillStyle = `rgb(${orange[0]},${orange[1]},${orange[2]})`;
          context.fillRect(boxX, 575, 9, 9);
          context.fillStyle = '#fff';
          levelFont[digit].forEach((row, rowIndex) =>
            [...row].forEach((cell, column) => {
              if (cell === '#')
                context.fillRect(boxX + 1 + column, 576 + rowIndex, 1, 1);
            }),
          );
        });
        const hundredths = Math.floor((exp * 10000) / levelExp);
        drawText(exp.toLocaleString('en-US'), 496, true);
        drawText(
          `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}%`,
          502,
          false,
        );
      };
      bar.onload = () => {
        draw();
        setInterval(() => {
          if (!window.freezeExp) exp += step;
          draw();
        }, 2000);
      };
      bar.src = `data:image/png;base64,${image}`;
      navigator.mediaDevices.getDisplayMedia = async () =>
        canvas.captureStream(4);
    },
    {
      textFont: TEXT_FONT,
      levelFont: LEVEL_FONT,
      image: statusBarImage,
      step: expPerTick,
    },
  );
}

/**
 * Adds the stylesheet named by PREVIEW_CSS, if any, so a proposed look can be captured
 * on the real screens. Added once per page.
 */
async function addPreviewStyles(page) {
  if (!process.env.PREVIEW_CSS || (await page.$('#preview-styles'))) return;
  await page.addStyleTag({
    content: fs.readFileSync(process.env.PREVIEW_CSS, 'utf8'),
  });
  await page.evaluate(() => {
    document.querySelector('style:last-of-type').id = 'preview-styles';
  });
}

/** Saves the overlay panel in both themes as <name>-dark.png and <name>-light.png. */
async function captureOverlay(page, name) {
  await addPreviewStyles(page);
  await page.waitForTimeout(400);
  if (process.env.SAVE_HTML) {
    const html = await page
      .locator('.overlay')
      .first()
      .evaluate(panel => panel.outerHTML);
    fs.writeFileSync(path.join(outputFolder, `${name}.html`), html);
  }
  for (const theme of ['dark', 'light']) {
    await page.evaluate(value => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await page.waitForTimeout(150);
    // A proposed layout (PREVIEW_JS): the script rebuilds part of the page just before
    // each shot, since the app may re-render in between.
    if (process.env.PREVIEW_JS) {
      await page.evaluate(fs.readFileSync(process.env.PREVIEW_JS, 'utf8'));
    }
    await page
      .locator('.overlay')
      .first()
      .screenshot({path: path.join(outputFolder, `${name}-${theme}.png`)});
  }
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
    // Undo the preview so the next steps can use the real page.
    window.previewCleanup?.();
  });
  console.log(`saved ${name}`);
}

/** Saves a website page as <name>.png (the top of the page, at desktop width). */
async function captureSite(page, url, name) {
  await page.goto(`${BASE_URL}${url}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await addPreviewStyles(page);
  await page.waitForTimeout(800);
  if (process.env.SAVE_HTML) {
    const html = await page.evaluate(() => document.body.innerHTML);
    fs.writeFileSync(path.join(outputFolder, `${name}.html`), html);
  }
  await page.screenshot({path: path.join(outputFolder, `${name}.png`)});
  console.log(`saved ${name}`);
}

// Signed out.
const visitor = await (await newContext(OVERLAY_SIZE)).newPage();
await visitor.goto(`${BASE_URL}/overlay`);
await captureOverlay(visitor, 'overlay-signed-out');

// The host: the picker, the new-room dialog and settings.
const host = await signedInOverlay(hostCode, 'Mayahost');
await captureOverlay(host, 'overlay-picker');
await host.getByRole('button', {name: 'New room'}).click();
await captureOverlay(host, 'overlay-new-room');
await host.getByLabel('Room name').fill('Bishop leech');
await host.getByRole('button', {name: 'Open room'}).click();
await host.locator('.here-fold').waitFor({timeout: 8000});

/** A player who joins the room and shares EXP from a fake game. */
async function sharingPlayer(code, ign, expPerTick) {
  const page = await signedInOverlay(code, ign);
  await page
    .locator('.lobby-row-room', {hasText: 'Bishop leech'})
    .getByRole('button', {name: 'Join'})
    .click();
  await page.locator('.here-fold').waitFor({timeout: 8000});
  await startFakeGame(page, expPerTick);
  await page.getByRole('button', {name: /Share my EXP/}).click();
  return page;
}
const alicat = await sharingPlayer(firstCode, 'Alicat', 150);
await sharingPlayer(secondCode, 'Bobcat', 100);
// A minute and a bit for EXP/hr, time to level and the first bars.
await host.waitForTimeout(MINUTE_MS + 15_000);

await captureOverlay(host, 'overlay-room-host');
await host.getByRole('radio', {name: 'Names only'}).click();
await captureOverlay(host, 'overlay-room-names-only');
await host.getByRole('radio', {name: 'Details'}).click();
await host
  .locator('.person-row', {hasText: 'Alicat'})
  .locator('.person-row-name')
  .click();
await captureOverlay(host, 'overlay-player-card');
await host
  .locator('.person-row', {hasText: 'Alicat'})
  .locator('.person-row-name')
  .click();
await host.getByRole('button', {name: /Room/}).first().click();
await captureOverlay(host, 'overlay-room-menu');
await host.keyboard.press('Escape');
await host.getByRole('button', {name: 'Settings'}).click();
await captureOverlay(host, 'overlay-settings');
await host.keyboard.press('Escape');

await captureOverlay(alicat, 'overlay-sharing');
await alicat.getByRole('button', {name: /Details/}).click();
await captureOverlay(alicat, 'overlay-sharing-details');

// The website, as the host (an admin).
const site = await host.context().newPage();
await site.setViewportSize(SITE_SIZE);
await captureSite(site, '/', 'site-home');
await captureSite(site, '/m', 'site-maps');
await captureSite(site, '/p/Alicat', 'site-player');
await captureSite(site, '/admin', 'site-admin');
const loggedOut = await (await newContext(SITE_SIZE)).newPage();
await captureSite(loggedOut, '/', 'site-home-signed-out');

await browser.close();
