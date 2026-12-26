// The picture Discord (and others) show for a report link: partyquest.gg/og/s/<id>.png, 800×420
// (laid out on a 1200×630 grid and scaled by S, so it's quick to draw and compress).
// Drawn here pixel by pixel (no browser in a Worker) with fonts baked by tools/og/make_font.py,
// and encoded as a PNG. Report pages get the matching <meta> tags so the link unfurls.

import {partyPage} from './party';
import {parseTier} from '@tq/protocol';
import type {Env} from './env';
import {FONT_DATA, FONT_META} from './og_font';
import {sessionReport} from './sessions';

const SCALE = 2 / 3;
const WIDTH = 800,
  HEIGHT = 420;
/** Layout units (1200×630) to pixels. */
const scaled = (n: number) => Math.round(n * SCALE);
type Rgb = [number, number, number];
const rgbFromHex = (h: string): Rgb => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];
const COLORS = {
  bg: rgbFromHex('#11161d'),
  tile: rgbFromHex('#1a2029'),
  line: rgbFromHex('#2a313b'),
  txt: rgbFromHex('#f4efe6'),
  txt2: rgbFromHex('#c9ced5'),
  mut: rgbFromHex('#9aa3ae'),
  gold: rgbFromHex('#ffd400'),
  grey: rgbFromHex('#6b7685'),
  low: rgbFromHex('#3d4550'),
  glow: rgbFromHex('#ff8a1c'),
};
const PARSE: Record<ReturnType<typeof parseTier>, Rgb> = {
  gold: rgbFromHex('#e5cc80'),
  pink: rgbFromHex('#e268a8'),
  orange: rgbFromHex('#ff8000'),
  purple: rgbFromHex('#a335ee'),
  blue: rgbFromHex('#0070dd'),
  green: rgbFromHex('#1eff00'),
  grey: rgbFromHex('#9d9d9d'),
};

// ---------- fonts ----------

interface Glyph {
  w: number;
  h: number;
  x: number;
  y: number;
  adv: number;
  off: number;
}
let fonts: Record<string, {size: number; g: Map<number, Glyph>}> | null = null;
let alpha: Uint8Array | null = null;
async function loadFonts() {
  if (fonts && alpha) return;
  const fontBytes = Uint8Array.from(atob(FONT_DATA), c => c.charCodeAt(0));
  alpha = new Uint8Array(
    await new Response(
      new Blob([fontBytes])
        .stream()
        .pipeThrough(new DecompressionStream('deflate')),
    ).arrayBuffer(),
  );
  fonts = Object.fromEntries(
    Object.entries(FONT_META).map(([name, meta]) => [
      name,
      {
        size: meta.size,
        g: new Map(
          meta.g.map(([c, w, h, x, y, advance, off]) => [
            c,
            {w, h, x, y, adv: advance, off},
          ]),
        ),
      },
    ]),
  );
}

// ---------- a tiny canvas ----------

let backdrop: Uint8Array | null = null;
const TILE_X = 64,
  TILE_Y = 336;

/** Reused between cards (one isolate draws one card at a time). */
const PX = new Uint8Array(WIDTH * HEIGHT * 3),
  RAW = new Uint8Array((WIDTH * 3 + 1) * HEIGHT);

class Canvas {
  px = PX;
  fill(c: Rgb) {
    for (let i = 0; i < this.px.length; i += 3) {
      this.px[i] = c[0];
      this.px[i + 1] = c[1];
      this.px[i + 2] = c[2];
    }
  }
  blend(x: number, y: number, color: Rgb, opacity: number) {
    if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT || opacity <= 0) return;
    const i = (y * WIDTH + x) * 3;
    if (opacity >= 1) {
      this.px[i] = color[0];
      this.px[i + 1] = color[1];
      this.px[i + 2] = color[2];
      return;
    }
    this.px[i] += (color[0] - this.px[i]) * opacity;
    this.px[i + 1] += (color[1] - this.px[i + 1]) * opacity;
    this.px[i + 2] += (color[2] - this.px[i + 2]) * opacity;
  }
  rect(left: number, top: number, width: number, height: number, c: Rgb) {
    const x = scaled(left),
      y = scaled(top),
      w = Math.max(1, scaled(left + width) - x),
      h = scaled(top + height) - y;
    for (let j = Math.max(0, y); j < Math.min(HEIGHT, y + h); j++)
      for (let i = Math.max(0, x); i < Math.min(WIDTH, x + w); i++)
        this.blend(i, j, c, 1);
  }
  /** A rounded rectangle with soft (antialiased) corners. */
  round(
    left: number,
    top: number,
    width: number,
    height: number,
    radius: number,
    color: Rgb,
    opacity = 1,
  ) {
    const x = scaled(left),
      y = scaled(top),
      pixelWidth = scaled(left + width) - x,
      h = scaled(top + height) - y,
      r = radius * SCALE;
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + pixelWidth; i++) {
        const dx = Math.max(x + r - i - 0.5, 0, i + 0.5 - (x + pixelWidth - r)),
          dy = Math.max(y + r - j - 0.5, 0, j + 0.5 - (y + h - r));
        const d = Math.hypot(dx, dy) - r;
        this.blend(i, j, color, opacity * Math.max(0, Math.min(1, 0.5 - d)));
      }
  }
  /** The background with a soft orange light in the top right, like the website's: drawn once, then copied. */
  backdrop() {
    if (!backdrop) {
      this.fill(COLORS.bg);
      const centerX = WIDTH - scaled(80),
        centerY = -scaled(60),
        radius = scaled(640);
      for (let j = 0; j < scaled(520); j++)
        for (let i = WIDTH - scaled(760); i < WIDTH; i++) {
          const t = 1 - Math.hypot(i - centerX, j - centerY) / radius;
          if (t > 0) this.blend(i, j, COLORS.glow, 0.2 * t * t);
        }
      for (let i = 0; i < 4; i++) {
        const tileX = TILE_X + (i % 2) * 336,
          tileY = TILE_Y + Math.floor(i / 2) * 118;
        this.round(tileX, tileY, 320, 104, 14, COLORS.line);
        this.round(tileX + 1, tileY + 1, 318, 102, 13, COLORS.tile);
      }
      backdrop = this.px.slice();
    } else this.px.set(backdrop);
  }
  width(font: string, s: string) {
    const f = fonts![font];
    let w = 0;
    for (const character of s)
      w += f.g.get(character.codePointAt(0)!)?.adv ?? f.size * 0.3;
    return w / SCALE;
  }
  /** Text from x along a baseline; returns the x after it. */
  text(font: string, text: string, left: number, lbase: number, color: Rgb) {
    const loadedFont = fonts![font];
    let penX = scaled(left);
    const base = scaled(lbase);
    for (const character of text) {
      const glyph = loadedFont.g.get(character.codePointAt(0)!);
      if (!glyph) {
        penX += Math.round(loadedFont.size * 0.3);
        continue;
      }
      for (let j = 0; j < glyph.h; j++)
        for (let i = 0; i < glyph.w; i++) {
          const a = alpha![glyph.off + j * glyph.w + i];
          if (a)
            this.blend(penX + glyph.x + i, base + glyph.y + j, color, a / 255);
        }
      penX += glyph.adv;
    }
    return penX / SCALE;
  }
  /** Shorten with … until it fits. */
  fit(font: string, s: string, max: number) {
    if (this.width(font, s) <= max) return s;
    let t = s;
    while (t.length > 1 && this.width(font, `${t}…`) > max) t = t.slice(0, -1);
    return `${t.trimEnd()}…`;
  }
  async png(): Promise<Uint8Array> {
    const raw = RAW;
    // Filter "Sub" (each byte minus the one to its left): flat areas become zeros, which compress fast.
    const px = this.px,
      row = WIDTH * 3;
    for (let y = 0; y < HEIGHT; y++) {
      const o = y * (row + 1),
        sourceIndex = y * row;
      raw[o] = 1;
      raw[o + 1] = px[sourceIndex];
      raw[o + 2] = px[sourceIndex + 1];
      raw[o + 3] = px[sourceIndex + 2];
      for (let i = 3; i < row; i++)
        raw[o + 1 + i] = px[sourceIndex + i] - px[sourceIndex + i - 3];
    }
    const idat = new Uint8Array(
      await new Response(
        new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate')),
      ).arrayBuffer(),
    );
    const ihdr = new Uint8Array(13);
    const headerView = new DataView(ihdr.buffer);
    headerView.setUint32(0, WIDTH);
    headerView.setUint32(4, HEIGHT);
    ihdr[8] = 8;
    ihdr[9] = 2; // 8-bit RGB
    return concat([
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', ihdr),
      chunk('IDAT', idat),
      chunk('IEND', new Uint8Array()),
    ]);
  }
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b: Uint8Array) {
  let c = 0xffffffff;
  for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

// ---------- the card ----------

const fmtExp = (n: number) =>
  n >= 1e6
    ? `${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M`
    : n >= 1e3
      ? `${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1)}k`
      : String(Math.round(n));
const minutesLabel = (m: number) =>
  m < 60
    ? `${m}m`
    : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;

type Report = NonNullable<Awaited<ReturnType<typeof sessionReport>>>;

/** The facts the card and the link preview share. */
function facts(report: Report) {
  const mins = Math.max(1, Math.round(report.act / 60_000));
  const level =
    report.fromLv === report.toLv
      ? `Lv ${report.toLv}`
      : `Lv ${report.fromLv} to ${report.toLv}`;
  const d = new Date(report.startedAt);
  const date = `${'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[d.getUTCMonth()]} ${d.getUTCDate()}`;
  const ms = report.maps ?? [];
  const where =
    ms.length > 1 ? `${ms.length} maps` : report.mapName || report.place || '';
  return {mins, lv: level, date, where, ign: report.ign ?? 'Someone'};
}

async function drawCard(report: Report, id: string) {
  await loadFonts();
  const canvas = new Canvas();
  canvas.backdrop();
  const cardFacts = facts(report);
  const left = 64,
    columnWidth = 660;
  // Brand
  const x = canvas.text('t', 'partyquest', left, 92, COLORS.txt);
  canvas.text('t', '.gg', x, 92, COLORS.gold);
  // Title and where
  canvas.text(
    'h',
    canvas.fit('h', `${cardFacts.ign}’s session`, columnWidth),
    left,
    180,
    COLORS.txt,
  );
  if (cardFacts.where) {
    const fitsLarge = canvas.width('h', cardFacts.where) <= columnWidth;
    canvas.text(
      fitsLarge ? 'h' : 'num',
      canvas.fit(fitsLarge ? 'h' : 'num', cardFacts.where, columnWidth),
      left,
      248,
      COLORS.gold,
    );
  }
  canvas.text(
    's',
    `${cardFacts.lv} · ${minutesLabel(cardFacts.mins)} · ${cardFacts.date}`,
    left,
    cardFacts.where ? 296 : 240,
    COLORS.mut,
  );
  // Four tiles
  const minuteRates =
    report.rec.mn.length > 1 ? report.rec.mn.slice(0, -1) : report.rec.mn;
  const best10 = Math.max(0, ...(report.maps ?? []).map(m => m.best ?? 0));
  const tiles: Array<[string, string]> = [
    ['EXP gained', `+${fmtExp(report.g)}`],
    ['Average EXP/hr', report.avg ? fmtExp(report.avg) : '–'],
    ['Best 10 minutes', best10 ? fmtExp(best10) : '–'],
    [
      report.toLv > report.fromLv ? 'Levels' : 'Level progress',
      report.toLv > report.fromLv
        ? `+${report.toLv - report.fromLv}`
        : `${report.gainedPct.toFixed(1)}%`,
    ],
  ];
  tiles.forEach(([k, v], i) => {
    const tileX = TILE_X + (i % 2) * 336,
      tileY = TILE_Y + Math.floor(i / 2) * 118; // the boxes are in the backdrop
    canvas.text('s', k, tileX + 20, tileY + 36, COLORS.mut);
    canvas.text('num', v, tileX + 20, tileY + 86, COLORS.txt);
  });
  // Right: the parse (one map), or each map's parse (several), the minute bars, the link
  const rightX = 800,
    rightWidth = 1200 - 64 - rightX; // layout units (the card is laid out 1200 wide)
  const maps = report.maps ?? [];
  const percentile = maps.length > 1 ? null : (report.parse?.p ?? null);
  const rowsShown =
    maps.length > 1 ? maps.filter(m => m.parse?.p != null).slice(0, 3) : [];
  if (maps.length > 1) {
    const list = rowsShown.length ? rowsShown : maps.slice(0, 3);
    list.forEach((mapEntry, i) => {
      const y = 150 + i * 86;
      const mapPercentile = mapEntry.parse?.p ?? null;
      const label = mapPercentile === null ? '–' : String(mapPercentile);
      const labelWidth = canvas.width('num', label);
      canvas.text(
        'num',
        label,
        rightX + rightWidth - labelWidth,
        y + 30,
        mapPercentile === null ? COLORS.mut : PARSE[parseTier(mapPercentile)],
      );
      canvas.text(
        's',
        canvas.fit('s', mapEntry.name, rightWidth - labelWidth - 16),
        rightX,
        y,
        COLORS.txt,
      );
      canvas.text(
        's',
        mapEntry.best !== null
          ? `${fmtExp(mapEntry.best)}/hr · ${minutesLabel(mapEntry.mins)}`
          : minutesLabel(mapEntry.mins),
        rightX,
        y + 32,
        COLORS.mut,
      );
    });
    const more = maps.length - list.length;
    if (more > 0)
      canvas.text(
        's',
        `+${more} more map${more === 1 ? '' : 's'}`,
        rightX,
        150 + list.length * 86,
        COLORS.mut,
      );
  }
  if (percentile !== null) {
    const col = PARSE[parseTier(percentile)];
    const wnum = canvas.width('big', String(percentile));
    canvas.text(
      'big',
      String(percentile),
      rightX + rightWidth - wnum,
      196,
      col,
    );
    canvas.text(
      't',
      'parse',
      rightX + rightWidth - canvas.width('t', 'parse'),
      238,
      COLORS.txt2,
    );
    const subtitle = `best 10 min · ${report.parse!.n + 1} on this map`;
    canvas.text(
      's',
      subtitle,
      rightX + rightWidth - canvas.width('s', subtitle),
      272,
      COLORS.mut,
    );
  }
  // Minute bars: gold above the average, grey below, dark grey under half.
  const top = Math.max(1, ...minuteRates.map(v => v ?? 0));
  const chartBottom = 556,
    chartHeight = maps.length > 1 ? 120 : percentile !== null ? 220 : 380,
    barCount = Math.max(1, minuteRates.length);
  const step = rightWidth / barCount,
    averagePerMinute = report.avg ? report.avg / 60 : 0;
  minuteRates.forEach((minuteExp, i) => {
    if (minuteExp === null) return;
    const barHeight = Math.max(2, Math.round((minuteExp / top) * chartHeight));
    const col =
      averagePerMinute && minuteExp >= averagePerMinute
        ? COLORS.gold
        : averagePerMinute && minuteExp < averagePerMinute / 2
          ? COLORS.low
          : COLORS.grey;
    const x0 = Math.round(rightX + i * step),
      x1 = Math.max(
        x0 + 1,
        Math.round(rightX + (i + 1) * step - (step > 4 ? 1 : 0)),
      );
    canvas.rect(x0, chartBottom - barHeight, x1 - x0, barHeight, col);
  });
  const url = `partyquest.gg/s/${id}`;
  canvas.text(
    's',
    url,
    rightX + rightWidth - canvas.width('s', url),
    600,
    COLORS.mut,
  );
  return canvas.png();
}

/** GET /og/s/<id>.png: the card, cached for a day (a parse can change as others train). */
export async function ogImage(
  env: Env,
  request: Request,
  id: string,
  wait: (p: Promise<unknown>) => void,
): Promise<Response> {
  const cache = (globalThis as unknown as {caches?: {default: Cache}}).caches
    ?.default;
  const hit = cache ? await cache.match(request) : undefined;
  if (hit) return hit;
  const report = await sessionReport(env, id);
  if (!report) return new Response('not found', {status: 404});
  const png = await drawCard(report, id);
  const response = new Response(png, {
    headers: {
      'content-type': 'image/png',
      'cache-control': 'public, max-age=86400',
    },
  });
  if (cache) wait(cache.put(request, response.clone()));
  return response;
}

const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

/** A report page: the web app, with the link-preview tags for this session. */
export async function reportPage(
  env: Env,
  request: Request,
  id: string,
): Promise<Response> {
  const page = await env.ASSETS!.fetch(
    new Request(new URL('/', request.url), request),
  );
  const report = await sessionReport(env, id).catch(() => null);
  if (!report) return page;
  const cardFacts = facts(report);
  const origin = new URL(request.url).origin;
  const ms = report.maps ?? [];
  const title = `${cardFacts.ign}’s session${cardFacts.where ? (ms.length > 1 ? ` on ${cardFacts.where}` : ` at ${cardFacts.where}`) : ''}`;
  const parses = ms
    .filter(m => m.parse?.p != null)
    .slice(0, 3)
    .map(m => `${m.name} ${m.parse!.p}`);
  const desc = [
    `+${fmtExp(report.g)} EXP in ${minutesLabel(cardFacts.mins)}`,
    parses.length ? `parse: ${parses.join(', ')}` : '',
    cardFacts.lv,
  ]
    .filter(Boolean)
    .join(' · ');
  const imageUrl = `${origin}/og/s/${id}.png`;
  const tags =
    [
      ['og:site_name', 'partyquest.gg'],
      ['og:type', 'website'],
      ['og:title', title],
      ['og:description', desc],
      ['og:url', `${origin}/s/${id}`],
      ['og:image', imageUrl],
      ['og:image:width', String(WIDTH)],
      ['og:image:height', String(HEIGHT)],
    ]
      .map(([k, v]) => `<meta property="${k}" content="${escapeHtml(v)}">`)
      .join('') +
    `<meta name="twitter:card" content="summary_large_image"><meta name="theme-color" content="#ffd400"><meta name="description" content="${escapeHtml(desc)}">`;
  return new HTMLRewriter()
    .on('head', {
      element(e) {
        e.append(tags, {html: true});
      },
    })
    .on('title', {
      element(e) {
        e.setInnerContent(`${title} · partyquest.gg`);
      },
    })
    .transform(page);
}

// ---------- Party logs: /party/<id> and its Discord card ----------

type Party = NonNullable<Awaited<ReturnType<typeof partyPage>>>;

function partyFacts(party: Party) {
  const minute = party.minute;
  const mins = Math.max(
    1,
    Math.floor(party.to / minute) - Math.floor(party.from / minute),
  );
  const lead = party.lead
    ? (party.sessions.find(
        s => s.ign.toLowerCase() === party.lead!.toLowerCase(),
      )?.ign ?? party.lead)
    : (party.sessions[0]?.ign ?? 'A');
  const startDate = new Date(party.from);
  const date = `${'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[startDate.getUTCMonth()]} ${startDate.getUTCDate()}`;
  const ign = new Map(party.sessions.map(s => [s.slug, s.ign]));
  const total = party.players.reduce((a, p) => a + p.g, 0);
  const grouped = new Set<number>();
  party.groups.forEach(g =>
    g.parts.forEach(([a, b]) => {
      for (let m = a; m < b; m++) grouped.add(m);
    }),
  );
  return {
    mins,
    lead,
    date,
    ign,
    total,
    grouped: grouped.size,
    size: party.sessions.length + party.others.length,
  };
}

async function drawPartyCard(party: Party, id: string) {
  await loadFonts();
  const canvas = new Canvas();
  canvas.backdrop();
  const cardFacts = partyFacts(party);
  const left = 64,
    columnWidth = 660;
  const x = canvas.text('t', 'partyquest', left, 92, COLORS.txt);
  canvas.text('t', '.gg', x, 92, COLORS.gold);
  canvas.text(
    'h',
    canvas.fit('h', `${cardFacts.lead}’s party`, columnWidth),
    left,
    180,
    COLORS.txt,
  );
  const names = party.sessions
    .map(s => s.ign)
    .concat(party.others)
    .join(', ');
  canvas.text(
    'num',
    canvas.fit('num', names, columnWidth),
    left,
    248,
    COLORS.gold,
  );
  canvas.text(
    's',
    `${cardFacts.size} in the party · ${minutesLabel(cardFacts.mins)} · ${cardFacts.date}`,
    left,
    296,
    COLORS.mut,
  );
  const top = party.groups.reduce<Party['groups'][number] | null>(
    (b, g) => (g.parse !== null && (!b || g.parse > (b.parse ?? -1)) ? g : b),
    null,
  );
  const tiles: Array<[string, string]> = [
    ['Party EXP', `+${fmtExp(cardFacts.total)}`],
    ['Groups', String(party.groups.length)],
    ['Grouped up', minutesLabel(cardFacts.grouped)],
    ['Best group', top ? String(top.parse) : '–'],
  ];
  tiles.forEach(([label, value], i) => {
    const tileX = TILE_X + (i % 2) * 336,
      tileY = TILE_Y + Math.floor(i / 2) * 118;
    canvas.text('s', label, tileX + 20, tileY + 36, COLORS.mut);
    canvas.text(
      'num',
      value,
      tileX + 20,
      tileY + 86,
      i === 3 && top ? PARSE[parseTier(top.parse!)] : COLORS.txt,
    );
  });
  // Right: each group with its parse (up to 4), then the link.
  const rightX = 800,
    rightWidth = 1200 - 64 - rightX;
  const list = [...party.groups]
    .sort((a, b) => (b.parse ?? -1) - (a.parse ?? -1))
    .slice(0, 4);
  list.forEach((group, i) => {
    const y = 140 + i * 98;
    const percentile = group.parse;
    const label = percentile === null ? '–' : String(percentile);
    const labelWidth = canvas.width('num', label);
    canvas.text(
      'num',
      label,
      rightX + rightWidth - labelWidth,
      y + 30,
      percentile === null ? COLORS.mut : PARSE[parseTier(percentile)],
    );
    const who = group.who.map(s => cardFacts.ign.get(s) ?? '?').join(' + ');
    canvas.text(
      's',
      canvas.fit('s', who, rightWidth - labelWidth - 16),
      rightX,
      y,
      COLORS.txt,
    );
    canvas.text(
      's',
      canvas.fit('s', group.name, rightWidth - labelWidth - 16),
      rightX,
      y + 32,
      COLORS.gold,
    );
  });
  if (!list.length)
    canvas.text('s', 'Never on one map together', rightX, 160, COLORS.mut);
  const more = party.groups.length - list.length;
  if (more > 0)
    canvas.text(
      's',
      `+${more} more group${more === 1 ? '' : 's'}`,
      rightX,
      140 + list.length * 98,
      COLORS.mut,
    );
  const url = `partyquest.gg/party/${id}`;
  canvas.text(
    's',
    url,
    rightX + rightWidth - canvas.width('s', url),
    600,
    COLORS.mut,
  );
  return canvas.png();
}

/** GET /og/party/<id>.png */
export async function ogParty(
  env: Env,
  request: Request,
  id: string,
  wait: (p: Promise<unknown>) => void,
): Promise<Response> {
  const cache = (globalThis as unknown as {caches?: {default: Cache}}).caches
    ?.default;
  const hit = cache ? await cache.match(request) : undefined;
  if (hit) return hit;
  const party = await partyPage(env, id);
  if (!party) return new Response('not found', {status: 404});
  const response = new Response(await drawPartyCard(party, id), {
    headers: {
      'content-type': 'image/png',
      'cache-control': 'public, max-age=3600',
    },
  });
  if (cache) wait(cache.put(request, response.clone()));
  return response;
}

/** A party log page: the web app, with the link-preview tags. */
export async function partyHtml(
  env: Env,
  request: Request,
  id: string,
): Promise<Response> {
  const page = await env.ASSETS!.fetch(
    new Request(new URL('/', request.url), request),
  );
  const party = await partyPage(env, id).catch(() => null);
  if (!party) return page;
  const cardFacts = partyFacts(party);
  const origin = new URL(request.url).origin;
  const title = `${cardFacts.lead}’s party · ${cardFacts.size} players`;
  const groups = [...party.groups]
    .filter(g => g.parse !== null)
    .sort((a, b) => b.parse! - a.parse!)
    .slice(0, 3)
    .map(g => `${g.name} ${g.parse}`);
  const desc = [
    `+${fmtExp(cardFacts.total)} EXP in ${minutesLabel(cardFacts.mins)}`,
    `${party.groups.length} group${party.groups.length === 1 ? '' : 's'}`,
    groups.length ? `parse: ${groups.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const tags =
    [
      ['og:site_name', 'partyquest.gg'],
      ['og:type', 'website'],
      ['og:title', title],
      ['og:description', desc],
      ['og:url', `${origin}/party/${id}`],
      ['og:image', `${origin}/og/party/${id}.png`],
      ['og:image:width', String(WIDTH)],
      ['og:image:height', String(HEIGHT)],
    ]
      .map(([k, v]) => `<meta property="${k}" content="${escapeHtml(v)}">`)
      .join('') +
    `<meta name="twitter:card" content="summary_large_image"><meta name="theme-color" content="#ffd400"><meta name="description" content="${escapeHtml(desc)}">`;
  return new HTMLRewriter()
    .on('head', {
      element(e) {
        e.append(tags, {html: true});
      },
    })
    .on('title', {
      element(e) {
        e.setInnerContent(`${title} · partyquest.gg`);
      },
    })
    .transform(page);
}
