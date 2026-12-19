-- When a player last opened the app (updated at most once an hour), for the admin's player list.
ALTER TABLE users ADD COLUMN last_seen INTEGER;
