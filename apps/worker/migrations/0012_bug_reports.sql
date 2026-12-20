-- Problem reports from players (for now: the EXP reader). The picture is the part of the game
-- window the reader looked at; info is what it read, why it failed, window size and browser.
CREATE TABLE IF NOT EXISTS bug_reports (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  ign TEXT,
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  note TEXT,
  info TEXT NOT NULL,
  image TEXT
);
CREATE INDEX IF NOT EXISTS bug_reports_at ON bug_reports (created_at);
