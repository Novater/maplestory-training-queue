// Captures the overlay screens for the player and leader guides (EN + VI), with the boxes to mark.
import {createRequire} from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
const [LEAD, ...CODES] = process.argv.slice(2);
const BASE = 'http://localhost:8787';
const OUT = '/home/claude/guide2/shots';
fs.mkdirSync(OUT, {recursive: true});
const b = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const boxes = {en: {}, vi: {}};
async function ctx(lang, w = 380, h = 760) {
  const c = await b.newContext({
    viewport: {width: w, height: h},
    deviceScaleFactor: 2,
  });
  await c.grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: BASE,
  });
  await c.addInitScript(l => {
    localStorage.setItem('tq.lang', l);
    localStorage.setItem('tq.hidePopBar', '1');
    localStorage.setItem('tq.pickedAt', String(Date.now()));
  }, lang);
  return c;
}
/** Overlay signed in with a code; a new account sets its IGN. lang 'vi' reuses the same code (same account) in Vietnamese. */
async function ov(code, ign, guild, lang = 'en') {
  const c = await ctx(lang);
  const o = await c.newPage();
  o.on('dialog', d => d.accept());
  await o.goto(BASE + '/overlay');
  await o
    .locator('button.linkish')
    .click({timeout: 4000})
    .catch(() => {});
  await o.locator('input').first().fill(code);
  await o.locator('form.signin button[type=submit]').click();
  if (ign) {
    const save = o.getByRole('button', {name: 'I’ve saved it'});
    if (await save.isVisible({timeout: 2500}).catch(() => false))
      await save.click();
    await o.getByLabel('IGN', {exact: true}).fill(ign);
    if (guild)
      await o
        .getByLabel('Guild (optional)')
        .fill(guild)
        .catch(() => {});
    await o.getByRole('button', {name: 'Save and find a queue'}).click();
  }
  await o.waitForTimeout(1500);
  return o;
}
const bb = async loc =>
  loc
    .first()
    .boundingBox()
    .catch(() => null);
const key = k => new RegExp(': ' + k + '\\)');
async function both(name, pages, prep, measure, opts = {}) {
  for (const l of ['en', 'vi']) {
    const pg = pages[l];
    if (prep) await prep(pg, l);
    await pg.waitForTimeout(600);
    if (opts.el)
      await pg.locator(opts.el).screenshot({path: `${OUT}/${name}-${l}.png`});
    else await pg.screenshot({path: `${OUT}/${name}-${l}.png`});
    boxes[l][name] = measure ? await measure(pg) : [];
    if (opts.after) await opts.after(pg, l);
  }
}
const wait = ms => new Promise(r => setTimeout(r, ms));

// ---------- leader: open a queue ----------
const L = await ov(LEAD, 'TofuDew', 'Dewdrop');
const LV = await ov(LEAD, null, null, 'vi');
const P = {en: L, vi: LV};
await both(
  'newqueue',
  P,
  async pg => {
    await pg.locator('button', {hasText: /New queue|Hàng chờ mới/i}).click();
    await pg.locator('.dlg select').nth(1).selectOption('7');
    await pg.locator('.dlg .radio-row').nth(1).click(); // in the party, not in a spot
  },
  async pg => [
    await bb(pg.locator('.dlg select').nth(0)),
    await bb(pg.locator('.dlg select').nth(1)),
    await bb(pg.locator('.dlg .radio-row').nth(1)),
    await bb(pg.locator('.dlg .radio-row').nth(3)),
    await bb(pg.locator('.dlg__actions button').last()),
  ],
  {
    after: async (pg, l) => {
      if (l === 'vi') await pg.locator('.dlg__actions button').first().click();
    },
  },
);
await L.locator('.dlg .radio-row').nth(3).click(); // hand calling, so the screenshots stay put
await L.locator('.dlg__actions button').last().click();
await L.getByText('Waiting line', {exact: true}).first().waitFor();
await LV.reload();
await LV.waitForTimeout(2000);

// ---------- players join ----------
const names = [
  ['Mochiko', 'Mapleleaf', 'Octo'],
  ['Kitsuneko', null, 'Duskmander'],
  ['Pengu', 'Snailhaven', 'Octo'],
  ['Lumen', null, 'Octo'],
];
for (let i = 0; i < names.length; i++) {
  const p = await ov(CODES[i], names[i][0], names[i][1]);
  await p.getByLabel('Search map, channel or leader').fill('7');
  await p
    .locator('.r', {hasText: 'Ch 7'})
    .getByRole('button', {name: /^Join/})
    .first()
    .click();
  await p.getByRole('button', {name: names[i][2], exact: true}).click();
  await p.waitForTimeout(700);
}
// Sakuraa, added by hand, wants Octo
await L.getByRole('button', {name: /Add player/}).click();
await L.getByLabel('IGN', {exact: true}).fill('Sakuraa');
await L.locator('.dlg select')
  .last()
  .selectOption({label: 'Octo'})
  .catch(() => {});
await L.locator('.dlg__actions button').last().click();
await L.waitForTimeout(600);
// Call and seat Mochiko (Octo 1) and Kitsuneko (Duskmander 1)
for (const _ of [0, 1]) {
  await L.locator('button.call-next').click();
  await L.waitForTimeout(700);
  await L.mouse.click(5, 5);
  await L.keyboard.press('s');
  await L.waitForTimeout(700);
}
await L.locator('.r', {hasText: 'Mochiko'}).locator('.r__time').click();
await L.getByRole('button', {name: /^1h$/i}).first().click();
await L.waitForTimeout(500);
await L.mouse.click(5, 5);
await wait(5500);

// ---------- leader: party, open spots, line ----------
await both('leader', P, null, async pg => {
  const row = pg.locator('.r', {hasText: 'Mochiko'});
  return [
    await bb(row.locator('.copyname')),
    await bb(pg.locator('.r', {hasText: 'Kitsuneko'}).locator('.ovdot')),
    await bb(row.locator('.r__time')),
    await bb(row.locator('.ib').nth(0)),
    await bb(row.locator('.ib').nth(1)),
    await bb(row.locator('.ib').nth(2)),
  ];
});
for (const l of ['en', 'vi']) {
  const pg = P[l];
  const call = pg
    .locator('.r--free')
    .filter({has: pg.locator('.call-btn')})
    .first();
  const ping = pg
    .locator('.r--free')
    .filter({hasNot: pg.locator('.call-btn')})
    .first();
  boxes[l].open = [
    await bb(call.locator('.okb')),
    await bb(call.locator('.call-btn')),
    await bb(ping.locator('button.b--you')),
    await bb(call.locator('.ib')),
  ];
}
await both(
  'line',
  P,
  async pg => {
    await pg.locator('.list-row', {hasText: 'Lumen'}).hover();
    await pg
      .locator('.list-row', {hasText: 'Lumen'})
      .locator('.ib--more')
      .click();
  },
  async pg => [
    await bb(pg.locator('button.call-next')),
    await bb(pg.locator('.list-row .grip')),
    await bb(pg.locator('.list-row', {hasText: 'Sakuraa'}).locator('.ovdot')),
    await bb(pg.locator('.list-row', {hasText: 'Lumen'}).locator('.ib--more')),
    await bb(pg.locator('button', {hasText: key('A')})),
  ],
  {
    after: async pg => {
      await pg
        .locator('.list-row', {hasText: 'Lumen'})
        .locator('.ib--more')
        .click();
      await pg.mouse.move(2, 2);
    },
  },
);
await both(
  'openmenu',
  P,
  async pg => {
    await pg.locator('.r--free').first().locator('.ib').click();
  },
  async pg => [
    await bb(pg.locator('.r--free').first().locator('.ib')),
    await bb(pg.locator('.row-menu button').nth(0)),
    await bb(pg.locator('.row-menu button').nth(1)),
  ],
  {
    after: async pg => {
      await pg.locator('.r--free').first().locator('.ib').click();
    },
  },
);

// ---------- player: join, wait, fill ping ----------
const PL = await ov(CODES[4], 'Lunaria', null);
const PLV = await ov(CODES[4], null, null, 'vi');
const Q = {en: PL, vi: PLV};
await both(
  'pjoin',
  Q,
  async pg => {
    await pg.locator('.ov__body input').first().fill('7');
    await pg
      .locator('.r', {hasText: /Ch 7|Kênh 7/})
      .locator('button')
      .filter({hasText: /^(Join|Vào)/i})
      .first()
      .click();
    await pg.waitForTimeout(400);
  },
  async pg => {
    const row = pg.locator('.r', {hasText: /Ch 7|Kênh 7/});
    return [
      await bb(pg.locator('.ov__body input').first()),
      await bb(row.locator('.ib').first()),
      await bb(row.locator('button').filter({hasText: /^(Join|Vào)/i})),
      await bb(pg.locator('.want-pick').first()),
    ];
  },
  {
    after: async (pg, l) => {
      if (l === 'vi') {
        await Q.en
          .locator('.want-pick button')
          .filter({hasText: /^Any spot$/i})
          .click();
        await pg.waitForTimeout(800);
        await pg.reload();
        await pg.waitForTimeout(2500);
      }
    },
  },
);
await PL.waitForTimeout(1200);
await both(
  'pline',
  Q,
  async pg => {
    await pg.waitForTimeout(800);
  },
  async pg => [
    await bb(pg.locator('.pos-big')),
    await bb(pg.locator('.want-mini')),
    await bb(pg.locator('.pos-big').locator('..').locator('button')),
    await bb(pg.locator('.ov__sec').first()),
  ],
);
// fill ping for Duskmander 2 (nobody wants it)
await L.locator('.r--free', {hasText: 'Duskmander spot 2'})
  .locator('.ib')
  .click();
await L.locator('.row-menu button')
  .filter({hasText: /Ping for fill/})
  .click();
await L.waitForTimeout(600);
if (
  await L.locator('.dlg')
    .isVisible()
    .catch(() => false)
)
  await L.locator('.dlg__actions button').last().click();
await L.waitForTimeout(1500);
await both('pfill', Q, null, async pg => [
  await bb(pg.locator('.banner--fill')),
  await bb(pg.locator('.banner--fill button').first()),
]);
await L.locator('button', {hasText: /^Cancel$/})
  .first()
  .click()
  .catch(() => {});
await L.waitForTimeout(800);

// ---------- leader: someone called ----------
await L.locator('button.call-next').click(); // Pengu → Octo 2
await wait(6000);
await both('called', P, null, async pg => {
  const cal = pg.locator('.called').first();
  return [
    await bb(cal.locator('.wi')),
    await bb(cal.locator('.mono')),
    await bb(cal.locator('button', {hasText: key('S')})),
    await bb(cal.locator('button', {hasText: key('X')})),
  ];
});

await both(
  'add',
  P,
  async pg => {
    await pg.locator('button', {hasText: key('A')}).click();
    await pg.locator('.dlg input').first().fill('Lu');
  },
  async pg => {
    const a = await bb(pg.locator('.pick').first());
    const b2 = await bb(pg.locator('.pick').nth(1));
    return [
      await bb(pg.locator('.dlg input').first()),
      a && b2
        ? {x: a.x, y: a.y, width: a.width, height: b2.y + b2.height - a.y}
        : a,
      await bb(pg.locator('.dlg select').last()),
    ];
  },
  {after: async pg => pg.locator('.dlg__actions button').first().click()},
);

await both(
  'settings',
  P,
  async pg => {
    await pg.locator('.ov__bar .ib').last().click();
  },
  async pg => [
    await bb(pg.locator('.dlg select').nth(0)),
    await bb(pg.locator('.dlg select').nth(1)),
    await bb(
      pg
        .locator('.dlg label.radio-row')
        .filter({hasText: /Auto-seat|Tự động xếp/}),
    ),
  ],
  {after: async pg => pg.locator('.dlg__actions button').last().click()},
);
await both('bar', P, null, async pg => [
  await bb(pg.locator('.ov__bar .ib').nth(0)),
  await bb(pg.locator('.ov__bar .ib').last()),
]);
await both(
  'mini',
  P,
  async pg => {
    await pg.locator('.ov__bar .ib').nth(0).click();
    await pg.waitForTimeout(400);
  },
  null,
  {el: '.ov'},
);
for (const pg of [L, LV]) {
  await pg.locator('.ov__bar .ib').nth(0).click();
  await pg.waitForTimeout(300);
}

// ---------- player: called, in the party ----------
await L.locator('.called')
  .first()
  .locator('button', {hasText: key('S')})
  .click(); // seat Pengu
await L.waitForTimeout(800);
for (const n of ['Lumen', 'Sakuraa']) {
  await L.locator('.list-row', {hasText: n}).hover();
  await L.locator('.list-row', {hasText: n}).locator('.ib--more').click();
  await L.locator('.row-menu button')
    .filter({hasText: /Remove from line/})
    .click();
  await wait(6000);
}
await L.locator('button.call-next').click(); // Lunaria → a Duskmander spot
await wait(6500);
await both('pcalled', Q, null, async pg => [
  await bb(pg.locator('.banner--you .cd')),
  await bb(
    pg.locator('.banner--you button').filter({hasText: /On my way|Đang tới/}),
  ),
  await bb(pg.locator('.banner--you > button').last()),
]);
await PL.locator('.banner--you button')
  .filter({hasText: /On my way/})
  .click(); // auto-seat: in right away
await wait(6500);
await both('pparty', Q, null, async pg => [
  await bb(
    pg
      .locator('button')
      .filter({hasText: /I’m done|Tôi xong/})
      .first(),
  ),
  await bb(pg.locator('.r', {hasText: 'Lunaria'}).first()),
]);
await both(
  'psettings',
  Q,
  async pg => {
    await pg.locator('.ov__bar .ib').last().click();
  },
  async pg => [await bb(pg.locator('.dlg select').nth(0))],
  {after: async pg => pg.locator('.dlg__actions button').last().click()},
);
await both(
  'pmini',
  Q,
  async pg => {
    await pg.locator('.ov__bar .ib').nth(0).click();
    await pg.waitForTimeout(400);
  },
  null,
  {el: '.ov'},
);
for (const l of ['en', 'vi']) {
  const c = await ctx(l, 900, 600);
  const pg = await c.newPage();
  await pg.goto(BASE + '/');
  await pg.waitForTimeout(1500);
  await pg.screenshot({path: `${OUT}/psignin-${l}.png`});
  boxes[l].psignin = [
    await bb(pg.locator('input').first()),
    await bb(pg.locator('button[type=submit]').first()),
    await bb(
      pg
        .locator('a, button')
        .filter({hasText: /Discord/})
        .first(),
    ),
  ];
}

// ---------- leaders section and a row's ⋯ ----------
const krow = () =>
  L.locator('.r:not(.r--leader)', {hasText: 'Kitsuneko'}).first();
await both(
  'more',
  P,
  async pg => {
    await pg
      .locator('.r:not(.r--leader)', {hasText: 'Kitsuneko'})
      .first()
      .locator('.ib')
      .last()
      .click();
  },
  async pg => {
    const row = pg
      .locator('.r:not(.r--leader)', {hasText: 'Kitsuneko'})
      .first();
    return [
      await bb(row.locator('.ib').last()),
      await bb(pg.locator('.row-menu button').nth(0)),
      await bb(pg.locator('.row-menu button').nth(1)),
      await bb(pg.locator('.row-menu button').nth(2)),
    ];
  },
  {
    after: async pg => {
      await pg
        .locator('.r:not(.r--leader)', {hasText: 'Kitsuneko'})
        .first()
        .locator('.ib')
        .last()
        .click({force: true, timeout: 3000})
        .catch(() => {});
    },
  },
);
const mrow = () =>
  L.locator('.r:not(.r--leader)', {hasText: 'Mochiko'}).first();
await mrow().locator('.ib').last().click();
await L.locator('.row-menu button')
  .filter({hasText: /^Co-leader$/})
  .click();
await L.waitForTimeout(800);
await mrow().locator('.ib').last().click();
await L.locator('.row-menu button')
  .filter({hasText: /^Off spot$/})
  .click();
await wait(1800);
await both('leaders', P, null, async pg => {
  const r = pg.locator('.r--leader', {hasText: 'Mochiko'});
  return [
    await bb(pg.locator('.ov__sec--leaders')),
    await bb(r.locator('select')),
    await bb(r.locator('button.b--out').first()),
  ];
});
for (const l of ['en', 'vi']) {
  const W = await P[l].context().newPage();
  await W.setViewportSize({width: 900, height: 560});
  await W.goto(BASE + '/');
  await W.waitForTimeout(1500);
  await W.screenshot({path: `${OUT}/home-${l}.png`});
  boxes[l].home = [
    await bb(
      W.locator('.appbar a, .appbar button').filter({hasText: /overlay/i}),
    ),
  ];
}
fs.writeFileSync(`${OUT}/boxes.json`, JSON.stringify(boxes, null, 1));
await b.close();
console.log('captured');
