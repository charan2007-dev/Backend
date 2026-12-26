import User from '../models/User.js';

export const BADGE_DEFINITIONS = {
  first_message: { key: 'first_message', label: 'First Message', icon: 'message' },
  first_room: { key: 'first_room', label: 'First Room Joined', icon: 'door' },
  regular_chatter: { key: 'regular_chatter', label: 'Regular Chatter', icon: 'flame' },
  room_creator: { key: 'room_creator', label: 'Room Creator', icon: 'crown' },
  conversation_starter: { key: 'conversation_starter', label: 'Conversation Starter', icon: 'sparkles' },
  social_butterfly: { key: 'social_butterfly', label: 'Social Butterfly', icon: 'heart' },
};

/**
 * Evaluates and awards badges based on real server-verified user counters.
 * Returns array of newly awarded badge objects (empty if none).
 */
export async function checkAndAwardBadges(userId, io = null) {
  const user = await User.findById(userId);
  if (!user) return [];

  const owned = new Set((user.badges || []).map((b) => b.key));
  const newlyAwarded = [];

  const maybeAward = (key, condition) => {
    if (condition && !owned.has(key)) {
      const def = BADGE_DEFINITIONS[key];
      const badge = { ...def, awardedAt: new Date() };
      user.badges.push(badge);
      newlyAwarded.push(badge);
      owned.add(key);
    }
  };

  maybeAward('first_message', user.messageCount >= 1);
  maybeAward('regular_chatter', user.messageCount >= 25);
  maybeAward('first_room', user.roomsJoinedCount >= 1);
  maybeAward('room_creator', user.roomsCreatedCount >= 1);
  maybeAward('conversation_starter', user.randomMatchesCount >= 1);
  maybeAward('social_butterfly', user.roomsJoinedCount >= 5 || user.randomMatchesCount >= 5);

  if (newlyAwarded.length > 0) {
    await user.save();
    io?.to(`user:${userId}`).emit('badge:awarded', { badges: newlyAwarded });
  }

  return newlyAwarded;
}
