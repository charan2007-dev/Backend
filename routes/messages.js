import { Router } from 'express';
import auth from '../middleware/auth.js';
import { getMessages } from '../controllers/messageController.js';

const r = Router();
r.get('/:roomId', auth, getMessages);

export default r;
