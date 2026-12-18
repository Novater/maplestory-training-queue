// Creates an invite code in the account database.
//   pnpm --filter @tq/worker invite -- --admin            (local dev database)
//   pnpm --filter @tq/worker invite -- --admin --remote   (deployed database)
// Options: --uses N (default 1), --days N (default 7), --admin (redeemer becomes an admin).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const num = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? Number(args[i + 1]) : d; };
const ALPHA = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
let code = '';
while (code.length < 8) for (const b of randomBytes(16)) if (b < 248 && code.length < 8) code += ALPHA[b % 31];
const now = Date.now();
const sql = `INSERT INTO invites (code, created_by, uses_left, expires_at, grants_admin, created_at) VALUES ('${code}', NULL, ${num('uses', 1)}, ${now + num('days', 7) * 86400000}, ${flag('admin') ? 1 : 0}, ${now});`;
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', flag('remote') ? '--remote' : '--local', '--command', sql], { stdio: 'inherit' });
console.log(`\nInvite code: ${code}${flag('admin') ? ' (admin)' : ''}`);
