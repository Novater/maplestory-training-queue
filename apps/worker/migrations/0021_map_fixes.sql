-- Map corrections: a player picked another map than the one read off their minimap.
-- Once 2 different players fix the same read to the same map (or an admin approves one), it's a rule
-- every overlay downloads.
CREATE TABLE IF NOT EXISTS map_fixes (
  read_key TEXT NOT NULL,     -- the minimap read, boiled down (protocol readKey)
  read_text TEXT NOT NULL,    -- one example of the read as it came, for the admin page
  guess TEXT NOT NULL,        -- the map we guessed ('' for town / not placed)
  map_id TEXT NOT NULL,       -- the map the player picked
  user_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (read_key, user_id)
);
CREATE TABLE IF NOT EXISTS map_rules (
  read_key TEXT PRIMARY KEY,
  map_id TEXT NOT NULL,
  how TEXT NOT NULL,          -- 'players' or 'admin'
  at INTEGER NOT NULL
);
