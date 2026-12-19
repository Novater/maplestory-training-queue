-- One-time sign-in links the Discord bot hands out ("Open the overlay"): each works once.
CREATE TABLE IF NOT EXISTS magic_links (nonce TEXT PRIMARY KEY, used_at INTEGER NOT NULL);
