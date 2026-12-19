-- One shareable sign-up link that anyone can use (each person still gets their own key).
CREATE TABLE group_links (
  token TEXT PRIMARY KEY,
  world TEXT NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,                           -- null while the link works
  uses INTEGER NOT NULL DEFAULT 0
);
