import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import auth from '../middleware/auth.js';
import upload from '../middleware/upload.js';
import * as c from '../controllers/authController.js';

const sessionLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60 });
const r = Router();

r.get('/anonymous', sessionLimit, c.getOrCreateAnonymousSession);
r.get('/me', auth, c.getMe);
r.patch('/profile', auth, upload, c.updateProfile);

export default r;
