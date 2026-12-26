import { Router } from 'express';
import auth from '../middleware/auth.js';
import * as c from '../controllers/friendController.js';

const r = Router();
r.use(auth);

r.get('/search', c.searchUsers);
r.get('/', c.getFriends);
r.get('/requests', c.getRequests);
r.post('/requests', c.sendRequest);
r.post('/requests/:requestId/accept', c.acceptRequest);
r.post('/requests/:requestId/reject', c.rejectRequest);
r.delete('/:friendId', c.removeFriend);

export default r;
