import jwt from 'jsonwebtoken';
import User from '../models/User.js';

export const SESSION_COOKIE = 'connectly_session';

export default async function auth(req, res, next) {
  try {
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) {
      return res.status(401).json({ message: 'Anonymous session not found.' });
    }
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(payload.id);
    if (!user) {
      return res.status(401).json({ message: 'Anonymous session expired.' });
    }
    req.user = user;
    next();
  } catch {
    res.status(401).json({ message: 'Invalid anonymous session.' });
  }
}
