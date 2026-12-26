import { Router } from 'express';
import auth from '../middleware/auth.js';
import * as c from '../controllers/matchingController.js';

const r = Router();
r.use(auth);

r.get('/status', c.getStatus);
r.post('/join', c.joinQueue);
r.post('/cancel', c.cancelQueue);
r.post('/end', c.endChat);

export default r;
