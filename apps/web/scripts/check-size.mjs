// Fails the build if the overlay's JavaScript passes its budget (110 KB gzipped; raised from 80 for rooms, then
// from 88 for pause/reset, then from 96 for solo sessions and reports: two thirds of it is code shared with the website, so splitting the overlay
// alone frees almost nothing).
import {readFileSync, readdirSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {join} from 'node:path';

const BUDGET = 110 * 1024;
// Chunks loaded only when a player opens something (like the phone code's QR drawing) have their own,
// smaller budget: they don't slow the overlay's start.
const LAZY_BUDGET = 20 * 1024;
const dist = new URL('../dist/', import.meta.url).pathname;
const html = readFileSync(join(dist, 'overlay.html'), 'utf8');
// The overlay page loads its entry script and the chunks it imports; import() chunks load on demand.
const seen = new Set();
const lazy = new Set();
const queue = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map(
  m => m[1],
);
let total = 0;
while (queue.length) {
  const f = queue.pop();
  if (seen.has(f)) continue;
  seen.add(f);
  lazy.delete(f);
  const code = readFileSync(join(dist, f));
  total += gzipSync(code).length;
  for (const m of code.toString().matchAll(/from"\.\/([^"]+\.js)"/g))
    queue.push(`assets/${m[1]}`);
  for (const m of code.toString().matchAll(/import\("\.\/([^"]+\.js)"\)/g))
    if (!seen.has(`assets/${m[1]}`)) lazy.add(`assets/${m[1]}`);
}
let lazyTotal = 0;
for (const f of lazy) lazyTotal += gzipSync(readFileSync(join(dist, f))).length;
const css = readdirSync(join(dist, 'assets')).filter(
  f => f.startsWith('overlay') && f.endsWith('.css'),
);
const cssGz = css.reduce(
  (n, f) => n + gzipSync(readFileSync(join(dist, 'assets', f))).length,
  0,
);
console.log(
  `overlay JS: ${(total / 1024).toFixed(1)} KB gzipped (budget 110 KB) across ${seen.size} file(s); loaded on demand ${(lazyTotal / 1024).toFixed(1)} KB (budget 20 KB); CSS ${(cssGz / 1024).toFixed(1)} KB gzipped`,
);
if (total > BUDGET || lazyTotal > LAZY_BUDGET) {
  console.error('Overlay JavaScript is over budget.');
  process.exit(1);
}
