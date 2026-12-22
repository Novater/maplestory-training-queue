-- A room's name and size, for the lobby (rooms are queues without a waiting line). A table of its
-- own, so this migration is safe to run whatever state the queues table is in.
CREATE TABLE IF NOT EXISTS queue_rooms (
  queue_id TEXT PRIMARY KEY,
  room TEXT NOT NULL
);
