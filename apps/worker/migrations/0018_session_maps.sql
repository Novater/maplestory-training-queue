-- Each session's main map (where it spent the most minutes), for parses and the map pages.
ALTER TABLE exp_sessions ADD COLUMN map_id TEXT;
CREATE INDEX IF NOT EXISTS exp_sessions_map ON exp_sessions (map_id, lv_from);
CREATE INDEX IF NOT EXISTS exp_sessions_ign ON exp_sessions (ign, ended_at);
