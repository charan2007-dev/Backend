import Conversation from '../models/Conversation.js';
import Match from '../models/Match.js';
import User from '../models/User.js';
import { checkAndAwardBadges } from './badgeService.js';
import { serializeUser } from '../utils/serializers.js';

// Server-side random waiting queue: Map<userId, { userId, joinedAt, blockedSet }>
const waitingQueue = new Map();
const matchingInProgress = new Set();

export function getQueueSize() {
  return waitingQueue.size;
}

export function isInQueue(userId) {
  return waitingQueue.has(String(userId));
}

export function removeFromQueue(userId) {
  waitingQueue.delete(String(userId));
}

export async function getActiveRandomConversation(userId) {
  const uid = String(userId);
  return Conversation.findOne({
    type: 'random',
    status: 'active',
    participants: uid,
  }).populate('participants', 'anonymousId username displayName avatar');
}

/**
 * Joins the server-side waiting queue and attempts an immediate atomic match.
 * Returns { status: 'waiting' } or { status: 'matched', conversation, partner }.
 */
export async function joinRandomQueue(user, io) {
  const myId = String(user._id);

  // Prevent duplicate simultaneous match attempts for this user
  if (matchingInProgress.has(myId)) {
    return { status: 'waiting' };
  }
  matchingInProgress.add(myId);

  try {
    // Check if user already has an active random chat
    const existing = await getActiveRandomConversation(myId);
    if (existing) {
      waitingQueue.delete(myId);
      const partnerDoc = existing.participants.find((p) => String(p._id) !== myId);
      return {
        status: 'matched',
        conversation: existing,
        partner: serializeUser(partnerDoc),
      };
    }

    const myBlocked = new Set((user.blockedUsers || []).map(String));

    // Find the earliest eligible waiting user
    let candidateId = null;
    for (const [otherId, entry] of waitingQueue.entries()) {
      if (otherId === myId) continue;
      if (matchingInProgress.has(otherId)) continue;
      if (myBlocked.has(otherId) || entry.blockedSet.has(myId)) continue;

      candidateId = otherId;
      break;
    }

    if (!candidateId) {
      waitingQueue.set(myId, {
        userId: myId,
        joinedAt: Date.now(),
        blockedSet: myBlocked,
      });
      return { status: 'waiting', queueSize: waitingQueue.size };
    }

    // Lock candidate to avoid race conditions
    matchingInProgress.add(candidateId);
    waitingQueue.delete(candidateId);
    waitingQueue.delete(myId);

    try {
      // Double-check candidate doesn't already have an active random chat
      const candidateActive = await getActiveRandomConversation(candidateId);
      if (candidateActive) {
        waitingQueue.set(myId, {
          userId: myId,
          joinedAt: Date.now(),
          blockedSet: myBlocked,
        });
        return { status: 'waiting', queueSize: waitingQueue.size };
      }

      const conversation = await Conversation.create({
        participants: [user._id, candidateId],
        type: 'random',
        status: 'active',
        lastMessageAt: new Date(),
      });

      await Match.create({
        user1: user._id,
        user2: candidateId,
        conversationId: conversation._id,
        status: 'active',
      });

      await Promise.all([
        User.findByIdAndUpdate(myId, { $inc: { randomMatchesCount: 1 } }),
        User.findByIdAndUpdate(candidateId, { $inc: { randomMatchesCount: 1 } }),
      ]);

      await Promise.all([
        checkAndAwardBadges(myId, io),
        checkAndAwardBadges(candidateId, io),
      ]);

      const partnerUser = await User.findById(candidateId).select('anonymousId username displayName avatar');
      const meSerialized = serializeUser(user);
      const partnerSerialized = serializeUser(partnerUser);

      // Notify both matched users via Socket.IO
      io?.to(`user:${myId}`).emit('random:matched', {
        conversationId: String(conversation._id),
        partner: partnerSerialized,
      });
      io?.to(`user:${candidateId}`).emit('random:matched', {
        conversationId: String(conversation._id),
        partner: meSerialized,
      });

      return {
        status: 'matched',
        conversationId: String(conversation._id),
        partner: partnerSerialized,
      };
    } finally {
      matchingInProgress.delete(candidateId);
    }
  } finally {
    matchingInProgress.delete(myId);
  }
}

export async function endRandomConversation(conversationId, userId, io) {
  const uid = String(userId);
  const convo = await Conversation.findById(conversationId);
  if (!convo || convo.type !== 'random') return null;

  const isParticipant = convo.participants.some((p) => String(p) === uid);
  if (!isParticipant) return null;

  if (convo.status !== 'ended') {
    convo.status = 'ended';
    convo.endedBy = userId;
    await convo.save();

    await Match.updateOne(
      { conversationId: convo._id, status: 'active' },
      { status: 'ended', endedAt: new Date() }
    );

    io?.to(`conv:${convo._id}`).emit('random:ended', {
      conversationId: String(convo._id),
      endedBy: uid,
    });
  }

  return convo;
}
