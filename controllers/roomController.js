import crypto from 'crypto';
import Room, { ROOM_CATEGORIES } from '../models/Room.js';
import Message from '../models/Message.js';
import User from '../models/User.js';
import {
  USER_PUBLIC_FIELDS,
  extractId,
  isValidId,
  serializeRoom,
  serializeUser,
} from '../utils/serializers.js';
import { checkAndAwardBadges } from '../services/badgeService.js';
import { clearRoomPresence, getRoomOnlineUsers, getTotalOnlineCount } from '../services/presence.js';

const fail = (res, message, status = 400) => res.status(status).json({ message });
const str = (v) => (typeof v === 'string' ? v.trim() : '');

function slugify(name) {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .slice(0, 48);
  return `${base || 'room'}-${crypto.randomBytes(2).toString('hex')}`;
}

export async function listRooms(req, res) {
  const q = str(req.query.q);
  const category = str(req.query.category);
  const visibility = str(req.query.visibility);

  const filter = {};
  if (category && category !== 'All' && ROOM_CATEGORIES.includes(category)) {
    filter.category = category;
  }
  if (visibility === 'public') {
    filter.visibility = 'public';
  } else if (!req.user) {
    filter.visibility = 'public';
  } else {
    // Authenticated anonymous users see all public rooms + private rooms they belong to
    filter.$or = [{ visibility: 'public' }, { members: req.user._id }, { admins: req.user._id }];
  }

  if (q) {
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    filter.$and = [{ $or: [{ name: regex }, { description: regex }, { category: regex }] }];
  }

  const rooms = await Room.find(filter)
    .sort({ isDefault: -1, createdAt: -1 })
    .limit(100)
    .lean();

  const uid = req.user ? String(req.user._id) : null;
  const serialized = rooms.map((r) => serializeRoom(r, uid));

  // Sort by live online count descending, then defaults first
  serialized.sort((a, b) => (b.onlineCount - a.onlineCount) || (Number(b.isDefault) - Number(a.isDefault)));

  res.json({
    rooms: serialized,
    categories: ROOM_CATEGORIES,
    totalOnline: getTotalOnlineCount(),
  });
}

export async function getRoom(req, res) {
  const { roomId } = req.params;
  const query = isValidId(roomId) ? { _id: roomId } : { slug: roomId.toLowerCase() };

  const room = await Room.findOne(query)
    .populate('creatorId', USER_PUBLIC_FIELDS)
    .populate('members', USER_PUBLIC_FIELDS)
    .populate('admins', USER_PUBLIC_FIELDS)
    .lean();

  if (!room) return fail(res, 'Room not found.', 404);

  const uid = req.user ? String(req.user._id) : '';
  const memberIds = (room.members || []).map((m) => extractId(m));
  const isMember = uid ? memberIds.includes(uid) : false;

  if (room.visibility === 'private' && !isMember) {
    return fail(res, 'This is a private room. Enter a valid invite code to join.', 403);
  }

  const serialized = serializeRoom(room, uid);
  res.json({
    room: {
      ...serialized,
      members: (room.members || []).map(serializeUser).filter(Boolean),
      adminUsers: (room.admins || []).map(serializeUser).filter(Boolean),
      onlineUsers: getRoomOnlineUsers(room._id),
      inviteCode: serialized.isAdmin ? room.inviteCode : undefined,
    },
  });
}

export async function createRoom(req, res) {
  const name = str(req.body?.name);
  const description = str(req.body?.description);
  const category = ROOM_CATEGORIES.includes(req.body?.category) ? req.body.category : 'General';
  const visibility = req.body?.visibility === 'private' ? 'private' : 'public';
  const roomType = req.body?.roomType === 'permanent' ? 'permanent' : 'temporary';
  const maxParticipants = Math.min(Math.max(Number(req.body?.maxParticipants) || 100, 2), 500);
  const avatar = req.file
    ? `/uploads/${req.file.filename}`
    : (str(req.body?.avatar).slice(0, 10) || '💬');

  if (name.length < 3 || name.length > 60) {
    return fail(res, 'Room name must be between 3 and 60 characters.');
  }
  if (description.length > 300) {
    return fail(res, 'Description must be 300 characters or fewer.');
  }

  // Prevent duplicate active room names (case-insensitive)
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const duplicate = await Room.exists({ name: new RegExp(`^${escapedName}$`, 'i') });
  if (duplicate) {
    return fail(res, 'A room with this name already exists.', 409);
  }

  const inviteCode = visibility === 'private' ? crypto.randomBytes(4).toString('hex').toUpperCase() : '';

  const room = await Room.create({
    name,
    slug: slugify(name),
    description,
    category,
    avatar,
    creatorId: req.user._id,
    admins: [req.user._id],
    members: [req.user._id],
    visibility,
    roomType,
    maxParticipants,
    lastActivityAt: new Date(),
    inviteCode,
    isDefault: false,
  });

  await User.findByIdAndUpdate(req.user._id, {
    $inc: { roomsCreatedCount: 1, roomsJoinedCount: 1 },
  });
  const io = req.app.get('io');
  await checkAndAwardBadges(req.user._id, io);

  const serialized = serializeRoom(room, req.user._id);
  if (room.visibility === 'public') {
    io?.emit('room:created', { room: { ...serialized, isMember: false, isAdmin: false } });
  }
  res.status(201).json({
    room: { ...serialized, inviteCode: room.inviteCode },
  });
}

export async function joinRoom(req, res) {
  const { roomId } = req.params;
  const query = isValidId(roomId) ? { _id: roomId } : { slug: roomId.toLowerCase() };
  const room = await Room.findOne(query);
  if (!room) return fail(res, 'Room not found.', 404);

  const uid = String(req.user._id);
  if ((room.bannedUsers || []).map(String).includes(uid)) {
    return fail(res, 'You have been removed from this room.', 403);
  }

  const alreadyMember = room.members.some((m) => String(m) === uid);
  if (!alreadyMember && room.members.length >= (room.maxParticipants || 100)) {
    return fail(res, 'This room has reached its maximum capacity.', 409);
  }
  if (!alreadyMember && room.visibility === 'private') {
    const code = str(req.body?.inviteCode).toUpperCase();
    if (!code || code !== room.inviteCode) {
      return fail(res, 'Invalid invite code for this private room.', 403);
    }
  }

  if (!alreadyMember) {
    room.members.push(req.user._id);
    room.lastActivityAt = new Date();
    await room.save();
    await User.findByIdAndUpdate(req.user._id, { $inc: { roomsJoinedCount: 1 } });
    await checkAndAwardBadges(req.user._id, req.app.get('io'));
    if (room.visibility === 'public') {
      req.app.get('io')?.emit('room:updated', { room: serializeRoom(room) });
    }
  }

  res.json({ room: serializeRoom(room, uid) });
}

export async function leaveRoom(req, res) {
  const { roomId } = req.params;
  if (!isValidId(roomId)) return fail(res, 'Invalid room ID.');
  const room = await Room.findById(roomId);
  if (!room) return fail(res, 'Room not found.', 404);

  const uid = String(req.user._id);
  room.members = room.members.filter((m) => String(m) !== uid);
  room.lastActivityAt = new Date();
  await room.save();

  // Revoke active Socket.IO access immediately
  const io = req.app.get('io');
  io?.in(`user:${uid}`).socketsLeave(`room:${roomId}`);
  if (room.visibility === 'public') {
    io?.emit('room:updated', { room: serializeRoom(room) });
  }

  res.json({ ok: true });
}

export async function updateRoom(req, res) {
  const { roomId } = req.params;
  if (!isValidId(roomId)) return fail(res, 'Invalid room ID.');
  const room = await Room.findById(roomId);
  if (!room) return fail(res, 'Room not found.', 404);

  const uid = String(req.user._id);
  if (!room.admins.some((a) => String(a) === uid)) {
    return fail(res, 'Only room admins can update room settings.', 403);
  }

  if (req.body?.name !== undefined) {
    const name = str(req.body.name);
    if (name.length < 3 || name.length > 60) return fail(res, 'Room name must be 3–60 characters.');
    room.name = name;
  }
  if (req.body?.description !== undefined) {
    room.description = str(req.body.description).slice(0, 300);
  }
  if (req.body?.category && ROOM_CATEGORIES.includes(req.body.category)) {
    room.category = req.body.category;
  }
  if (req.body?.visibility === 'public' || req.body?.visibility === 'private') {
    room.visibility = req.body.visibility;
    if (room.visibility === 'private' && !room.inviteCode) {
      room.inviteCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    }
  }
  if (req.file) {
    room.avatar = `/uploads/${req.file.filename}`;
  } else if (typeof req.body?.avatar === 'string' && req.body.avatar.trim()) {
    room.avatar = req.body.avatar.trim().slice(0, 10);
  }

  if (req.body?.maxParticipants !== undefined) {
    const cap = Number(req.body.maxParticipants);
    if (!Number.isNaN(cap)) {
      room.maxParticipants = Math.min(Math.max(Math.round(cap), 2), 500);
    }
  }
  if (req.body?.roomType === 'temporary' || req.body?.roomType === 'permanent') {
    room.roomType = req.body.roomType;
  }
  room.lastActivityAt = new Date();

  await room.save();
  const io = req.app.get('io');
  if (room.visibility === 'public') {
    io?.emit('room:updated', { room: serializeRoom(room) });
  }
  res.json({ room: { ...serializeRoom(room, uid), inviteCode: room.inviteCode } });
}

export async function deleteRoom(req, res) {
  const { roomId } = req.params;
  if (!isValidId(roomId)) return fail(res, 'Invalid room ID.');
  const room = await Room.findById(roomId);
  if (!room) return fail(res, 'Room not found.', 404);

  const uid = String(req.user._id);
  if (!room.admins.some((a) => String(a) === uid)) {
    return fail(res, 'Only room admins can delete this room.', 403);
  }

  const slug = room.slug;
  await Message.deleteMany({ roomId: room._id });
  await Room.deleteOne({ _id: room._id });
  clearRoomPresence(roomId);

  const io = req.app.get('io');
  io?.in(`room:${roomId}`).socketsLeave(`room:${roomId}`);
  io?.emit('room:deleted', { roomId: String(room._id), slug, reason: 'deleted' });

  res.json({ ok: true });
}

export async function removeRoomMember(req, res) {
  const { roomId, userId } = req.params;
  if (!isValidId(roomId) || !isValidId(userId)) return fail(res, 'Invalid ID.');
  const room = await Room.findById(roomId);
  if (!room) return fail(res, 'Room not found.', 404);

  const uid = String(req.user._id);
  if (!room.admins.some((a) => String(a) === uid)) {
    return fail(res, 'Only room admins can remove members.', 403);
  }
  if (uid === userId) return fail(res, 'Admins cannot remove themselves.');

  room.members = room.members.filter((m) => String(m) !== userId);
  if (!room.bannedUsers.some((b) => String(b) === userId)) {
    room.bannedUsers.push(userId);
  }
  await room.save();

  // Immediately kick all active sockets of the removed user from this Socket.IO room
  const io = req.app.get('io');
  io?.in(`user:${userId}`).socketsLeave(`room:${roomId}`);
  io?.to(`user:${userId}`).emit('room:kicked', { roomId: String(room._id) });
  res.json({ ok: true });
}

export async function deleteRoomMessage(req, res) {
  const { roomId, messageId } = req.params;
  if (!isValidId(roomId) || !isValidId(messageId)) return fail(res, 'Invalid ID.');
  const room = await Room.findById(roomId);
  if (!room) return fail(res, 'Room not found.', 404);

  const uid = String(req.user._id);
  const msg = await Message.findOne({ _id: messageId, roomId });
  if (!msg) return fail(res, 'Message not found.', 404);

  const isAdmin = room.admins.some((a) => String(a) === uid);
  const isOwner = String(msg.senderId) === uid;
  if (!isAdmin && !isOwner) {
    return fail(res, 'Not authorized to remove this message.', 403);
  }

  msg.deleted = true;
  msg.message = '';
  msg.gifUrl = '';
  await msg.save();

  req.app.get('io')?.to(`room:${roomId}`).emit('message:deleted', {
    roomId,
    messageId,
  });

  res.json({ ok: true });
}

export async function muteRoomMember(req, res) {
  const { roomId, userId } = req.params;
  const minutes = Math.min(Math.max(Number(req.body?.minutes) || 10, 1), 1440);
  if (!isValidId(roomId) || !isValidId(userId)) return fail(res, 'Invalid ID.');
  const room = await Room.findById(roomId);
  if (!room) return fail(res, 'Room not found.', 404);

  const uid = String(req.user._id);
  if (!room.admins.some((a) => String(a) === uid)) {
    return fail(res, 'Only room admins can mute members.', 403);
  }

  const until = new Date(Date.now() + minutes * 60 * 1000);
  room.mutedMembers = (room.mutedMembers || []).filter((m) => String(m.userId) !== userId);
  room.mutedMembers.push({ userId, until });
  await room.save();

  res.json({ ok: true, until });
}
