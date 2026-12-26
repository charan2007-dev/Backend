import { Router } from 'express';
import auth from '../middleware/auth.js';
import { messageAttachmentUpload } from '../middleware/mediaUpload.js';
import * as c from '../controllers/conversationController.js';
import * as m from '../controllers/messageController.js';

const r = Router();
r.use(auth);

r.get('/', c.listConversations);
r.post('/private', c.getOrCreatePrivate);
r.get('/:conversationId', c.getConversation);
r.get('/:conversationId/media', c.getSharedMedia);
r.post('/:conversationId/read', c.markConversationRead);
r.get('/:conversationId/messages', m.getMessages);
r.post('/:conversationId/messages', messageAttachmentUpload, m.sendMessage);

export default r;
