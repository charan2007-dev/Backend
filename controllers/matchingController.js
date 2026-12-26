import {
  endRandomConversation,
  getActiveRandomConversation,
  getQueueSize,
  isInQueue,
  joinRandomQueue,
  removeFromQueue,
} from '../services/matchingService.js';
import { isValidId, serializeUser } from '../utils/serializers.js';

export async function getStatus(req, res) {
  const uid = String(req.user._id);
  const active = await getActiveRandomConversation(uid);
  if (active) {
    const partner = active.participants.find((p) => String(p._id) !== uid);
    return res.json({
      status: 'matched',
      conversationId: String(active._id),
      partner: serializeUser(partner),
      queueSize: getQueueSize(),
    });
  }
  res.json({
    status: isInQueue(uid) ? 'waiting' : 'idle',
    queueSize: getQueueSize(),
  });
}

export async function joinQueue(req, res) {
  const result = await joinRandomQueue(req.user, req.app.get('io'));
  res.json(result);
}

export async function cancelQueue(req, res) {
  removeFromQueue(req.user._id);
  res.json({ status: 'idle' });
}

export async function endChat(req, res) {
  const { conversationId } = req.body || {};
  if (!isValidId(conversationId)) {
    return res.status(400).json({ message: 'Invalid conversation ID.' });
  }
  const convo = await endRandomConversation(conversationId, req.user._id, req.app.get('io'));
  if (!convo) {
    return res.status(404).json({ message: 'Active conversation not found.' });
  }
  res.json({ ok: true, status: 'ended' });
}
