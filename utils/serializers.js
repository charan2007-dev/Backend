import mongoose from 'mongoose';
import { getRoomOnlineCount, isUserOnline } from '../services/presence.js';

export const USER_PUBLIC_FIELDS = 'anonymousId username displayName avatar badges createdAt lastActive';

export const isValidId = (id) => typeof id === 'string' && mongoose.Types.ObjectId.isValid(id);

export const extractId = (val) => {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (val._id) return String(val._id);
  if (val.id) return String(val.id);
  return String(val);
};

export const serializeUser = (u) => {
  if (!u) return null;
  const id = String(u._id || u.id);
  return {
    _id: id,
    id,
    anonymousId: u.anonymousId || id,
    username: u.username,
    displayName: u.displayName || u.username,
    avatar: u.avatar || '',
    isAnonymous: u.isAnonymous !== false,
    isOnline: isUserOnline(id),
    badges: u.badges || [],
    createdAt: u.createdAt || null,
    lastActive: u.lastActive || null,
  };
};

export const serializePrivateUser = (u) => {
  if (!u) return null;
  const base = serializeUser(u);
  return {
    ...base,
    blockedUsers: (u.blockedUsers || []).map(String),
    mutedUsers: (u.mutedUsers || []).map(String),
    messageCount: u.messageCount || 0,
    roomsJoinedCount: u.roomsJoinedCount || 0,
    roomsCreatedCount: u.roomsCreatedCount || 0,
    randomMatchesCount: u.randomMatchesCount || 0,
  };
};

export const serializeRoom = (r, currentUserId = null) => {
  if (!r) return null;
  const id = String(r._id || r.id);
  const uid = currentUserId ? String(currentUserId) : '';
  const memberIds = (r.members || []).map((m) => extractId(m));
  const adminIds = (r.admins || []).map((a) => extractId(a));
  const maxParticipants = Number(r.maxParticipants) || 100;
  return {
    _id: id,
    id,
    name: r.name,
    slug: r.slug,
    description: r.description || '',
    category: r.category || 'General',
    avatar: r.avatar || '💬',
    creatorId: r.creatorId ? extractId(r.creatorId) : null,
    creatorName:
      r.creatorId && typeof r.creatorId === 'object'
        ? r.creatorId.displayName || r.creatorId.username || null
        : null,
    admins: adminIds,
    memberCount: memberIds.length,
    onlineCount: getRoomOnlineCount(id),
    maxParticipants,
    isFull: memberIds.length >= maxParticipants,
    roomType: r.roomType || 'temporary',
    lastActivityAt: r.lastActivityAt || r.updatedAt || r.createdAt,
    isMember: uid ? memberIds.includes(uid) : false,
    isAdmin: uid ? adminIds.includes(uid) : false,
    visibility: r.visibility || 'public',
    isDefault: Boolean(r.isDefault),
    createdAt: r.createdAt,
  };
};

export const serializeMessage = (m) => {
  if (!m) return null;
  const senderId = extractId(m.senderId);
  const isPopulatedSender =
    typeof m.senderId === 'object' && m.senderId !== null && (m.senderId.username || m.senderId.displayName);

  const replyDoc =
    m.replyTo && typeof m.replyTo === 'object' && m.replyTo._id
      ? {
          _id: String(m.replyTo._id),
          senderId: extractId(m.replyTo.senderId),
          senderName:
            typeof m.replyTo.senderId === 'object' && m.replyTo.senderId !== null
              ? m.replyTo.senderId.displayName || m.replyTo.senderId.username || 'User'
              : 'User',
          message: m.replyTo.deleted ? 'Message removed' : (m.replyTo.message || (m.replyTo.messageType === 'gif' ? '[GIF]' : '')),
          messageType: m.replyTo.messageType || 'text',
        }
      : null;

  return {
    _id: String(m._id),
    id: String(m._id),
    roomId: String(m.roomId),
    roomType: m.roomType || 'room',
    senderId,
    sender: isPopulatedSender ? serializeUser(m.senderId) : { _id: senderId, id: senderId, username: 'Anonymous', displayName: 'Anonymous', avatar: '' },
    message: m.deleted ? 'This message was removed by a moderator.' : (m.message || ''),
    messageType: m.messageType || 'text',
    gifUrl: m.deleted ? '' : (m.gifUrl || ''),
    replyTo: replyDoc,
    reactions: (m.reactions || []).map((r) => ({
      emoji: r.emoji,
      users: (r.users || []).map(String),
      count: (r.users || []).length,
    })),
    deliveredTo: (m.deliveredTo || []).map(String),
    readBy: (m.readBy || []).map(String),
    deleted: Boolean(m.deleted),
    clientMessageId: m.clientMessageId || '',
    createdAt: m.createdAt,
  };
};
