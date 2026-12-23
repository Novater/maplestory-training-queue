-- Session reports: each finished session gets a link (party.quest/s/<slug>) with its minute-by-minute
-- history. Kept a year now (it was 30 days), so shared links keep working.
ALTER TABLE exp_sessions ADD COLUMN slug TEXT;
ALTER TABLE exp_sessions ADD COLUMN ign TEXT;
ALTER TABLE exp_sessions ADD COLUMN avg INTEGER;
ALTER TABLE exp_sessions ADD COLUMN best INTEGER;
ALTER TABLE exp_sessions ADD COLUMN rec TEXT; -- JSON: { mn: EXP each minute, sm: deaths and level-ups, pl: places }
CREATE UNIQUE INDEX IF NOT EXISTS exp_sessions_slug ON exp_sessions (slug);
