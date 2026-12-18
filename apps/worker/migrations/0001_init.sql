-- Account database (D1). Small: profiles, invites, maps and the queue index.
-- No email addresses, passwords or game data are stored.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL DEFAULT 'member',          -- member | admin
  world TEXT NOT NULL,
  ign TEXT,                                     -- null until profile setup
  ign_lower TEXT,
  job TEXT,
  level INTEGER,
  guild TEXT,
  session_gen INTEGER NOT NULL DEFAULT 0,       -- bump to sign out everywhere
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX users_ign ON users (world, ign_lower) WHERE ign_lower IS NOT NULL;

-- Google and/or Discord account ids linked to a user.
CREATE TABLE accounts (
  provider TEXT NOT NULL,                       -- google | discord | dev
  provider_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, provider_id)
);
CREATE INDEX accounts_user ON accounts (user_id);

CREATE TABLE invites (
  code TEXT PRIMARY KEY,
  created_by TEXT,                              -- null for seeded codes
  uses_left INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  grants_admin INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE maps (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slots TEXT NOT NULL,                          -- JSON: [{ "tag": "Octo spot 1" }, ...]
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- Queue index: one row per queue; the queue itself lives in its Durable Object.
CREATE TABLE queues (
  id TEXT PRIMARY KEY,
  world TEXT NOT NULL,
  channel INTEGER NOT NULL,
  map_id TEXT NOT NULL,
  map_name TEXT NOT NULL,
  leader_id TEXT NOT NULL,
  leader_ign TEXT NOT NULL,
  status TEXT NOT NULL,                         -- open | paused | closed
  slots INTEGER NOT NULL,
  party INTEGER NOT NULL,
  waiting INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_at INTEGER
);
CREATE INDEX queues_open ON queues (status, updated_at);
CREATE INDEX queues_leader ON queues (leader_id, status);

-- Players with an entry in a queue, so the overlay can find "my queue" at start.
CREATE TABLE queue_members (
  queue_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (queue_id, user_id)
);
CREATE INDEX queue_members_user ON queue_members (user_id);

CREATE TABLE subscriptions (
  user_id TEXT NOT NULL,
  queue_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, queue_id)
);
CREATE INDEX subscriptions_queue ON subscriptions (queue_id);

-- Seats per guild per queue, for the channel-wide guild spot limit.
CREATE TABLE guild_seats (
  queue_id TEXT NOT NULL,
  world TEXT NOT NULL,
  channel INTEGER NOT NULL,
  guild TEXT NOT NULL,                          -- lower case
  n INTEGER NOT NULL,
  PRIMARY KEY (queue_id, guild)
);
CREATE INDEX guild_seats_channel ON guild_seats (world, channel);

CREATE TABLE admin_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  at INTEGER NOT NULL
);
