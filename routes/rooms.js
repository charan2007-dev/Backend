import { Router } from 'express';
import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import auth, { SESSION_COOKIE } from '../middleware/auth.js';
import { groupPictureUpload } from '../middleware/mediaUpload.js';
import * as c from '../controllers/roomController.js';

async function optionalAuth(req, res, next) {
  try {
    const token = req.cookies?.[SESSION_COOKIE];
    if (token) {
      const payload = jwt.verify(token, process.env.JWT_SECRET);
      req.user = await User.findById(payload.id);
    }
  } catch {
    // proceed as unauthenticated viewer for public room browsing
  }
  next();
}

const r = Router();

r.get('/', optionalAuth, c.listRooms);
r.post('/', auth, groupPictureUpload, c.createRoom);
r.get('/:roomId', optionalAuth, c.getRoom);
r.patch('/:roomId', auth, groupPictureUpload, c.updateRoom);
r.delete('/:roomId', auth, c.deleteRoom);
r.post('/:roomId/join', auth, c.joinRoom);
r.post('/:roomId/leave', auth, c.leaveRoom);
r.delete('/:roomId/members/:userId', auth, c.removeRoomMember);
r.post('/:roomId/members/:userId/mute', auth, c.muteRoomMember);
r.delete('/:roomId/messages/:messageId', auth, c.deleteRoomMessage);

export default r;
