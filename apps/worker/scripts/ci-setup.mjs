// Prepares wrangler.jsonc for a deploy from GitHub Actions:
//  - finds the D1 database "training-queue", creating it the first time;
//  - sets APP_URL (from the APP_URL variable, or the account's workers.dev address);
//  - sets OVERLAY_DOWNLOAD_URL if given.
// Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the environment.
import {execFileSync} from 'node:child_process';
import {appendFileSync, readFileSync, writeFileSync} from 'node:fs';

const DB_NAME = 'training-queue';
const WORKER = 'training-queue';
const {
  CLOUDFLARE_API_TOKEN: token,
  CLOUDFLARE_ACCOUNT_ID: account,
  APP_URL,
  OVERLAY_DOWNLOAD_URL,
} = process.env;
if (!token || !account) {
  console.error(
    'Set the CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID repository secrets first (see README, "Deploy").',
  );
  process.exit(1);
}

const wrangler = (...args) =>
  execFileSync('npx', ['wrangler', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
const findDb = () =>
  JSON.parse(wrangler('d1', 'list', '--json')).find(d => d.name === DB_NAME);

let db = findDb();
if (!db) {
  console.log(`Creating D1 database ${DB_NAME}…`);
  wrangler('d1', 'create', DB_NAME);
  db = findDb();
}
if (!db) throw new Error('Could not find or create the D1 database');
const dbId = db.uuid ?? db.id ?? db.database_id;

let appUrl = APP_URL?.replace(/\/$/, '');
if (!appUrl) {
  const r = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/workers/subdomain`,
    {headers: {authorization: `Bearer ${token}`}},
  );
  const j = await r.json();
  const sub = j?.result?.subdomain;
  if (!sub) {
    console.error(
      'No workers.dev subdomain on this account. Pick one in the Cloudflare dashboard (Workers & Pages), or set the APP_URL repository variable.',
    );
    process.exit(1);
  }
  appUrl = `https://${WORKER}.${sub}.workers.dev`;
}

let conf = readFileSync('wrangler.jsonc', 'utf8');
conf = conf.replace(/"database_id": "[^"]*"/, `"database_id": "${dbId}"`);
conf = conf.replace(/"APP_URL": "[^"]*"/, `"APP_URL": "${appUrl}"`);
conf = conf.replace(
  /"OVERLAY_DOWNLOAD_URL": "[^"]*"/,
  `"OVERLAY_DOWNLOAD_URL": "${OVERLAY_DOWNLOAD_URL ?? ''}"`,
);
writeFileSync('wrangler.jsonc', conf);
console.log(`D1 database: ${dbId}\nApp URL: ${appUrl}`);
if (process.env.GITHUB_OUTPUT)
  appendFileSync(process.env.GITHUB_OUTPUT, `app_url=${appUrl}\n`);
