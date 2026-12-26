import mongoose from 'mongoose';

const userRef = { type: mongoose.Schema.Types.ObjectId, ref: 'User' };

const schema = new mongoose.Schema({
  participants: [{ ...userRef, required: true }],
  type: { type: String, enum: ['random', 'private'], default: 'random' },
  status: { type: String, enum: ['active', 'ended'], default: 'active', index: true },
  endedBy: { ...userRef, default: null },
  lastMessageAt: { type: Date, default: Date.now },
}, { timestamps: true });

schema.index({ participants: 1, status: 1 });

export default mongoose.model('Conversation', schema);
