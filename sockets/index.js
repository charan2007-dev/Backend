import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import Room from '../models/Room.js';
import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import { SESSION_COOKIE } from '../middleware/auth.js';
import { USER_PUBLIC_FIELDS, isValidId, serializeMessage } from '../utils/serializers.js';
import { filterProfanity } from '../services/profanity.js';
import { checkAndAwardBadges } from '../services/badgeService.js';
import { removeFromQueue } from '../services/matchingService.js';
import {
  getTotalOnlineCount,
  joinRoomPresence,
  leaveRoomPresence,
  registerSocket,
  removeUserFromAllRooms,
  unregisterSocket,
} from '../services/presence.js';

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

// Per-user sliding window spam prevention: max 12 messages per 10 seconds
const messageRateMap = new Map();
function isRateLimited(userId) {
  const uid = String(userId);
  const now = Date.now();
  const windowMs = 10000;
  const maxMsgs = 12;
  const list = (messageRateMap.get(uid) || []).filter((ts) => now - ts < windowMs);
  if (list.length >= maxMsgs) return true;
  list.push(now);
  messageRateMap.set(uid, list);
  return false;
}

async function authorizeRoom(roomId, userId) {
  if (!isValidId(roomId)) return { error: 'Invalid room ID.' };

  const room = await Room.findById(roomId).lean();
  if (room) {
    const uid = String(userId);
    if ((room.bannedUsers || []).map(String).includes(uid)) {
      return { error: 'You have been removed from this room.' };
    }
    const isMember =
      (room.members || []).some((m) => String(m) === uid) ||
      (room.admins || []).some((a) => String(a) === uid);
    if (room.visibility === 'private' && !isMember) {
      return { error: 'You are not authorized to access this private room.' };
    }
    const muteEntry = (room.mutedMembers || []).find((m) => String(m.userId) === uid);
    const isMuted = Boolean(muteEntry && new Date(muteEntry.until) > new Date());
    return { roomType: 'room', room, isMember, isMuted };
  }

  const convo = await Conversation.findById(roomId).lean();
  if (convo) {
    const uid = String(userId);
    const isParticipant = (convo.participants || []).some((p) => String(p) === uid);
    if (!isParticipant) {
      return { error: 'You are not authorized to access this conversation.' };
    }
    return { roomType: 'conversation', conversation: convo, isMember: true, isMuted: false };
  }

  return { error: 'Room or conversation not found.' };
}

export default function setupSockets(io) {
  io.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers.cookie);
      const token = cookies[SESSION_COOKIE];
      if (!token) return next(new Error('Unauthorized'));
      const payload = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(payload.id).select(
        'anonymousId username displayName avatar blockedUsers mutedUsers'
      );
      if (!user) return next(new Error('Unauthorized'));
      socket.user = user;
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', async (socket) => {
    const userId = String(socket.user._id);
    socket.join(`user:${userId}`);
    socket.joinedRooms = new Set();

    const becameOnline = registerSocket(userId, socket.id);
    if (becameOnline) {
      io.emit('online:count', { totalOnline: getTotalOnlineCount() });
    }

    socket.on('join_room', async ({ roomId } = {}, ack) => {
      try {
        const authResult = await authorizeRoom(roomId, userId);
        if (authResult.error) {
          socket.emit('message_error', { error: authResult.error });
          return ack?.({ ok: false, error: authResult.error });
        }

        const key = authResult.roomType === 'room' ? `room:${roomId}` : `conv:${roomId}`;
        socket.join(key);
        socket.joinedRooms.add(roomId);

        // Refresh latest displayName/avatar before adding to presence list
        const freshUser = await User.findById(userId).select('username displayName avatar').lean();
        const onlineUsers = joinRoomPresence(roomId, freshUser || socket.user);

        io.to(key).emit('online_users', { roomId, users: onlineUsers });
        socket.to(key).emit('user_joined', {
          roomId,
          user: {
            _id: userId,
            id: userId,
            username: freshUser?.username || socket.user.username,
            displayName: freshUser?.displayName || socket.user.displayName || socket.user.username,
            avatar: freshUser?.avatar || socket.user.avatar || '',
          },
        });

        ack?.({ ok: true, roomType: authResult.roomType, onlineUsers });
      } catch (err) {
        ack?.({ ok: false, error: err.message });
      }
    });

    socket.on('leave_room', ({ roomId } = {}) => {
      if (!isValidId(roomId)) return;
      socket.leave(`room:${roomId}`);
      socket.leave(`conv:${roomId}`);
      socket.joinedRooms.delete(roomId);

      const onlineUsers = leaveRoomPresence(roomId, userId);
      const typingStopPayload = {
        roomId,
        userId,
        username: socket.user.displayName || socket.user.username,
        isTyping: false,
      };
      for (const ch of [`room:${roomId}`, `conv:${roomId}`]) {
        io.to(ch).emit('online_users', { roomId, users: onlineUsers });
        socket.to(ch).emit('user_left', { roomId, userId });
        socket.to(ch).emit('typing_indicator', typingStopPayload);
      }
    });

    const handleSendMessage = async (payload = {}, ack) => {
      try {
        const {
          roomId,
          message: rawText = '',
          messageType = 'text',
          gifUrl = '',
          replyTo = null,
          clientMessageId = '',
        } = payload;

        if (isRateLimited(userId)) {
          const error = 'Slow down! You are sending messages too quickly.';
          socket.emit('message_error', { error, clientMessageId });
          return ack?.({ ok: false, error });
        }

        const authResult = await authorizeRoom(roomId, userId);
        if (authResult.error) {
          socket.emit('message_error', { error: authResult.error, clientMessageId });
          return ack?.({ ok: false, error: authResult.error });
        }

        if (authResult.roomType === 'room' && !authResult.isMember) {
          const error = 'Join the room before sending messages.';
          socket.emit('message_error', { error, clientMessageId });
          return ack?.({ ok: false, error });
        }

        if (authResult.roomType === 'conversation' && authResult.conversation.status === 'ended') {
          const error = 'This conversation has ended.';
          socket.emit('message_error', { error, clientMessageId });
          return ack?.({ ok: false, error });
        }

        if (authResult.isMuted) {
          const error = 'You are temporarily muted in this room.';
          socket.emit('message_error', { error, clientMessageId });
          return ack?.({ ok: false, error });
        }

        // Duplicate prevention via clientMessageId
        if (clientMessageId && typeof clientMessageId === 'string') {
          const existing = await Message.findOne({
            roomId,
            senderId: userId,
            clientMessageId,
          })
            .populate('senderId', USER_PUBLIC_FIELDS)
            .populate({
              path: 'replyTo',
              populate: { path: 'senderId', select: USER_PUBLIC_FIELDS },
            });
          if (existing) {
            return ack?.({ ok: true, message: serializeMessage(existing) });
          }
        }

        const isGif = messageType === 'gif' && typeof gifUrl === 'string' && /^https?:\/\//i.test(gifUrl.trim());
        const text = filterProfanity(typeof rawText === 'string' ? rawText.trim() : '');

        if (!isGif && !text) {
          const error = 'Message cannot be empty.';
          socket.emit('message_error', { error, clientMessageId });
          return ack?.({ ok: false, error });
        }
        if (text.length > 2000) {
          const error = 'Message is too long (max 2000 characters).';
          socket.emit('message_error', { error, clientMessageId });
          return ack?.({ ok: false, error });
        }

        // Validate reply target belongs to same room
        let validReplyTo = null;
        if (replyTo && isValidId(replyTo)) {
          const target = await Message.exists({ _id: replyTo, roomId });
          if (target) validReplyTo = replyTo;
        }

        // Save to MongoDB BEFORE broadcasting (never trust client-sent senderId)
        const doc = await Message.create({
          roomId,
          roomType: authResult.roomType,
          senderId: userId,
          message: isGif ? (text || '') : text,
          messageType: isGif ? 'gif' : 'text',
          gifUrl: isGif ? gifUrl.trim() : '',
          replyTo: validReplyTo,
          deliveredTo: [userId],
          readBy: [userId],
          clientMessageId: typeof clientMessageId === 'string' ? clientMessageId.slice(0, 64) : '',
        });

        await User.findByIdAndUpdate(userId, {
          $inc: { messageCount: 1 },
          lastActive: new Date(),
        });

        if (authResult.roomType === 'conversation') {
          await Conversation.findByIdAndUpdate(roomId, { lastMessageAt: doc.createdAt });
        } else {
          await Room.findByIdAndUpdate(roomId, { lastActivityAt: doc.createdAt });
        }

        await doc.populate('senderId', USER_PUBLIC_FIELDS);
        if (validReplyTo) {
          await doc.populate({
            path: 'replyTo',
            populate: { path: 'senderId', select: USER_PUBLIC_FIELDS },
          });
        }

        const serialized = serializeMessage(doc);
        const key = authResult.roomType === 'room' ? `room:${roomId}` : `conv:${roomId}`;

        // Broadcast to all authorized members in room/conversation
        io.to(key).emit('receive_message', serialized);

        // Award real server-verified badges asynchronously
        checkAndAwardBadges(userId, io).catch(() => {});

        ack?.({ ok: true, message: serialized });
      } catch (err) {
        socket.emit('message_error', { error: 'Failed to send message.' });
        ack?.({ ok: false, error: err.message });
      }
    };

    socket.on('send_message', handleSendMessage);
    socket.on('reply_message', handleSendMessage);

    socket.on('add_reaction', async ({ messageId, emoji } = {}, ack) => {
      try {
        if (!isValidId(messageId) || typeof emoji !== 'string' || !emoji.trim() || emoji.length > 12) {
          return ack?.({ ok: false, error: 'Invalid reaction.' });
        }
        const msg = await Message.findById(messageId);
        if (!msg || msg.deleted) return ack?.({ ok: false, error: 'Message not found.' });

        const authResult = await authorizeRoom(String(msg.roomId), userId);
        if (authResult.error) return ack?.({ ok: false, error: authResult.error });

        const cleanEmoji = emoji.trim();
        let entry = msg.reactions.find((r) => r.emoji === cleanEmoji);
        if (!entry) {
          msg.reactions.push({ emoji: cleanEmoji, users: [userId] });
        } else {
          const already = entry.users.some((u) => String(u) === userId);
          if (already) {
            entry.users = entry.users.filter((u) => String(u) !== userId);
            if (entry.users.length === 0) {
              msg.reactions = msg.reactions.filter((r) => r.emoji !== cleanEmoji);
            }
          } else {
            entry.users.push(userId);
          }
        }
        await msg.save();

        const reactions = msg.reactions.map((r) => ({
          emoji: r.emoji,
          users: r.users.map(String),
          count: r.users.length,
        }));

        const key = msg.roomType === 'room' ? `room:${msg.roomId}` : `conv:${msg.roomId}`;
        io.to(key).emit('message_reaction', {
          roomId: String(msg.roomId),
          messageId: String(msg._id),
          reactions,
        });

        ack?.({ ok: true, reactions });
      } catch (err) {
        ack?.({ ok: false, error: err.message });
      }
    });

    socket.on('typing_start', ({ roomId } = {}) => {
      if (!isValidId(roomId)) return;
      const payload = {
        roomId,
        userId,
        username: socket.user.displayName || socket.user.username,
        isTyping: true,
      };
      socket.to(`room:${roomId}`).emit('typing_indicator', payload);
      socket.to(`conv:${roomId}`).emit('typing_indicator', payload);
    });

    socket.on('typing_stop', ({ roomId } = {}) => {
      if (!isValidId(roomId)) return;
      const payload = {
        roomId,
        userId,
        username: socket.user.displayName || socket.user.username,
        isTyping: false,
      };
      socket.to(`room:${roomId}`).emit('typing_indicator', payload);
      socket.to(`conv:${roomId}`).emit('typing_indicator', payload);
    });

    socket.on('mark_delivered', async ({ roomId, messageIds = [] } = {}) => {
      try {
        const authResult = await authorizeRoom(roomId, userId);
        if (authResult.error) return;
        const validIds = (Array.isArray(messageIds) ? messageIds : []).filter(isValidId).slice(0, 100);
        if (!validIds.length) return;

        const result = await Message.updateMany(
          { _id: { $in: validIds }, roomId, senderId: { $ne: userId }, deliveredTo: { $ne: userId } },
          { $addToSet: { deliveredTo: userId } }
        );
        if (result.modifiedCount > 0) {
          const key = authResult.roomType === 'room' ? `room:${roomId}` : `conv:${roomId}`;
          io.to(key).emit('message_status', { roomId, messageIds: validIds, userId, status: 'delivered' });
        }
      } catch {
        // ignore non-fatal receipt errors
      }
    });

    socket.on('mark_read', async ({ roomId, messageIds = [] } = {}) => {
      try {
        const authResult = await authorizeRoom(roomId, userId);
        if (authResult.error) return;
        const filter = { roomId, senderId: { $ne: userId }, readBy: { $ne: userId } };
        const validIds = (Array.isArray(messageIds) ? messageIds : []).filter(isValidId).slice(0, 100);
        if (validIds.length) filter._id = { $in: validIds };

        const unreadDocs = await Message.find(filter).select('_id').limit(100).lean();
        if (!unreadDocs.length) return;
        const ids = unreadDocs.map((d) => String(d._id));

        await Message.updateMany(
          { _id: { $in: ids } },
          { $addToSet: { readBy: userId, deliveredTo: userId } }
        );
        const key = authResult.roomType === 'room' ? `room:${roomId}` : `conv:${roomId}`;
        io.to(key).emit('message_status', { roomId, messageIds: ids, userId, status: 'read' });
      } catch {
        // ignore non-fatal receipt errors
      }
    });

    socket.on('disconnect', () => {
      const wentOffline = unregisterSocket(userId, socket.id);
      if (wentOffline) {
        removeFromQueue(userId);
        const affectedRooms = removeUserFromAllRooms(userId);
        for (const rid of affectedRooms) {
          const onlineUsers = leaveRoomPresence(rid, userId);
          for (const ch of [`room:${rid}`, `conv:${rid}`]) {
            io.to(ch).emit('online_users', { roomId: rid, users: onlineUsers });
            io.to(ch).emit('user_left', { roomId: rid, userId });
            io.to(ch).emit('typing_indicator', {
              roomId: rid,
              userId,
              username: socket.user.displayName || socket.user.username,
              isTyping: false,
            });
          }
        }
        io.emit('online:count', { totalOnline: getTotalOnlineCount() });
      }
    });
  });
}
