// On a phone, typing an IGN that signs in with Discord shows a Sign in with Discord button,
// which signs in in the same tab and comes back to the overlay view.
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const {chromium, devices} = require('/opt/npm-tools/node_modules/playwright');
import {execSync} from 'node:child_process';
const BASE = 'http://127.0.0.1:8787';
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
(async () => {
  // A player who signed up, then linked Discord.
  const r = await fetch(BASE + '/auth/quick', {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({ign: 'Discy'}),
  });
  ok(r.ok, 'made the player');
  execSync(
    "cd apps/worker && npx wrangler d1 execute DB --local --command \"INSERT INTO discord_chars (discord_id, user_id, created_at) SELECT '123', id, 0 FROM users WHERE ign_lower='discy'\"",
    {stdio: 'ignore'},
  );
  const b = await chromium.launch({executablePath: '/usr/bin/google-chrome'});
  const ctx = await b.newContext({...devices['iPhone 13']});
  const p = await ctx.newPage();
  await p.goto(BASE + '/');
  await p.waitForURL(/\/overlay/);
  await p.getByLabel('IGN').fill('Discy');
  await p.getByRole('button', {name: 'Start'}).click();
  const alert = p.locator('.claim-ign');
  await alert.waitFor({timeout: 8000});
  ok(
    /Discy signs in with Discord/.test(await alert.innerText()),
    'says the IGN signs in with Discord',
  );
  const btn = alert.getByRole('button', {name: 'Sign in with Discord'});
  ok(await btn.isVisible(), 'has a Sign in with Discord button right there');
  await p.screenshot({path: '/tmp/shots/phone-discord.png'});
  const [req] = await Promise.all([
    p.waitForRequest(q => q.url().includes('/auth/discord/start')),
    btn.click(),
  ]);
  ok(
    req.url().includes('ret=%2Foverlay'),
    'signs in in the same tab and comes back to the overlay view',
  );
  ok(ctx.pages().length === 1, 'no second tab');
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
