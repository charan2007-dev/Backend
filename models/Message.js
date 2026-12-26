import mongoose from 'mongoose';

const userRef = { type: mongoose.Schema.Types.ObjectId, ref: 'User' };

const reactionSchema = new mongoose.Schema({
  emoji: { type: String, required: true },
  users: [userRef],
}, { _id: false });

const schema = new mongoose.Schema({
  roomId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  roomType: { type: String, enum: ['room', 'conversation'], default: 'room', index: true },
  senderId: { ...userRef, required: true, index: true },
  message: { type: String, trim: true, maxlength: 2000, default: '' },
  messageType: { type: String, enum: ['text', 'gif', 'system'], default: 'text' },
  gifUrl: { type: String, default: '' },
  replyTo: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', default: null },
  reactions: [reactionSchema],
  deliveredTo: [userRef],
  readBy: [userRef],
  deleted: { type: Boolean, default: false },
  clientMessageId: { type: String, default: '' },
}, { timestamps: true });

schema.index({ roomId: 1, createdAt: -1 });
schema.index({ roomId: 1, senderId: 1, clientMessageId: 1 }, { sparse: true });

export default mongoose.model('Message', schema);
