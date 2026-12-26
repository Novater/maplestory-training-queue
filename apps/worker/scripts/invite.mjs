// Creates an invite code in the account database.
//   pnpm --filter @tq/worker invite -- --admin            (local dev database)
//   pnpm --filter @tq/worker invite -- --admin --remote   (deployed database)
// Options: --uses N (default 1), --days N (default 7), --admin (redeemer becomes an admin),
//          --code XXXXXXXX (use this code instead of a random one; re-running keeps the existing one).
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';

const args = process.argv.slice(2);
const flag = n => args.includes(`--${n}`);
const num = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? Number(args[i + 1]) : d;
};
const ALPHA = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const given = (() => {
  const i = args.indexOf('--code');
  return i >= 0
    ? String(args[i + 1] ?? '')
        .toUpperCase()
        .replace(/[\s-]/g, '')
    : '';
})();
if (given && (given.length !== 8 || [...given].some(c => !ALPHA.includes(c)))) {
  console.error(
    'The code must be 8 characters from 2-9 and A-Z, without 0, O, 1, I or L.',
  );
  process.exit(1);
}
let code = given;
while (code.length < 8)
  for (const b of randomBytes(16))
    if (b < 248 && code.length < 8) code += ALPHA[b % 31];
const now = Date.now();
const sql = `INSERT OR IGNORE INTO invites (code, created_by, uses_left, expires_at, grants_admin, created_at) VALUES ('${code}', NULL, ${num('uses', 1)}, ${now + num('days', 7) * 86400000}, ${flag('admin') ? 1 : 0}, ${now});`;
execFileSync(
  'npx',
  [
    'wrangler',
    'd1',
    'execute',
    'DB',
    flag('remote') ? '--remote' : '--local',
    '--command',
    sql,
  ],
  {stdio: 'inherit'},
);
if (!given)
  console.log(`\nInvite code: ${code}${flag('admin') ? ' (admin)' : ''}`);
else console.log('\nInvite code saved (not printed).');
