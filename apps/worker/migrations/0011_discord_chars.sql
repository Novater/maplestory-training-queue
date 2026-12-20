-- One Discord account can hold several characters, and one character can be linked to several
-- Discord accounts (e.g. a shared account). Bot lookups and DMs go through this table.
CREATE TABLE IF NOT EXISTS discord_chars (
  discord_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (discord_id, user_id)
);
CREATE INDEX IF NOT EXISTS discord_chars_user ON discord_chars (user_id);
INSERT OR IGNORE INTO discord_chars (discord_id, user_id, created_at)
  SELECT provider_id, user_id, created_at FROM accounts WHERE provider = 'discord';
