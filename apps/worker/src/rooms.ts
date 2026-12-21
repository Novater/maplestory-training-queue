// Rooms keep their name and size in a `room` column on the queues table. It's added here the
// first time it's needed, so it doesn't depend on a migration having run.

import type { Env } from './env';

let ready = false;
export async function ensureRoomColumn(env: Env): Promise<void> {
  if (ready) return;
  try {
    await env.DB.prepare('ALTER TABLE queues ADD COLUMN room TEXT').run();
  } catch {
    /* already there */
  }
  ready = true;
}
