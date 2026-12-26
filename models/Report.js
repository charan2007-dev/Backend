import mongoose from 'mongoose';

const userRef = { type: mongoose.Schema.Types.ObjectId, ref: 'User' };

const schema = new mongoose.Schema({
  reporterId: { ...userRef, required: true },
  reportedUserId: { ...userRef, required: true },
  roomId: { type: mongoose.Schema.Types.ObjectId, default: null },
  messageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', default: null },
  reason: { type: String, required: true, trim: true, maxlength: 500 },
  status: { type: String, enum: ['open', 'reviewed', 'resolved'], default: 'open' },
}, { timestamps: true });

schema.index({ status: 1, createdAt: -1 });

export default mongoose.model('Report', schema);
