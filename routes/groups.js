import { Router } from 'express';
import auth from '../middleware/auth.js';
import { groupPictureUpload } from '../middleware/mediaUpload.js';
import * as c from '../controllers/groupController.js';

const r = Router();
r.use(auth);

r.post('/', groupPictureUpload, c.createGroup);
r.put('/:conversationId', groupPictureUpload, c.updateGroup);
r.post('/:conversationId/members', c.addMembers);
r.delete('/:conversationId/members/:memberId', c.removeMember);
r.post('/:conversationId/members/:memberId/promote', c.promoteMember);
r.post('/:conversationId/leave', c.leaveGroup);
r.delete('/:conversationId', c.deleteGroup);

export default r;
