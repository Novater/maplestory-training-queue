// Builds src/lib/exp_glyphs.ts from the screenshots, whose text is known. Local only.
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {it} from 'vitest';
import {dumpBar} from '../src/lib/exp_read';
const DIR = process.env.EXP_FIX ?? 'test/.screens';
const load = (n: string) => ({
  ...JSON.parse(readFileSync(`${DIR}/${n}.json`, 'utf8')),
  data: new Uint8Array(readFileSync(`${DIR}/${n}.rgba`)),
});
// What each screenshot says: [inside each bracket pair], the number before the last pair, level.
const KNOWN: Record<string, {inside: string[]; num: string; lv: string}> = {
  w800_lv72: {
    inside: ['1486/1486', '2721/2721', '0.05%'],
    num: '1,256',
    lv: '72',
  },
  w1663_lv72: {
    inside: ['1486/1486', '2721/2721', '0.05%'],
    num: '1,256',
    lv: '72',
  },
  // Blurry (stretched window): read with the font from the sharp ones, not learned from.
};
it.runIf(existsSync(DIR) && process.env.EXP_LEARN)('learn the font', () => {
  const text: Record<string, string[][]> = {};
  const level: Record<string, string[][]> = {};
  const add = (f: Record<string, string[][]>, ch: string, g: string[]) => {
    const k = g.join('/');
    if (!(f[ch] ??= []).some(x => x.join('/') === k)) f[ch].push(g);
  };
  for (const [n, k] of Object.entries(KNOWN)) {
    const r = dumpBar(load(n))!;
    r.pairs.forEach((p, i) => {
      const want = k.inside[i];
      if (p.inside.length !== want.length) {
        console.log(n, 'pair', i, 'got', p.inside.length, 'glyphs for', want);
        return;
      }
      [...want].forEach((ch, j) => add(text, ch, p.inside[j]));
    });
    if (k.num) {
      const b = r.pairs[r.pairs.length - 1].before.slice(-k.num.length);
      [...k.num].forEach((ch, j) => add(text, ch, b[j]));
    }
    if (r.level.length === k.lv.length)
      [...k.lv].forEach((ch, j) => add(level, ch, r.level[j]));
    else console.log(n, 'level boxes', r.level.length);
  }
  const out = (f: Record<string, string[][]>) => {
    const e: Record<string, string[]> = {};
    for (const [ch, vs] of Object.entries(f).sort())
      vs.forEach((v, i) => {
        e[i ? `${ch}~${i}` : ch] = v;
      });
    return JSON.stringify(e, null, 1);
  };
  // 3 and 9 haven't been seen in a sharp screenshot yet: drawn in the same 5×7 style
  // (the blurry screenshot agrees with these shapes). Replace with real ones when we have them.
  const pad = (rows: string[]) => ['.....', ...rows, '.....'];
  if (!text['3'])
    add(
      text,
      '3',
      pad(['.###.', '#...#', '....#', '..##.', '....#', '#...#', '.###.']),
    );
  if (!text['9'])
    add(
      text,
      '9',
      pad(['.###.', '#...#', '#...#', '.####', '....#', '#...#', '.###.']),
    );
  for (const [ch, vs] of Object.entries(text))
    console.log('text', ch, vs.length);
  for (const [ch, vs] of Object.entries(level))
    console.log(
      'level',
      ch,
      vs.length,
      '\n' + vs.map(v => v.join('\n')).join('\n--\n'),
    );
  writeFileSync(
    'src/lib/exp_glyphs.ts',
    `// The game's status-bar font, cut from real screenshots (test/exp_learn.test.ts).\n// Keys like "3~1" are extra variants of "3" (e.g. from a stretched window).\nexport const TEXT_GLYPHS: Record<string, string[]> = ${out(text)};\nexport const LEVEL_GLYPHS: Record<string, string[]> = ${out(level)};\n`,
  );
});
