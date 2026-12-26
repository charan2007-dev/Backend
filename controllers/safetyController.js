import Report from '../models/Report.js';
import User from '../models/User.js';
import { isValidId, serializePrivateUser } from '../utils/serializers.js';

const fail = (res, message, status = 400) => res.status(status).json({ message });

export async function createReport(req, res) {
  const { reportedUserId, roomId, messageId, reason } = req.body || {};
  if (!isValidId(reportedUserId)) return fail(res, 'Invalid user ID.');
  if (String(reportedUserId) === String(req.user._id)) {
    return fail(res, 'You cannot report yourself.');
  }
  const cleanReason = typeof reason === 'string' ? reason.trim() : '';
  if (cleanReason.length < 3 || cleanReason.length > 500) {
    return fail(res, 'Please provide a reason (3–500 characters).');
  }

  const report = await Report.create({
    reporterId: req.user._id,
    reportedUserId,
    roomId: isValidId(roomId) ? roomId : null,
    messageId: isValidId(messageId) ? messageId : null,
    reason: cleanReason,
  });

  res.status(201).json({
    report: {
      _id: String(report._id),
      status: report.status,
      createdAt: report.createdAt,
    },
    message: 'Report submitted. Thank you for helping keep Connectly safe.',
  });
}

export async function blockUser(req, res) {
  const { userId } = req.params;
  if (!isValidId(userId)) return fail(res, 'Invalid user ID.');
  if (userId === String(req.user._id)) return fail(res, 'You cannot block yourself.');

  const target = await User.findById(userId).select('_id');
  if (!target) return fail(res, 'User not found.', 404);

  if (!req.user.blockedUsers.some((b) => String(b) === userId)) {
    req.user.blockedUsers.push(userId);
    await req.user.save();
  }

  res.json({
    user: serializePrivateUser(req.user),
    message: 'User blocked successfully.',
  });
}

export async function unblockUser(req, res) {
  const { userId } = req.params;
  if (!isValidId(userId)) return fail(res, 'Invalid user ID.');

  req.user.blockedUsers = req.user.blockedUsers.filter((b) => String(b) !== userId);
  await req.user.save();

  res.json({
    user: serializePrivateUser(req.user),
    message: 'User unblocked.',
  });
}

export async function toggleMuteUser(req, res) {
  const { userId } = req.params;
  if (!isValidId(userId)) return fail(res, 'Invalid user ID.');

  const isMuted = (req.user.mutedUsers || []).some((m) => String(m) === userId);
  if (isMuted) {
    req.user.mutedUsers = req.user.mutedUsers.filter((m) => String(m) !== userId);
  } else {
    req.user.mutedUsers.push(userId);
  }
  await req.user.save();

  res.json({
    user: serializePrivateUser(req.user),
    muted: !isMuted,
  });
}
