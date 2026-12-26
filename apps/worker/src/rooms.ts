// Rooms keep their name and size in the queue_rooms table (migration 0015), which the lobby joins
// to the queues table when it reloads its list.

import type {Env} from './env';
import type {RoomInfo} from '@tq/protocol';

/** Save a room's name and size (as part of the queue's other updates). */
export const roomRow = (env: Env, queueId: string, room: RoomInfo) =>
  env.DB.prepare(
    'INSERT INTO queue_rooms (queue_id, room) VALUES (?, ?) ON CONFLICT(queue_id) DO UPDATE SET room = excluded.room',
  ).bind(queueId, JSON.stringify(room));
