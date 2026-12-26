import Room from '../models/Room.js';
import Message from '../models/Message.js';
import { clearRoomPresence, getRoomOnlineCount } from './presence.js';

export const INACTIVITY_LIMIT_MS = 60 * 60 * 1000; // 1 hour
export const CLEANUP_INTERVAL_MS = 5 * 60 * 1000; // Check every 5 minutes

let isRunning = false;
let cleanupTimer = null;

/**
 * Deletes ONLY temporary rooms (`roomType: 'temporary'`) that have:
 *  - zero active online participants, AND
 *  - `lastActivityAt` older than `inactivityMs` (default: 1 hour).
 * Never touches permanent rooms, private conversations, group chats, or users.
 */
export async function cleanupInactiveRooms({ io = null, inactivityMs = INACTIVITY_LIMIT_MS } = {}) {
  if (isRunning) return { skipped: true, deletedRoomIds: [] };
  isRunning = true;
  const deletedRoomIds = [];

  try {
    const cutoff = new Date(Date.now() - inactivityMs);
    const candidates = await Room.find({
      roomType: 'temporary',
      lastActivityAt: { $lte: cutoff },
    }).select('_id name slug lastActivityAt').lean();

    for (const room of candidates) {
      const roomId = String(room._id);
      if (getRoomOnlineCount(roomId) > 0) continue;

      await Message.deleteMany({ roomId: room._id });
      const res = await Room.deleteOne({ _id: room._id, roomType: 'temporary' });
      if (res.deletedCount > 0) {
        clearRoomPresence(roomId);
        io?.in(`room:${roomId}`).socketsLeave(`room:${roomId}`);
        io?.emit('room:deleted', { roomId, slug: room.slug, reason: 'inactivity' });
        deletedRoomIds.push(roomId);
      }
    }

    if (deletedRoomIds.length > 0) {
      console.log(`[cleanup] Deleted ${deletedRoomIds.length} inactive temporary room(s).`);
    }

    return { skipped: false, deletedRoomIds };
  } catch (err) {
    console.error('[cleanup] Room cleanup failed:', err);
    return { skipped: false, error: err.message, deletedRoomIds };
  } finally {
    isRunning = false;
  }
}

export function startRoomCleanupJob(io) {
  if (cleanupTimer) return cleanupTimer; // Prevent duplicate background jobs

  // Run once on startup to clean rooms that expired while the server was stopped
  cleanupInactiveRooms({ io }).catch(() => {});

  cleanupTimer = setInterval(() => {
    cleanupInactiveRooms({ io }).catch(() => {});
  }, CLEANUP_INTERVAL_MS);

  if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();
  return cleanupTimer;
}

export function stopRoomCleanupJob() {
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
}
