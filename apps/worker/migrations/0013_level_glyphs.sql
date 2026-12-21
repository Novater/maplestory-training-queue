-- Shapes of the level digits players' overlays have learned (a 7x7-ish grid of '#' and '.').
-- A shape is shared with every overlay once two different players sent a near-identical one.
CREATE TABLE IF NOT EXISTS level_glyphs (
  digit TEXT NOT NULL,
  shape TEXT NOT NULL,
  user_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (digit, shape, user_id)
);
