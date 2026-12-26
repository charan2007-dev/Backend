import mongoose from 'mongoose';

const userRef = { type: mongoose.Schema.Types.ObjectId, ref: 'User' };

const schema = new mongoose.Schema({
  user1: { ...userRef, required: true },
  user2: { ...userRef, required: true },
  conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
  status: { type: String, enum: ['active', 'ended'], default: 'active' },
  endedAt: { type: Date, default: null },
}, { timestamps: true });

schema.index({ conversationId: 1 });

export default mongoose.model('Match', schema);
