-- Party logs: players who trained in the same in-game party (read off the game's party HP bars),
-- built from their saved sessions. See packages/protocol/src/party.ts.
CREATE TABLE IF NOT EXISTS party_logs (
  id TEXT PRIMARY KEY,          -- the link id (party.quest/party/<id>)
  started_at INTEGER NOT NULL,  -- first minute together (ms)
  ended_at INTEGER NOT NULL,    -- last minute together (ms)
  lead TEXT,                    -- who led the party in the game, as read
  slugs TEXT NOT NULL,          -- JSON: the sessions in it, in the order they joined
  others TEXT NOT NULL DEFAULT '[]', -- JSON: party members not on party.quest
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS party_log_sessions (log_id TEXT NOT NULL, slug TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS party_log_sessions_slug ON party_log_sessions (slug);
CREATE INDEX IF NOT EXISTS party_log_sessions_log ON party_log_sessions (log_id);
-- Each group in a party log (the same people on the same map), for group parses.
CREATE TABLE IF NOT EXISTS party_groups (
  log_id TEXT NOT NULL, map_id TEXT NOT NULL,
  size INTEGER NOT NULL,        -- how many tracked players were in it
  mins INTEGER NOT NULL,
  best INTEGER,                 -- best 10 minutes in a row of their combined EXP, per hour
  ended_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS party_groups_map ON party_groups (map_id, size, best);
CREATE INDEX IF NOT EXISTS party_groups_log ON party_groups (log_id);
-- A map run's party size at its best 10 minutes (1: solo, 2: 2–3, 4: 4–6), so parses compare
-- players in the same party size. NULL (older runs) counts as solo.
ALTER TABLE exp_runs ADD COLUMN psize INTEGER;
