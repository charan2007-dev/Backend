import { Router } from 'express';
import auth from '../middleware/auth.js';
import * as c from '../controllers/safetyController.js';

const r = Router();
r.use(auth);

r.post('/reports', c.createReport);
r.post('/users/:userId/block', c.blockUser);
r.delete('/users/:userId/block', c.unblockUser);
r.post('/users/:userId/mute', c.toggleMuteUser);

export default r;
