import mongoose from 'mongoose';

const userRef = { type: mongoose.Schema.Types.ObjectId, ref: 'User' };

export const ROOM_CATEGORIES = [
  'Heartbreak',
  'Friendship',
  'Movies',
  'Sports',
  'Anime',
  'Music',
  'Gaming',
  'Tech',
  'General',
];

const mutedMemberSchema = new mongoose.Schema({
  userId: { ...userRef, required: true },
  until: { type: Date, required: true },
}, { _id: false });

const schema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  slug: { type: String, required: true, unique: true, lowercase: true, index: true },
  description: { type: String, trim: true, maxlength: 300, default: '' },
  category: { type: String, enum: ROOM_CATEGORIES, default: 'General', index: true },
  avatar: { type: String, default: '' },
  creatorId: { ...userRef, default: null },
  admins: [userRef],
  members: [userRef],
  bannedUsers: [userRef],
  mutedMembers: [mutedMemberSchema],
  visibility: { type: String, enum: ['public', 'private'], default: 'public', index: true },
  roomType: { type: String, enum: ['temporary', 'permanent'], default: 'temporary', index: true },
  maxParticipants: { type: Number, default: 100, min: 2, max: 500 },
  lastActivityAt: { type: Date, default: Date.now, index: true },
  inviteCode: { type: String, default: '' },
  isDefault: { type: Boolean, default: false },
}, { timestamps: true });

schema.index({ name: 'text', description: 'text' });
schema.index({ roomType: 1, lastActivityAt: 1 });

export default mongoose.model('Room', schema);
