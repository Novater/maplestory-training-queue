-- Code-only sign-in: each player's personal sign-in key is stored as an account of
-- provider 'key' whose provider_id is the SHA-256 of the key (the key itself is never stored).
-- Failed sign-in attempts per network address, to slow down guessing.
CREATE TABLE auth_attempts (
  ip TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX auth_attempts_ip ON auth_attempts (ip, at);
