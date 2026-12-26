import {createRequire} from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const {chromium} = require('/opt/npm-tools/node_modules/playwright');
const G = '/home/claude/guide2';
fs.mkdirSync(`${G}/out`, {recursive: true});
const b = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
for (const g of ['leader', 'player'])
  for (const l of ['en', 'vi']) {
    const html = fs
      .readFileSync(`${G}/info.html`, 'utf8')
      .replace('DATA', fs.readFileSync(`${G}/${g}-${l}.json`, 'utf8'));
    fs.writeFileSync(`${G}/shots/${g}-${l}.html`, html);
    const p = await b.newPage({
      viewport: {width: 1800, height: 1000},
      deviceScaleFactor: 1.5,
    });
    await p.goto(`file://${G}/shots/${g}-${l}.html`);
    await p.waitForTimeout(800);
    await p.locator('#page').screenshot({path: `${G}/out/${g}-guide-${l}.png`});
  }
await b.close();
console.log('rendered');
