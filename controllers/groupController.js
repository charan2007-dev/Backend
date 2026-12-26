import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import User from '../models/User.js';
import {
  USER_PUBLIC_FIELDS,
  isValidId,
  serializeConversation,
  serializeMessage,
} from '../utils/serializers.js';
import { populateConversation } from './conversationController.js';

const fail = (res, message, status = 400) => res.status(status).json({ message });
const str = (v) => (typeof v === 'string' ? v.trim() : '');

function parseMemberIds(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return raw.split(',').map((s) => s.trim()).filter(Boolean);
    }
  }
  return [];
}

async function emitSystemMessage(io, convo, actor, text) {
  const sysMsg = await Message.create({
    conversation: convo._id,
    sender: actor._id,
    text,
    type: 'system',
    readBy: [actor._id],
    deliveredTo: [actor._id],
  });
  convo.lastMessage = sysMsg._id;
  convo.lastMessageAt = sysMsg.createdAt;
  await convo.save();
  await sysMsg.populate('sender', USER_PUBLIC_FIELDS);
  const serialized = serializeMessage(sysMsg);
  io?.to(`conv:${convo._id}`).emit('message:new', serialized);
  return serialized;
}

async function broadcastGroupUpdate(io, convoId, extraNotifyIds = []) {
  const convo = await populateConversation(Conversation.findById(convoId));
  if (!convo) return null;
  const targets = new Set([
    ...convo.participants.map((p) => String(p._id)),
    ...extraNotifyIds.map(String),
  ]);
  for (const uid of targets) {
    const isStillMember = convo.participants.some((p) => String(p._id) === uid);
    if (isStillMember) {
      io?.to(`user:${uid}`).emit('group:updated', serializeConversation(convo, uid));
    }
  }
  return convo;
}

function requireGroupAdmin(convo, userId) {
  if (!convo) return { error: 'Group not found.', status: 404 };
  if (!convo.isGroup) return { error: 'This conversation is not a group.', status: 400 };
  const uid = String(userId);
  const isMember = convo.participants.some((p) => String(p) === uid);
  if (!isMember) return { error: 'You are not a member of this group.', status: 403 };
  const isAdmin = convo.admins.some((a) => String(a) === uid);
  if (!isAdmin) return { error: 'Only group admins can perform this action.', status: 403 };
  return null;
}

export async function createGroup(req, res) {
  const name = str(req.body?.name);
  const description = str(req.body?.description);
  if (!name) return fail(res, 'Group name is required.');
  if (name.length > 80) return fail(res, 'Group name must be 80 characters or fewer.');
  if (description.length > 300) return fail(res, 'Description must be 300 characters or fewer.');

  const myId = String(req.user._id);
  const rawIds = parseMemberIds(req.body?.members);
  const validIds = [...new Set(rawIds.filter((id) => isValidId(id) && id !== myId))];

  const existingUsers = await User.find({ _id: { $in: validIds } }).select('_id').lean();
  const memberIds = existingUsers.map((u) => u._id);

  if (memberIds.length === 0) return fail(res, 'Select at least one friend to create a group.');

  const participants = [req.user._id, ...memberIds];
  const unreadCounts = {};
  for (const p of participants) unreadCounts[String(p)] = 0;

  const convo = await Conversation.create({
    isGroup: true,
    name,
    description,
    picture: req.file ? `/uploads/${req.file.filename}` : '',
    participants,
    admins: [req.user._id],
    createdBy: req.user._id,
    unreadCounts,
  });

  const io = req.app.get('io');
  await emitSystemMessage(io, convo, req.user, `${req.user.name} created the group "${name}".`);
  const populated = await populateConversation(Conversation.findById(convo._id));

  for (const p of populated.participants) {
    io?.to(`user:${p._id}`).emit('conversation:new', serializeConversation(populated, p._id));
  }

  res.status(201).json({ conversation: serializeConversation(populated, myId) });
}

export async function updateGroup(req, res) {
  const { conversationId } = req.params;
  if (!isValidId(conversationId)) return fail(res, 'Invalid group ID.');

  const convo = await Conversation.findById(conversationId);
  const check = requireGroupAdmin(convo, req.user._id);
  if (check) return fail(res, check.error, check.status);

  const changes = [];
  if (req.body?.name !== undefined) {
    const name = str(req.body.name);
    if (!name) return fail(res, 'Group name cannot be empty.');
    if (name.length > 80) return fail(res, 'Group name must be 80 characters or fewer.');
    if (name !== convo.name) {
      convo.name = name;
      changes.push(`renamed the group to "${name}"`);
    }
  }
  if (req.body?.description !== undefined) {
    const desc = str(req.body.description);
    if (desc.length > 300) return fail(res, 'Description must be 300 characters or fewer.');
    if (desc !== convo.description) {
      convo.description = desc;
      changes.push('updated the group description');
    }
  }
  if (req.file) {
    convo.picture = `/uploads/${req.file.filename}`;
    changes.push('updated the group picture');
  }

  await convo.save();
  const io = req.app.get('io');
  if (changes.length > 0) {
    await emitSystemMessage(io, convo, req.user, `${req.user.name} ${changes.join(' and ')}.`);
  }
  const populated = await broadcastGroupUpdate(io, convo._id);
  res.json({ conversation: serializeConversation(populated, req.user._id) });
}

export async function addMembers(req, res) {
  const { conversationId } = req.params;
  if (!isValidId(conversationId)) return fail(res, 'Invalid group ID.');

  const convo = await Conversation.findById(conversationId);
  const check = requireGroupAdmin(convo, req.user._id);
  if (check) return fail(res, check.error, check.status);

  const currentSet = new Set(convo.participants.map(String));
  const ids = parseMemberIds(req.body?.members).filter((id) => isValidId(id) && !currentSet.has(id));
  if (ids.length === 0) return fail(res, 'No new valid members to add.');

  const users = await User.find({ _id: { $in: ids } }).select(USER_PUBLIC_FIELDS).lean();
  if (users.length === 0) return fail(res, 'Users not found.', 404);

  for (const u of users) {
    convo.participants.push(u._id);
    convo.unreadCounts.set(String(u._id), 0);
  }
  await convo.save();

  const io = req.app.get('io');
  const names = users.map((u) => u.name).join(', ');
  await emitSystemMessage(io, convo, req.user, `${req.user.name} added ${names}.`);
  const populated = await broadcastGroupUpdate(io, convo._id);

  for (const u of users) {
    io?.to(`user:${u._id}`).emit('conversation:new', serializeConversation(populated, u._id));
  }

  res.json({ conversation: serializeConversation(populated, req.user._id) });
}

export async function removeMember(req, res) {
  const { conversationId, memberId } = req.params;
  if (!isValidId(conversationId) || !isValidId(memberId)) return fail(res, 'Invalid ID.');

  const convo = await Conversation.findById(conversationId);
  const check = requireGroupAdmin(convo, req.user._id);
  if (check) return fail(res, check.error, check.status);

  if (String(req.user._id) === memberId) {
    return fail(res, 'Use the leave group option to exit the group.');
  }

  const isTargetMember = convo.participants.some((p) => String(p) === memberId);
  if (!isTargetMember) return fail(res, 'User is not a member of this group.', 404);

  const removedUser = await User.findById(memberId).select('name').lean();
  convo.participants = convo.participants.filter((p) => String(p) !== memberId);
  convo.admins = convo.admins.filter((a) => String(a) !== memberId);
  convo.unreadCounts.delete(memberId);
  await convo.save();

  const io = req.app.get('io');
  await emitSystemMessage(io, convo, req.user, `${req.user.name} removed ${removedUser?.name || 'a member'}.`);
  io?.to(`user:${memberId}`).emit('group:removed', { conversationId });
  const populated = await broadcastGroupUpdate(io, convo._id);

  res.json({ conversation: serializeConversation(populated, req.user._id) });
}

export async function promoteMember(req, res) {
  const { conversationId, memberId } = req.params;
  if (!isValidId(conversationId) || !isValidId(memberId)) return fail(res, 'Invalid ID.');

  const convo = await Conversation.findById(conversationId);
  const check = requireGroupAdmin(convo, req.user._id);
  if (check) return fail(res, check.error, check.status);

  const isTargetMember = convo.participants.some((p) => String(p) === memberId);
  if (!isTargetMember) return fail(res, 'User is not a member of this group.', 404);

  if (!convo.admins.some((a) => String(a) === memberId)) {
    convo.admins.push(memberId);
    await convo.save();
    const promoted = await User.findById(memberId).select('name').lean();
    const io = req.app.get('io');
    await emitSystemMessage(io, convo, req.user, `${req.user.name} promoted ${promoted?.name || 'a member'} to admin.`);
    const populated = await broadcastGroupUpdate(io, convo._id);
    return res.json({ conversation: serializeConversation(populated, req.user._id) });
  }

  const populated = await populateConversation(Conversation.findById(convo._id));
  res.json({ conversation: serializeConversation(populated, req.user._id) });
}

export async function leaveGroup(req, res) {
  const { conversationId } = req.params;
  if (!isValidId(conversationId)) return fail(res, 'Invalid group ID.');

  const convo = await Conversation.findById(conversationId);
  if (!convo || !convo.isGroup) return fail(res, 'Group not found.', 404);

  const myId = String(req.user._id);
  if (!convo.participants.some((p) => String(p) === myId)) {
    return fail(res, 'You are not a member of this group.', 403);
  }

  convo.participants = convo.participants.filter((p) => String(p) !== myId);
  convo.admins = convo.admins.filter((a) => String(a) !== myId);
  convo.unreadCounts.delete(myId);

  const io = req.app.get('io');
  if (convo.participants.length === 0) {
    await Message.deleteMany({ conversation: conversationId });
    await convo.deleteOne();
    io?.to(`user:${myId}`).emit('group:removed', { conversationId });
    return res.json({ ok: true, deleted: true });
  }

  // Ensure at least one admin remains
  if (convo.admins.length === 0) {
    convo.admins.push(convo.participants[0]);
  }
  await convo.save();

  await emitSystemMessage(io, convo, req.user, `${req.user.name} left the group.`);
  io?.to(`user:${myId}`).emit('group:removed', { conversationId });
  await broadcastGroupUpdate(io, convo._id);

  res.json({ ok: true });
}

export async function deleteGroup(req, res) {
  const { conversationId } = req.params;
  if (!isValidId(conversationId)) return fail(res, 'Invalid group ID.');

  const convo = await Conversation.findById(conversationId);
  const check = requireGroupAdmin(convo, req.user._id);
  if (check) return fail(res, check.error, check.status);

  const memberIds = convo.participants.map(String);
  await Message.deleteMany({ conversation: conversationId });
  await convo.deleteOne();

  const io = req.app.get('io');
  for (const uid of memberIds) {
    io?.to(`user:${uid}`).emit('group:removed', { conversationId });
  }

  res.json({ ok: true });
}
