// The picture Discord (and others) show for a report link: partyquest.gg/og/s/<id>.png, 800×420
// (laid out on a 1200×630 grid and scaled by S, so it's quick to draw and compress).
// Drawn here pixel by pixel (no browser in a Worker) with fonts baked by tools/og/make-font.py,
// and encoded as a PNG. Report pages get the matching <meta> tags so the link unfurls.

import {partyPage} from './party';
import {parseTier} from '@tq/protocol';
import type {Env} from './env';
import {FONT_DATA, FONT_META} from './og-font';
import {sessionReport} from './sessions';

const S = 2 / 3;
const W = 800,
  H = 420;
/** Layout units (1200×630) to pixels. */
const p = (n: number) => Math.round(n * S);
type RGB = [number, number, number];
const hex = (h: string): RGB => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];
const C = {
  bg: hex('#11161d'),
  tile: hex('#1a2029'),
  line: hex('#2a313b'),
  txt: hex('#f4efe6'),
  txt2: hex('#c9ced5'),
  mut: hex('#9aa3ae'),
  gold: hex('#ffd400'),
  grey: hex('#6b7685'),
  low: hex('#3d4550'),
  glow: hex('#ff8a1c'),
};
const PARSE: Record<ReturnType<typeof parseTier>, RGB> = {
  gold: hex('#e5cc80'),
  pink: hex('#e268a8'),
  orange: hex('#ff8000'),
  purple: hex('#a335ee'),
  blue: hex('#0070dd'),
  green: hex('#1eff00'),
  grey: hex('#9d9d9d'),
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
  const z = Uint8Array.from(atob(FONT_DATA), c => c.charCodeAt(0));
  alpha = new Uint8Array(
    await new Response(
      new Blob([z]).stream().pipeThrough(new DecompressionStream('deflate')),
    ).arrayBuffer(),
  );
  fonts = Object.fromEntries(
    Object.entries(FONT_META).map(([k, v]) => [
      k,
      {
        size: v.size,
        g: new Map(
          v.g.map(([c, w, h, x, y, adv, off]) => [c, {w, h, x, y, adv, off}]),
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
const PX = new Uint8Array(W * H * 3),
  RAW = new Uint8Array((W * 3 + 1) * H);

class Canvas {
  px = PX;
  fill(c: RGB) {
    for (let i = 0; i < this.px.length; i += 3) {
      this.px[i] = c[0];
      this.px[i + 1] = c[1];
      this.px[i + 2] = c[2];
    }
  }
  blend(x: number, y: number, c: RGB, a: number) {
    if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
    const i = (y * W + x) * 3;
    if (a >= 1) {
      this.px[i] = c[0];
      this.px[i + 1] = c[1];
      this.px[i + 2] = c[2];
      return;
    }
    this.px[i] += (c[0] - this.px[i]) * a;
    this.px[i + 1] += (c[1] - this.px[i + 1]) * a;
    this.px[i + 2] += (c[2] - this.px[i + 2]) * a;
  }
  rect(lx: number, ly: number, lw: number, lh: number, c: RGB) {
    const x = p(lx),
      y = p(ly),
      w = Math.max(1, p(lx + lw) - x),
      h = p(ly + lh) - y;
    for (let j = Math.max(0, y); j < Math.min(H, y + h); j++)
      for (let i = Math.max(0, x); i < Math.min(W, x + w); i++)
        this.blend(i, j, c, 1);
  }
  /** A rounded rectangle with soft (antialiased) corners. */
  round(
    lx: number,
    ly: number,
    lw: number,
    lh: number,
    lr: number,
    c: RGB,
    a = 1,
  ) {
    const x = p(lx),
      y = p(ly),
      w = p(lx + lw) - x,
      h = p(ly + lh) - y,
      r = lr * S;
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) {
        const dx = Math.max(x + r - i - 0.5, 0, i + 0.5 - (x + w - r)),
          dy = Math.max(y + r - j - 0.5, 0, j + 0.5 - (y + h - r));
        const d = Math.hypot(dx, dy) - r;
        this.blend(i, j, c, a * Math.max(0, Math.min(1, 0.5 - d)));
      }
  }
  /** The background with a soft orange light in the top right, like the website's: drawn once, then copied. */
  backdrop() {
    if (!backdrop) {
      this.fill(C.bg);
      const cx = W - p(80),
        cy = -p(60),
        R = p(640);
      for (let j = 0; j < p(520); j++)
        for (let i = W - p(760); i < W; i++) {
          const t = 1 - Math.hypot(i - cx, j - cy) / R;
          if (t > 0) this.blend(i, j, C.glow, 0.2 * t * t);
        }
      for (let i = 0; i < 4; i++) {
        const tx = TILE_X + (i % 2) * 336,
          ty = TILE_Y + Math.floor(i / 2) * 118;
        this.round(tx, ty, 320, 104, 14, C.line);
        this.round(tx + 1, ty + 1, 318, 102, 13, C.tile);
      }
      backdrop = this.px.slice();
    } else this.px.set(backdrop);
  }
  width(font: string, s: string) {
    const f = fonts![font];
    let w = 0;
    for (const ch of s) w += f.g.get(ch.codePointAt(0)!)?.adv ?? f.size * 0.3;
    return w / S;
  }
  /** Text from x along a baseline; returns the x after it. */
  text(font: string, s: string, lx: number, lbase: number, c: RGB) {
    const f = fonts![font];
    let at = p(lx);
    const base = p(lbase);
    for (const ch of s) {
      const g = f.g.get(ch.codePointAt(0)!);
      if (!g) {
        at += Math.round(f.size * 0.3);
        continue;
      }
      for (let j = 0; j < g.h; j++)
        for (let i = 0; i < g.w; i++) {
          const a = alpha![g.off + j * g.w + i];
          if (a) this.blend(at + g.x + i, base + g.y + j, c, a / 255);
        }
      at += g.adv;
    }
    return at / S;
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
      row = W * 3;
    for (let y = 0; y < H; y++) {
      const o = y * (row + 1),
        src = y * row;
      raw[o] = 1;
      raw[o + 1] = px[src];
      raw[o + 2] = px[src + 1];
      raw[o + 3] = px[src + 2];
      for (let i = 3; i < row; i++)
        raw[o + 1 + i] = px[src + i] - px[src + i - 3];
    }
    const idat = new Uint8Array(
      await new Response(
        new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate')),
      ).arrayBuffer(),
    );
    const ihdr = new Uint8Array(13);
    const dv = new DataView(ihdr.buffer);
    dv.setUint32(0, W);
    dv.setUint32(4, H);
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

const CRC = (() => {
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
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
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
const mm = (m: number) =>
  m < 60
    ? `${m}m`
    : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;

type Report = NonNullable<Awaited<ReturnType<typeof sessionReport>>>;

/** The facts the card and the link preview share. */
function facts(r: Report) {
  const mins = Math.max(1, Math.round(r.act / 60_000));
  const lv =
    r.fromLv === r.toLv ? `Lv ${r.toLv}` : `Lv ${r.fromLv} to ${r.toLv}`;
  const d = new Date(r.startedAt);
  const date = `${'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[d.getUTCMonth()]} ${d.getUTCDate()}`;
  const ms = r.maps ?? [];
  const where =
    ms.length > 1 ? `${ms.length} maps` : r.mapName || r.place || '';
  return {mins, lv, date, where, ign: r.ign ?? 'Someone'};
}

export async function drawCard(r: Report, id: string) {
  await loadFonts();
  const c = new Canvas();
  c.backdrop();
  const f = facts(r);
  const L = 64,
    colW = 660;
  // Brand
  const x = c.text('t', 'partyquest', L, 92, C.txt);
  c.text('t', '.gg', x, 92, C.gold);
  // Title and where
  c.text('h', c.fit('h', `${f.ign}’s session`, colW), L, 180, C.txt);
  if (f.where) {
    const big = c.width('h', f.where) <= colW;
    c.text(
      big ? 'h' : 'num',
      c.fit(big ? 'h' : 'num', f.where, colW),
      L,
      248,
      C.gold,
    );
  }
  c.text(
    's',
    `${f.lv} · ${mm(f.mins)} · ${f.date}`,
    L,
    f.where ? 296 : 240,
    C.mut,
  );
  // Four tiles
  const mn = r.rec.mn.length > 1 ? r.rec.mn.slice(0, -1) : r.rec.mn;
  const best10 = Math.max(0, ...(r.maps ?? []).map(m => m.best ?? 0));
  const tiles: Array<[string, string]> = [
    ['EXP gained', `+${fmtExp(r.g)}`],
    ['Average EXP/hr', r.avg ? fmtExp(r.avg) : '–'],
    ['Best 10 minutes', best10 ? fmtExp(best10) : '–'],
    [
      r.toLv > r.fromLv ? 'Levels' : 'Level progress',
      r.toLv > r.fromLv
        ? `+${r.toLv - r.fromLv}`
        : `${r.gainedPct.toFixed(1)}%`,
    ],
  ];
  tiles.forEach(([k, v], i) => {
    const tx = TILE_X + (i % 2) * 336,
      ty = TILE_Y + Math.floor(i / 2) * 118; // the boxes are in the backdrop
    c.text('s', k, tx + 20, ty + 36, C.mut);
    c.text('num', v, tx + 20, ty + 86, C.txt);
  });
  // Right: the parse (one map), or each map's parse (several), the minute bars, the link
  const RX = 800,
    RW = 1200 - 64 - RX; // layout units (the card is laid out 1200 wide)
  const maps = r.maps ?? [];
  const pp = maps.length > 1 ? null : (r.parse?.p ?? null);
  const rowsShown =
    maps.length > 1 ? maps.filter(m => m.parse?.p != null).slice(0, 3) : [];
  if (maps.length > 1) {
    const list = rowsShown.length ? rowsShown : maps.slice(0, 3);
    list.forEach((m, i) => {
      const y = 150 + i * 86;
      const v = m.parse?.p ?? null;
      const num = v === null ? '–' : String(v);
      const wn = c.width('num', num);
      c.text(
        'num',
        num,
        RX + RW - wn,
        y + 30,
        v === null ? C.mut : PARSE[parseTier(v)],
      );
      c.text('s', c.fit('s', m.name, RW - wn - 16), RX, y, C.txt);
      c.text(
        's',
        m.best !== null ? `${fmtExp(m.best)}/hr · ${mm(m.mins)}` : mm(m.mins),
        RX,
        y + 32,
        C.mut,
      );
    });
    const more = maps.length - list.length;
    if (more > 0)
      c.text(
        's',
        `+${more} more map${more === 1 ? '' : 's'}`,
        RX,
        150 + list.length * 86,
        C.mut,
      );
  }
  if (pp !== null) {
    const col = PARSE[parseTier(pp)];
    const wnum = c.width('big', String(pp));
    c.text('big', String(pp), RX + RW - wnum, 196, col);
    c.text('t', 'parse', RX + RW - c.width('t', 'parse'), 238, C.txt2);
    const sub = `best 10 min · ${r.parse!.n + 1} on this map`;
    c.text('s', sub, RX + RW - c.width('s', sub), 272, C.mut);
  }
  // Minute bars: gold above the average, grey below, dark grey under half.
  const top = Math.max(1, ...mn.map(v => v ?? 0));
  const by = 556,
    bh = maps.length > 1 ? 120 : pp !== null ? 220 : 380,
    n = Math.max(1, mn.length);
  const step = RW / n,
    avgM = r.avg ? r.avg / 60 : 0;
  mn.forEach((v, i) => {
    if (v === null) return;
    const h = Math.max(2, Math.round((v / top) * bh));
    const col =
      avgM && v >= avgM ? C.gold : avgM && v < avgM / 2 ? C.low : C.grey;
    const x0 = Math.round(RX + i * step),
      x1 = Math.max(
        x0 + 1,
        Math.round(RX + (i + 1) * step - (step > 4 ? 1 : 0)),
      );
    c.rect(x0, by - h, x1 - x0, h, col);
  });
  const url = `partyquest.gg/s/${id}`;
  c.text('s', url, RX + RW - c.width('s', url), 600, C.mut);
  return c.png();
}

/** GET /og/s/<id>.png: the card, cached for a day (a parse can change as others train). */
export async function ogImage(
  env: Env,
  req: Request,
  id: string,
  wait: (p: Promise<unknown>) => void,
): Promise<Response> {
  const cache = (globalThis as unknown as {caches?: {default: Cache}}).caches
    ?.default;
  const hit = cache ? await cache.match(req) : undefined;
  if (hit) return hit;
  const r = await sessionReport(env, id);
  if (!r) return new Response('not found', {status: 404});
  const png = await drawCard(r, id);
  const res = new Response(png, {
    headers: {
      'content-type': 'image/png',
      'cache-control': 'public, max-age=86400',
    },
  });
  if (cache) wait(cache.put(req, res.clone()));
  return res;
}

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

/** A report page: the web app, with the link-preview tags for this session. */
export async function reportPage(
  env: Env,
  req: Request,
  id: string,
): Promise<Response> {
  const page = await env.ASSETS!.fetch(new Request(new URL('/', req.url), req));
  const r = await sessionReport(env, id).catch(() => null);
  if (!r) return page;
  const f = facts(r);
  const origin = new URL(req.url).origin;
  const ms = r.maps ?? [];
  const title = `${f.ign}’s session${f.where ? (ms.length > 1 ? ` on ${f.where}` : ` at ${f.where}`) : ''}`;
  const parses = ms
    .filter(m => m.parse?.p != null)
    .slice(0, 3)
    .map(m => `${m.name} ${m.parse!.p}`);
  const desc = [
    `+${fmtExp(r.g)} EXP in ${mm(f.mins)}`,
    parses.length ? `parse: ${parses.join(', ')}` : '',
    f.lv,
  ]
    .filter(Boolean)
    .join(' · ');
  const img = `${origin}/og/s/${id}.png`;
  const tags =
    [
      ['og:site_name', 'partyquest.gg'],
      ['og:type', 'website'],
      ['og:title', title],
      ['og:description', desc],
      ['og:url', `${origin}/s/${id}`],
      ['og:image', img],
      ['og:image:width', String(W)],
      ['og:image:height', String(H)],
    ]
      .map(([k, v]) => `<meta property="${k}" content="${esc(v)}">`)
      .join('') +
    `<meta name="twitter:card" content="summary_large_image"><meta name="theme-color" content="#ffd400"><meta name="description" content="${esc(desc)}">`;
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

function partyFacts(d: Party) {
  const M = d.minute;
  const mins = Math.max(1, Math.floor(d.to / M) - Math.floor(d.from / M));
  const lead = d.lead
    ? (d.sessions.find(s => s.ign.toLowerCase() === d.lead!.toLowerCase())
        ?.ign ?? d.lead)
    : (d.sessions[0]?.ign ?? 'A');
  const dt = new Date(d.from);
  const date = `${'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
  const ign = new Map(d.sessions.map(s => [s.slug, s.ign]));
  const total = d.players.reduce((a, p) => a + p.g, 0);
  const grouped = new Set<number>();
  d.groups.forEach(g =>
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
    size: d.sessions.length + d.others.length,
  };
}

export async function drawPartyCard(d: Party, id: string) {
  await loadFonts();
  const c = new Canvas();
  c.backdrop();
  const f = partyFacts(d);
  const L = 64,
    colW = 660;
  const x = c.text('t', 'partyquest', L, 92, C.txt);
  c.text('t', '.gg', x, 92, C.gold);
  c.text('h', c.fit('h', `${f.lead}’s party`, colW), L, 180, C.txt);
  const names = d.sessions
    .map(s => s.ign)
    .concat(d.others)
    .join(', ');
  c.text('num', c.fit('num', names, colW), L, 248, C.gold);
  c.text(
    's',
    `${f.size} in the party · ${mm(f.mins)} · ${f.date}`,
    L,
    296,
    C.mut,
  );
  const top = d.groups.reduce<Party['groups'][number] | null>(
    (b, g) => (g.parse !== null && (!b || g.parse > (b.parse ?? -1)) ? g : b),
    null,
  );
  const tiles: Array<[string, string]> = [
    ['Party EXP', `+${fmtExp(f.total)}`],
    ['Groups', String(d.groups.length)],
    ['Grouped up', mm(f.grouped)],
    ['Best group', top ? String(top.parse) : '–'],
  ];
  tiles.forEach(([k, v], i) => {
    const tx = TILE_X + (i % 2) * 336,
      ty = TILE_Y + Math.floor(i / 2) * 118;
    c.text('s', k, tx + 20, ty + 36, C.mut);
    c.text(
      'num',
      v,
      tx + 20,
      ty + 86,
      i === 3 && top ? PARSE[parseTier(top.parse!)] : C.txt,
    );
  });
  // Right: each group with its parse (up to 4), then the link.
  const RX = 800,
    RW = 1200 - 64 - RX;
  const list = [...d.groups]
    .sort((a, b) => (b.parse ?? -1) - (a.parse ?? -1))
    .slice(0, 4);
  list.forEach((g, i) => {
    const y = 140 + i * 98;
    const v = g.parse;
    const num = v === null ? '–' : String(v);
    const wn = c.width('num', num);
    c.text(
      'num',
      num,
      RX + RW - wn,
      y + 30,
      v === null ? C.mut : PARSE[parseTier(v)],
    );
    const who = g.who.map(s => f.ign.get(s) ?? '?').join(' + ');
    c.text('s', c.fit('s', who, RW - wn - 16), RX, y, C.txt);
    c.text('s', c.fit('s', g.name, RW - wn - 16), RX, y + 32, C.gold);
  });
  if (!list.length) c.text('s', 'Never on one map together', RX, 160, C.mut);
  const more = d.groups.length - list.length;
  if (more > 0)
    c.text(
      's',
      `+${more} more group${more === 1 ? '' : 's'}`,
      RX,
      140 + list.length * 98,
      C.mut,
    );
  const url = `partyquest.gg/party/${id}`;
  c.text('s', url, RX + RW - c.width('s', url), 600, C.mut);
  return c.png();
}

/** GET /og/party/<id>.png */
export async function ogParty(
  env: Env,
  req: Request,
  id: string,
  wait: (p: Promise<unknown>) => void,
): Promise<Response> {
  const cache = (globalThis as unknown as {caches?: {default: Cache}}).caches
    ?.default;
  const hit = cache ? await cache.match(req) : undefined;
  if (hit) return hit;
  const d = await partyPage(env, id);
  if (!d) return new Response('not found', {status: 404});
  const res = new Response(await drawPartyCard(d, id), {
    headers: {
      'content-type': 'image/png',
      'cache-control': 'public, max-age=3600',
    },
  });
  if (cache) wait(cache.put(req, res.clone()));
  return res;
}

/** A party log page: the web app, with the link-preview tags. */
export async function partyHtml(
  env: Env,
  req: Request,
  id: string,
): Promise<Response> {
  const page = await env.ASSETS!.fetch(new Request(new URL('/', req.url), req));
  const d = await partyPage(env, id).catch(() => null);
  if (!d) return page;
  const f = partyFacts(d);
  const origin = new URL(req.url).origin;
  const title = `${f.lead}’s party · ${f.size} players`;
  const gs = [...d.groups]
    .filter(g => g.parse !== null)
    .sort((a, b) => b.parse! - a.parse!)
    .slice(0, 3)
    .map(g => `${g.name} ${g.parse}`);
  const desc = [
    `+${fmtExp(f.total)} EXP in ${mm(f.mins)}`,
    `${d.groups.length} group${d.groups.length === 1 ? '' : 's'}`,
    gs.length ? `parse: ${gs.join(', ')}` : '',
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
      ['og:image:width', String(W)],
      ['og:image:height', String(H)],
    ]
      .map(([k, v]) => `<meta property="${k}" content="${esc(v)}">`)
      .join('') +
    `<meta name="twitter:card" content="summary_large_image"><meta name="theme-color" content="#ffd400"><meta name="description" content="${esc(desc)}">`;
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
