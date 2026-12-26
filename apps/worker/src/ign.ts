import type {Env} from './env';

/**
 * "That's me": move an IGN that's on another account to this one (usually the same person on a
 * new device, a second invite, or Discord vs. the site). No proof is asked. Not for an admin's IGN,
 * or one that's in a queue right now. Returns an error code, or null when the name is free to use.
 */
export async function releaseIgn(
  env: Env,
  world: string,
  ign: string,
  toUserId: string | null,
): Promise<string | null> {
  const taken = await env.DB.prepare(
    'SELECT id, role FROM users WHERE world = ? AND ign_lower = ? AND id != ?',
  )
    .bind(world, ign.toLowerCase(), toUserId ?? '')
    .first<{id: string; role: string}>();
  if (!taken) return null;
  if (taken.role === 'admin') return 'ign_protected';
  const busy = await env.DB.prepare(
    "SELECT 1 AS x FROM queue_members m JOIN queues q ON q.id = m.queue_id WHERE m.user_id = ? AND q.status != 'closed' LIMIT 1",
  )
    .bind(taken.id)
    .first();
  if (busy) return 'ign_in_queue';
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE users SET ign = NULL, ign_lower = NULL WHERE id = ?',
    ).bind(taken.id),
    env.DB.prepare(
      'INSERT INTO admin_log (user_id, action, detail, at) VALUES (?, ?, ?, ?)',
    ).bind(
      toUserId ?? taken.id,
      'ign_claimed',
      `${ign} moved from another account`,
      Date.now(),
    ),
  ]);
  return null;
}
