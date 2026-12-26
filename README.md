# Training queue

partyquest.gg: train together in rooms and track your EXP, with a game overlay.

> **Queues are gone (December 2026).** The app is rooms only: anyone walks into a room, and everyone inside sees everyone's EXP. The server refuses to open a queue (`queues_gone`), and the Discord bot posts open rooms instead of queue boards. Rooms still run on the queue engine and Durable Object described below (a room is a queue with `settings.room`), so the engine's queue rules stay in the code.

- **Web app**: sign in with a code (an invite code the first time, then the same code or a personal key on any device; Google or Discord optional), rooms, EXP reports, maps and rankings, admin page. Works on a phone.
- **Overlay**, two ways. Players choose from the **Overlay** button in the web app:
  - **In the browser, no install:** `/overlay.html` in a small window. In Chrome or Edge, **Pop out** keeps it on top of the game (Document Picture-in-Picture).
  - **Desktop app for Windows (Tauri 2):** see-through over the game, with global hotkeys, click-through, and alerts while hidden.
- **Backend**: one Cloudflare Worker, plus a Durable Object for each queue, a lobby object and an inbox object for each player. Account data is in D1.

## What's in the repo

```
packages/protocol   Queue rules (pure engine), message types, per-viewer views, deltas, client sync
apps/worker         Cloudflare Worker: auth, invites, profiles, maps, Queue/Lobby/Inbox Durable Objects
apps/web            Preact + signals UI with GM2 styles (Material Components for the Web, static CSS)
                    index.html = web app, overlay.html = overlay UI (also loaded by the Tauri app)
apps/overlay        Tauri 2 app (src-tauri) and the loopback sign-in crate (loopback)
e2e/flow.mjs        Three-player end-to-end test in real Chrome
.github/workflows   Tests, and a Windows build that produces the overlay installer
```

The queue engine (`packages/protocol/src/engine.ts`) is the single source of truth for the rules. The queue object runs it for every message. The leader's client runs the same code to show its own action at once, and rolls the action back if the server rejects it.

## Run it locally

Needs Node 22 and pnpm 9.

```sh
pnpm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars   # sets DEV_LOGIN=1 and a local secret
pnpm dev                                                 # builds the UI, applies migrations, starts http://localhost:8787
pnpm --filter @tq/worker invite -- --admin               # prints an admin invite code (local database)
```

Open http://localhost:8787. With `DEV_LOGIN=1` the sign-in page has a **Dev sign-in** box, so you can try everything without Google or Discord keys. Use a different test name in each browser profile to play several players.

To work on the UI with hot reload, keep `pnpm dev` running and run `pnpm --filter @tq/web dev` (http://localhost:5173, which proxies the API).

## Tests

```sh
pnpm test        # engine (35), backend on the local Workers runtime (15), Rust sign-in hand-off (5)
pnpm e2e <adminInvite> <memberInvite> http://localhost:8787   # needs `pnpm dev` running and Playwright + Chrome
```

The end-to-end run signs in a leader and three players, and covers 19 checks:

- joining and member positions;
- call, On my way, seat, no-show and swap out;
- Who's training;
- a fill ping to a subscriber, then Keep and Release;
- the member and leader overlays, and the overlay's `A` hotkey;
- reloading to the current state;
- closing the queue.

## Deploy (Cloudflare Workers Builds, recommended)

Cloudflare pulls the code from GitHub and deploys on every push to `main`. No GitHub Actions are needed.

1. **Connect the repo.** In the Cloudflare dashboard, go to Workers & Pages → **Create** → **Import a repository** and choose this repo. Use these settings:
   - Project name: `training-queue`
   - Build command: `pnpm cf:build`
   - Deploy command: `pnpm cf:deploy`
   - Root directory: `/`

   The D1 database id is already in `apps/worker/wrangler.jsonc`. If you create a new database, put its id there.

2. **Add secrets.** In the Worker, open **Settings → Variables and Secrets** and add these as type _Secret_:
   - `SESSION_SECRET`: any long random string.
   - `ADMIN_INVITE_CODE`: 8 characters you choose, from 2–9 and A–Z but without 0, O, 1, I or L. The first person to sign in with it becomes admin. It stops working once an admin exists.
   - Optional: Google and/or Discord keys (below). Without them, players sign in with codes only.
3. **Find the address.** The app runs at `https://training-queue.<your-subdomain>.workers.dev`. `APP_URL` can stay empty: the app uses the address it's reached on. Set `APP_URL` only for a custom domain.

## Signing in with codes

**Invite links.** On the Admin page, **Create invite link** copies a link like `https://<app>/?invite=K7Q2XMPA`. Opening it signs the player straight in. For a one-use invite, the same link also signs them in on any other device, so they can bookmark it. Each invite in the list has a **Copy link** button.

- **One-use invite (the default):** the player types the code once to join. From then on, the same code is their sign-in key on any device, including the overlay app.
- **Shared invite (more than one use):** each player who joins with it gets their own new key, shown once to save.
- **Lost keys:**
  - Admins: on the **Admin** page, _Lost sign-in key_ makes a new key for a player and signs them out everywhere.
  - Players: their profile page has _Make a new sign-in key_.
- **What's stored:** keys are stored only as SHA-256 hashes. After 20 wrong codes from one network address, sign-in pauses for 15 minutes.

Codes are simple but weaker than Google or Discord sign-in: anyone who learns a player's code can sign in as them. Add the Google or Discord keys whenever you want; both kinds of sign-in work together.

## Deploy (Cloudflare, from GitHub Actions)

GitHub Actions works too (`.github/workflows/deploy.yml`), as long as the GitHub account's billing is in order.

Every push to `main` tests and deploys the app (`.github/workflows/deploy.yml`). The first deploy creates the D1 database and uses your free `workers.dev` address.

1. **Cloudflare account.** Sign up at dash.cloudflare.com (free plan is fine). Under Workers & Pages, pick a `workers.dev` subdomain if asked.
2. **API token.** My Profile → API Tokens → Create Token → "Edit Cloudflare Workers" template, then add **Account → D1 → Edit**. Copy the token, and your **Account ID** (on the Workers & Pages overview page).
3. **GitHub secrets.** In the repo: Settings → Secrets and variables → Actions → New repository secret:
   - `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`
   - `SESSION_SECRET`: any long random string, kept the same between deploys
   - `ADMIN_INVITE_CODE`: an 8-character code you make up (digits 2–9 and letters A–Z, but no 0, O, 1, I or L), e.g. `K7Q2XMPA`. The first person to use it becomes admin. It's never printed, so this is safe in a public repo.
4. **Deploy.** Actions → Deploy → Run workflow (or just push to `main`). The run summary shows the app URL.
5. **Sign-in.** Add Google and/or Discord (below) as more secrets, then run Deploy again. Until one is set up, nobody can sign in.
6. Sign in with your `ADMIN_INVITE_CODE`, then create invites for players on the **Admin** page.

GitHub Actions needs working billing for **private** repos (even inside the free minutes). If runs fail with "recent account payments have failed or your spending limit needs to be increased", fix it under Settings → Billing, or make the repo public. Public repos run Actions free, and no keys live in the code.

Optional repository **variables** (same settings page, Variables tab):

- `APP_URL` for a custom domain;
- `OVERLAY_DOWNLOAD_URL` for the desktop installer link.

**Google sign-in.** In Google Cloud Console, go to APIs & Services, then Credentials, and create an OAuth client ID of type Web application.

- Authorized redirect URI: `<app URL>/auth/google/callback`.
- Add the secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
- Scope used: `openid` only. The app stores the account id, never the email address.
- The consent screen can stay in "Testing" with your players added as test users, or be published. `openid` alone needs no Google verification.

**Discord sign-in.** In the Discord Developer Portal, create a New Application, then go to OAuth2.

- Add the redirect `<app URL>/auth/discord/callback`.
- Add the secrets `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`.
- Scope used: `identify`.

**Deploying from your own computer instead.**

1. Run `npx wrangler login`, then `npx wrangler d1 create training-queue`.
2. In `apps/worker/wrangler.jsonc`, put the printed id in `database_id` and set `APP_URL`.
3. Set the secrets with `npx wrangler secret put <NAME>` (in `apps/worker`).
4. Run `pnpm deploy`.
5. Run `pnpm --filter @tq/worker invite -- --admin --remote` for the first admin code.

**Cost.** At this scale (dozens of queues, hundreds of players) it should fit Cloudflare's free tier: Workers, Durable Objects with SQLite storage, and D1 all have free allowances. Check Cloudflare's current pricing page before inviting a large group.

## The overlay: browser or desktop app

Both show the same overlay UI and cover every key flow (join, subscribe, accept a fill, On my way, leave, and every leader control with the N/S/X/P/A keys).

|                               | Browser (no install)                                                                                             | Desktop app (Windows)                                                          |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Get it                        | **Overlay → Open browser overlay** in the web app, or open `/overlay.html`                                       | Install once; set `OVERLAY_DOWNLOAD_URL` so the web app links to the installer |
| On top of the game            | Chrome or Edge: press **Pop out** (Document Picture-in-Picture). Other browsers: keep the window beside the game | Always on top                                                                  |
| See-through                   | No: a solid dark window                                                                                          | Yes: 50% background by default, 20–100%                                        |
| Global hotkeys, click-through | No (leader keys work while it has focus)                                                                         | Alt+Shift+Q show or hide, Alt+Shift+C click-through                            |
| Alerts                        | Chime and browser notification while the page is open                                                            | Chime and system notification, even while hidden                               |
| Sign-in                       | Uses the web app's session                                                                                       | Opens the browser once; token kept in Windows Credential Manager               |

To offer the desktop app, set `OVERLAY_DOWNLOAD_URL` in `apps/worker/wrangler.jsonc` to the installer link, e.g. your GitHub release, and redeploy. Leave it empty to offer only the browser overlay.

### Building the desktop app

The desktop overlay is a Tauri 2 app that loads `overlay.html` from the build.

**Easiest: build on GitHub.** Push this repo to GitHub, open **Actions → Overlay (Windows) → Run workflow**, and enter your deployed `APP_URL`. A few minutes later the run has `Training Queue Overlay_0.1.0_x64-setup.exe` and an `.msi` to download. Pushing a tag like `v0.1.0` also attaches them to a GitHub release.

**Or build on a Windows PC:**

1. Install Node 22, pnpm, Rust (rustup) and the Visual Studio 2022 C++ Build Tools. WebView2 is already on Windows 10 and 11.
2. Run:
   ```powershell
   pnpm install
   $env:VITE_API_BASE = "https://your-app-url"; pnpm overlay:build
   ```
3. The installer is in `apps/overlay/src-tauri/target/release/bundle/nsis/`.

**What the overlay does:**

- **Window:** frameless, transparent and always on top, and hidden from the taskbar. A tray icon offers Show or hide, Click-through and Quit.
  - The background is 50% see-through by default; Settings goes from 20% to 100%.
  - Position and size are remembered.
- **Hotkeys:**
  - `Alt+Shift+Q` shows or hides the overlay.
  - `Alt+Shift+C` turns click-through on or off, so clicks pass to the game.
  - While the overlay has focus, the leader keys are `N` call next, `S` seat, `X` no-show, `P` ping for fill and `A` add player.
- **Sign-in:** opens your normal browser, because Google blocks sign-in inside embedded windows. The browser hands the session back on a loopback port, and the token is kept in Windows Credential Manager.
- **Focus:** the window never takes focus when shown. When a text field opens it takes focus, then hands focus back to the game window when the field closes.
- **Alerts:** "You're up" and fill pings arrive as system notifications with a chime, even while the overlay is hidden.
- **The game:** the overlay never reads, captures or injects into the game. Use windowed or borderless mode, because nothing can draw over exclusive fullscreen.

## Decisions I made where the PRD left questions open

Change any of these easily:

| Question             | Default                                                                                                                | Where                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Worlds               | One world (`WORLD=Classic`); IGN unique per world                                                                      | `wrangler.jsonc`                                           |
| Channels             | 1 to 40                                                                                                                | `LIMITS.channelMax` in `packages/protocol/src/messages.ts` |
| Who makes invites    | Admins only; the first admin comes from a seeded invite                                                                | `/api/admin/invites`                                       |
| Guild spot limit     | Counted across the whole channel, all queues; default 1 per queue, leader can change it                                | `guild_seats` table, engine `seat`                         |
| Map presets          | One map, Perilous Descent III (Octo spot 1–2, Duskmander spot 1–3); admins add, edit and delete maps on the Admin page | `migrations/0004_perilous_descent_iii.sql`                 |
| No-show              | Sends the player to the back and calls the next player (as in the PRD flow)                                            | engine `no_show`                                           |
| Fill ping            | Lasts 2 minutes, one open ping per queue                                                                               | `LIMITS.pingTtlMs`                                         |
| One queue per player | A player is in at most one queue; a leader leads at most one                                                           | `/api/queues`                                              |
| macOS overlay        | Not targeted; the Tauri app should build on macOS but is untested there                                                |                                                            |

## Performance budgets, as measured so far

| Budget                      | Target                               | Measured              | How                                                                            |
| --------------------------- | ------------------------------------ | --------------------- | ------------------------------------------------------------------------------ |
| Own action on own screen    | < 50 ms                              | 47–86 ms              | End-to-end run; includes Playwright's own polling, so the real figure is lower |
| Other players' screens      | < 300 ms p95                         | ~100–120 ms           | Local `wrangler dev`; measure again per region after deploying                 |
| Data per queue change       | < 1 KB                               | Yes (test asserts it) | Engine and backend tests                                                       |
| Member snapshot             | < 5 KB with 30 waiting               | Yes (test asserts it) | Engine tests                                                                   |
| Overlay JavaScript          | < 80 KB gzipped                      | 26.7 KB (CSS 8.4 KB)  | Build fails over budget                                                        |
| Reconnect to current state  | < 2 s                                | ~150–170 ms on reload | End-to-end run                                                                 |
| Idle network                | 1 heartbeat / 30 s                   | Yes                   | Heartbeats are answered without waking the objects                             |
| Overlay CPU, GPU and memory | < 0.5% CPU, no idle frames, < 150 MB | Not measured          | Needs a Windows PC with the game running (design doc's 1-hour test)            |

## Not done yet, or not verified here

- **Windows build:** the overlay was not compiled for Windows in this workspace, because the Windows Rust toolchain couldn't be downloaded.
  - Its Rust code type-checks against Tauri 2.13. The sign-in hand-off has tests.
  - The small Windows-only focus code (`GetForegroundWindow` / `SetForegroundWindow`) is unchecked until the first Windows build.
- **Tests not yet run:** the manual overlay test matrix (Windows 10/11, windowed or borderless, two monitors) and the load test (50 queues × 30 bots).
- **PRD phase 2/3 items not built:**
  - wait estimate (V7);
  - "this is me" for players added by hand (V8);
  - level and job filters (C9);
  - templates (C10);
  - rotation timers (M13);
  - co-leader.
- **Auto-pause:** an inactive leader's queue doesn't pause itself (open question in the design). Idle queues drop out of the lobby after 2 hours.
