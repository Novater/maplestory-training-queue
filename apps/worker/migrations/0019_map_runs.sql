-- Each map within a session (its visits added together), for parses taken over the best 10 minutes
-- on a map rather than the session's average. Filled when a session is saved; older sessions are
-- filled in by the worker the first time they're needed (exp_sessions.runs is NULL until then).
CREATE TABLE IF NOT EXISTS exp_runs (
  slug TEXT NOT NULL,         -- the session's report id
  user_id TEXT NOT NULL,
  ign TEXT,
  map_id TEXT NOT NULL,
  lv INTEGER NOT NULL,        -- level at the first minute on this map
  mins INTEGER NOT NULL,      -- minutes there with a reading
  g INTEGER NOT NULL,         -- EXP earned there
  avg INTEGER NOT NULL,       -- average EXP/hr there
  best INTEGER,               -- best 10 minutes in a row there, as EXP/hr (NULL if never 10 in a row)
  best_at INTEGER,            -- minute that stretch starts
  ended_at INTEGER NOT NULL   -- the session's end, for keeping a year like the session
);
CREATE INDEX IF NOT EXISTS exp_runs_map ON exp_runs (map_id, best);
CREATE INDEX IF NOT EXISTS exp_runs_slug ON exp_runs (slug);
ALTER TABLE exp_sessions ADD COLUMN runs INTEGER; -- how many runs were saved (NULL: not worked out yet)
