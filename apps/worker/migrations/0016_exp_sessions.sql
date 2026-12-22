-- Finished EXP sessions, for "your past sessions" and the room meter's "Today". Kept 30 days.
CREATE TABLE IF NOT EXISTS exp_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  act_ms INTEGER NOT NULL,      -- time actually sharing (pauses and gaps left out)
  g INTEGER NOT NULL,           -- EXP earned
  gained_pct REAL NOT NULL,
  lv_from INTEGER NOT NULL,
  lv_to INTEGER NOT NULL,
  deaths INTEGER NOT NULL DEFAULT 0,
  place TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS exp_sessions_user ON exp_sessions (user_id, ended_at);
