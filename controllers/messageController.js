import Message from '../models/Message.js';
import Room from '../models/Room.js';
import Conversation from '../models/Conversation.js';
import {
  USER_PUBLIC_FIELDS,
  isValidId,
  serializeMessage,
} from '../utils/serializers.js';

const fail = (res, message, status = 400) => res.status(status).json({ message });

export async function getMessages(req, res) {
  const { roomId } = req.params;
  if (!isValidId(roomId)) return fail(res, 'Invalid room ID.');

  const uid = String(req.user._id);

  // Determine whether roomId belongs to a Room or a random/private Conversation
  const room = await Room.findById(roomId).select('visibility members admins bannedUsers').lean();
  let roomType = 'room';

  if (room) {
    if ((room.bannedUsers || []).map(String).includes(uid)) {
      return fail(res, 'You have been removed from this room.', 403);
    }
    const isMember =
      (room.members || []).some((m) => String(m) === uid) ||
      (room.admins || []).some((a) => String(a) === uid);
    if (room.visibility === 'private' && !isMember) {
      return fail(res, 'You do not have access to this private room.', 403);
    }
  } else {
    const convo = await Conversation.findById(roomId).select('participants').lean();
    if (!convo) return fail(res, 'Room or conversation not found.', 404);
    const isParticipant = (convo.participants || []).some((p) => String(p) === uid);
    if (!isParticipant) {
      return fail(res, 'You do not have access to this private conversation.', 403);
    }
    roomType = 'conversation';
  }

  const limit = Math.min(Number(req.query.limit) || 50, 100);
  const query = { roomId };
  if (req.query.before) {
    const d = new Date(req.query.before);
    if (!Number.isNaN(d.getTime())) query.createdAt = { $lt: d };
  }

  const docs = await Message.find(query)
    .populate('senderId', USER_PUBLIC_FIELDS)
    .populate({
      path: 'replyTo',
      populate: { path: 'senderId', select: USER_PUBLIC_FIELDS },
    })
    .sort({ createdAt: -1 })
    .limit(limit + 1)
    .lean();

  const hasMore = docs.length > limit;
  const page = hasMore ? docs.slice(0, limit) : docs;
  page.reverse();

  // Filter out messages from users blocked by the current user
  const blocked = new Set((req.user.blockedUsers || []).map(String));
  const messages = page
    .filter((m) => !blocked.has(String(m.senderId?._id || m.senderId)))
    .map(serializeMessage);

  res.json({
    roomType,
    messages,
    hasMore,
  });
}
