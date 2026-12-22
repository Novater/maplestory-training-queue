-- Shared level-digit shapes players said were wrong (they corrected the level the overlay read
-- with one). A shape two different players report as wrong for a digit stops being shared.
CREATE TABLE IF NOT EXISTS level_glyphs_wrong (
  digit TEXT NOT NULL,
  shape TEXT NOT NULL,
  user_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (digit, shape, user_id)
);
