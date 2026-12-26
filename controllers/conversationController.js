import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import User from '../models/User.js';
import {
  USER_PUBLIC_FIELDS,
  isValidId,
  serializeConversation,
  serializeMessage,
} from '../utils/serializers.js';

const fail = (res, message, status = 400) => res.status(status).json({ message });

export async function populateConversation(query) {
  return query
    .populate('participants', USER_PUBLIC_FIELDS)
    .populate({
      path: 'lastMessage',
      populate: { path: 'sender', select: USER_PUBLIC_FIELDS },
    });
}

export async function listConversations(req, res) {
  const conversations = await populateConversation(
    Conversation.find({ participants: req.user._id }).sort({ lastMessageAt: -1 })
  ).lean();

  res.json({
    conversations: conversations.map((c) => serializeConversation(c, req.user._id)),
  });
}

export async function getOrCreatePrivate(req, res) {
  const { userId } = req.body || {};
  if (!isValidId(userId)) return fail(res, 'Invalid user ID.');
  const myId = String(req.user._id);
  if (myId === userId) return fail(res, 'You cannot start a private chat with yourself.');

  const target = await User.findById(userId).select(USER_PUBLIC_FIELDS);
  if (!target) return fail(res, 'User not found.', 404);

  const isFriend = (req.user.friends || []).map(String).includes(userId);
  if (!isFriend) return fail(res, 'You can only start private chats with accepted friends.', 403);

  let convo = await populateConversation(
    Conversation.findOne({
      isGroup: false,
      participants: { $all: [req.user._id, target._id], $size: 2 },
    })
  );

  if (!convo) {
    const created = await Conversation.create({
      isGroup: false,
      participants: [req.user._id, target._id],
      createdBy: req.user._id,
      unreadCounts: { [myId]: 0, [userId]: 0 },
    });
    convo = await populateConversation(Conversation.findById(created._id));

    const io = req.app.get('io');
    io?.to(`user:${myId}`).emit('conversation:new', serializeConversation(convo, myId));
    io?.to(`user:${userId}`).emit('conversation:new', serializeConversation(convo, userId));
  }

  res.json({ conversation: serializeConversation(convo, myId) });
}

export async function getConversation(req, res) {
  const { conversationId } = req.params;
  if (!isValidId(conversationId)) return fail(res, 'Invalid conversation ID.');

  const convo = await populateConversation(Conversation.findById(conversationId));
  if (!convo) return fail(res, 'Conversation not found.', 404);

  const isMember = convo.participants.some((p) => String(p._id) === String(req.user._id));
  if (!isMember) return fail(res, 'You do not have access to this conversation.', 403);

  res.json({ conversation: serializeConversation(convo, req.user._id) });
}

export async function getSharedMedia(req, res) {
  const { conversationId } = req.params;
  if (!isValidId(conversationId)) return fail(res, 'Invalid conversation ID.');

  const convo = await Conversation.findById(conversationId).select('participants').lean();
  if (!convo) return fail(res, 'Conversation not found.', 404);

  const isMember = convo.participants.some((p) => String(p) === String(req.user._id));
  if (!isMember) return fail(res, 'You do not have access to this conversation.', 403);

  const messages = await Message.find({
    conversation: conversationId,
    attachments: { $exists: true, $ne: [] },
  })
    .populate('sender', USER_PUBLIC_FIELDS)
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();

  const media = [];
  for (const m of messages) {
    for (const a of m.attachments || []) {
      media.push({
        ...a,
        messageId: String(m._id),
        senderName: m.sender?.name || 'Unknown',
        createdAt: m.createdAt,
      });
    }
  }

  res.json({ media });
}

export async function markConversationRead(req, res) {
  const { conversationId } = req.params;
  if (!isValidId(conversationId)) return fail(res, 'Invalid conversation ID.');

  const convo = await Conversation.findById(conversationId);
  if (!convo) return fail(res, 'Conversation not found.', 404);

  const myId = String(req.user._id);
  const isMember = convo.participants.some((p) => String(p) === myId);
  if (!isMember) return fail(res, 'You do not have access to this conversation.', 403);

  convo.unreadCounts.set(myId, 0);
  await convo.save();

  const result = await Message.updateMany(
    { conversation: conversationId, sender: { $ne: req.user._id }, readBy: { $ne: req.user._id } },
    { $addToSet: { readBy: req.user._id, deliveredTo: req.user._id } }
  );

  if (result.modifiedCount > 0) {
    req.app.get('io')?.to(`conv:${conversationId}`).emit('messages:read', {
      conversationId,
      userId: myId,
    });
  }

  res.json({ ok: true });
}
