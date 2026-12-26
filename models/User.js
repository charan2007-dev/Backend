import mongoose from 'mongoose';

const userRef = { type: mongoose.Schema.Types.ObjectId, ref: 'User' };

const badgeSchema = new mongoose.Schema({
  key: { type: String, required: true },
  label: { type: String, required: true },
  icon: { type: String, default: 'award' },
  awardedAt: { type: Date, default: Date.now },
}, { _id: false });

const schema = new mongoose.Schema({
  anonymousId: { type: String, unique: true, sparse: true, index: true },
  username: { type: String, required: true, unique: true, trim: true },
  displayName: { type: String, trim: true, maxlength: 40, default: '' },
  avatar: { type: String, default: '' },
  isAnonymous: { type: Boolean, default: true },
  badges: [badgeSchema],
  blockedUsers: [userRef],
  mutedUsers: [userRef],
  messageCount: { type: Number, default: 0 },
  roomsJoinedCount: { type: Number, default: 0 },
  roomsCreatedCount: { type: Number, default: 0 },
  randomMatchesCount: { type: Number, default: 0 },
  lastActive: { type: Date, default: Date.now },
}, { timestamps: true });

export default mongoose.model('User', schema);
