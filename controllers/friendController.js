import User from '../models/User.js';
import FriendRequest from '../models/FriendRequest.js';
import { USER_PUBLIC_FIELDS, isValidId, serializeUser } from '../utils/serializers.js';

const fail = (res, message, status = 400) => res.status(status).json({ message });

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function searchUsers(req, res) {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (!q) return res.json({ users: [] });

  const regex = new RegExp(escapeRegex(q), 'i');
  const myId = req.user._id;

  const users = await User.find({
    _id: { $ne: myId },
    $or: [{ username: regex }, { name: regex }],
  })
    .select(USER_PUBLIC_FIELDS)
    .limit(20)
    .lean();

  const friendIds = new Set((req.user.friends || []).map(String));
  const pendingRequests = await FriendRequest.find({
    status: 'pending',
    $or: [{ sender: myId }, { receiver: myId }],
  }).lean();

  const sentMap = new Map();
  const receivedMap = new Map();
  for (const fr of pendingRequests) {
    if (String(fr.sender) === String(myId)) sentMap.set(String(fr.receiver), String(fr._id));
    else receivedMap.set(String(fr.sender), String(fr._id));
  }

  const results = users.map((u) => {
    const id = String(u._id);
    let relation = 'none';
    let requestId = null;
    if (friendIds.has(id)) relation = 'friend';
    else if (sentMap.has(id)) {
      relation = 'sent';
      requestId = sentMap.get(id);
    } else if (receivedMap.has(id)) {
      relation = 'received';
      requestId = receivedMap.get(id);
    }
    return { ...serializeUser(u), relation, requestId };
  });

  res.json({ users: results });
}

export async function getFriends(req, res) {
  const user = await User.findById(req.user._id)
    .populate('friends', USER_PUBLIC_FIELDS)
    .lean();
  const friends = (user?.friends || []).map(serializeUser).filter(Boolean);
  res.json({ friends });
}

export async function getRequests(req, res) {
  const myId = req.user._id;
  const [incoming, outgoing] = await Promise.all([
    FriendRequest.find({ receiver: myId, status: 'pending' })
      .populate('sender', USER_PUBLIC_FIELDS)
      .sort({ createdAt: -1 })
      .lean(),
    FriendRequest.find({ sender: myId, status: 'pending' })
      .populate('receiver', USER_PUBLIC_FIELDS)
      .sort({ createdAt: -1 })
      .lean(),
  ]);

  res.json({
    incoming: incoming.filter((r) => r.sender).map((r) => ({
      id: String(r._id),
      user: serializeUser(r.sender),
      status: r.status,
      createdAt: r.createdAt,
    })),
    outgoing: outgoing.filter((r) => r.receiver).map((r) => ({
      id: String(r._id),
      user: serializeUser(r.receiver),
      status: r.status,
      createdAt: r.createdAt,
    })),
  });
}

export async function sendRequest(req, res) {
  const { userId } = req.body || {};
  if (!isValidId(userId)) return fail(res, 'Invalid user.');
  const myId = String(req.user._id);
  if (myId === userId) return fail(res, 'You cannot send a friend request to yourself.');

  const target = await User.findById(userId).select(USER_PUBLIC_FIELDS);
  if (!target) return fail(res, 'User not found.', 404);

  if ((req.user.friends || []).map(String).includes(userId)) {
    return fail(res, 'You are already friends with this user.', 409);
  }

  // Check if target already sent us a pending request
  const reverse = await FriendRequest.findOne({ sender: userId, receiver: myId });
  if (reverse && reverse.status === 'pending') {
    return fail(res, 'This user has already sent you a friend request. Check your requests.', 409);
  }

  let existing = await FriendRequest.findOne({ sender: myId, receiver: userId });
  if (existing) {
    if (existing.status === 'pending') return fail(res, 'Friend request already sent.', 409);
    existing.status = 'pending';
    await existing.save();
  } else {
    existing = await FriendRequest.create({ sender: myId, receiver: userId, status: 'pending' });
  }

  await User.findByIdAndUpdate(userId, { $addToSet: { friendRequests: req.user._id } });

  const payload = {
    id: String(existing._id),
    user: serializeUser(req.user),
    status: 'pending',
    createdAt: existing.createdAt,
  };

  req.app.get('io')?.to(`user:${userId}`).emit('friend:request', payload);

  res.status(201).json({
    request: {
      id: String(existing._id),
      user: serializeUser(target),
      status: 'pending',
      createdAt: existing.createdAt,
    },
  });
}

export async function acceptRequest(req, res) {
  const { requestId } = req.params;
  if (!isValidId(requestId)) return fail(res, 'Invalid request ID.');

  const fr = await FriendRequest.findById(requestId);
  if (!fr || fr.status !== 'pending') return fail(res, 'Friend request not found.', 404);
  if (String(fr.receiver) !== String(req.user._id)) return fail(res, 'Not authorized.', 403);

  fr.status = 'accepted';
  await fr.save();

  await Promise.all([
    User.findByIdAndUpdate(fr.sender, {
      $addToSet: { friends: fr.receiver },
      $pull: { friendRequests: fr.receiver },
    }),
    User.findByIdAndUpdate(fr.receiver, {
      $addToSet: { friends: fr.sender },
      $pull: { friendRequests: fr.sender },
    }),
  ]);

  const senderUser = await User.findById(fr.sender).select(USER_PUBLIC_FIELDS).lean();
  const io = req.app.get('io');
  io?.to(`user:${fr.sender}`).emit('friend:accepted', {
    requestId: String(fr._id),
    friend: serializeUser(req.user),
  });
  io?.to(`user:${fr.receiver}`).emit('friend:accepted', {
    requestId: String(fr._id),
    friend: serializeUser(senderUser),
  });

  res.json({ friend: serializeUser(senderUser) });
}

export async function rejectRequest(req, res) {
  const { requestId } = req.params;
  if (!isValidId(requestId)) return fail(res, 'Invalid request ID.');

  const fr = await FriendRequest.findById(requestId);
  if (!fr || fr.status !== 'pending') return fail(res, 'Friend request not found.', 404);

  const myId = String(req.user._id);
  const isReceiver = String(fr.receiver) === myId;
  const isSender = String(fr.sender) === myId;
  if (!isReceiver && !isSender) return fail(res, 'Not authorized.', 403);

  fr.status = 'rejected';
  await fr.save();
  await User.findByIdAndUpdate(fr.receiver, { $pull: { friendRequests: fr.sender } });

  const io = req.app.get('io');
  io?.to(`user:${fr.sender}`).emit('friend:rejected', { requestId: String(fr._id) });
  io?.to(`user:${fr.receiver}`).emit('friend:rejected', { requestId: String(fr._id) });

  res.json({ ok: true });
}

export async function removeFriend(req, res) {
  const { friendId } = req.params;
  if (!isValidId(friendId)) return fail(res, 'Invalid user ID.');
  const myId = String(req.user._id);

  await Promise.all([
    User.findByIdAndUpdate(myId, { $pull: { friends: friendId } }),
    User.findByIdAndUpdate(friendId, { $pull: { friends: myId } }),
    FriendRequest.deleteMany({
      $or: [
        { sender: myId, receiver: friendId },
        { sender: friendId, receiver: myId },
      ],
    }),
  ]);

  const io = req.app.get('io');
  io?.to(`user:${myId}`).emit('friend:removed', { friendId });
  io?.to(`user:${friendId}`).emit('friend:removed', { friendId: myId });

  res.json({ ok: true });
}
