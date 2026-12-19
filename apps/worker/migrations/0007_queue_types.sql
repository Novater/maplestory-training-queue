-- Spot types players can queue for (JSON array), so the lobby can rebuild after a restart.
ALTER TABLE queues ADD COLUMN types TEXT;
