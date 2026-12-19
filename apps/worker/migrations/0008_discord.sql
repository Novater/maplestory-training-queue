-- Discord bot: admin settings (channel for the live boards and fill pings, ping role)
-- and each Discord user's language for the bot's messages.
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS discord_prefs (discord_id TEXT PRIMARY KEY, locale TEXT, updated_at INTEGER NOT NULL);
