import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import { SESSION_COOKIE } from '../middleware/auth.js';
import { serializePrivateUser } from '../utils/serializers.js';
import { getTotalOnlineCount } from '../services/presence.js';

const AVATAR_PRESETS = [
  '🦊', '🐼', '🐯', '🦁', '🐸', '🐙', '🦄', '🐧',
  '🐨', '🐺', '🦋', '🐬', '🦉', '🐝', '🐢', '🐼',
];

const isProd = process.env.NODE_ENV === 'production';

const cookieOptions = {
  httpOnly: true,
  sameSite: isProd ? 'none' : 'lax',
  secure: isProd,
  maxAge: 365 * 24 * 60 * 60 * 1000, // 1 year persistent anonymous session
  path: '/',
};

function signSession(userId) {
  return jwt.sign({ id: String(userId) }, process.env.JWT_SECRET, { expiresIn: '365d' });
}

async function generateUniqueUsername() {
  for (let i = 0; i < 10; i++) {
    const num = Math.floor(1000 + Math.random() * 9000);
    const candidate = `Connectly_${num}`;
    const exists = await User.exists({ username: candidate });
    if (!exists) return candidate;
  }
  return `Connectly_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

export async function getOrCreateAnonymousSession(req, res) {
  // 1. Try existing valid session cookie
  const existingToken = req.cookies?.[SESSION_COOKIE];
  if (existingToken) {
    try {
      const { id } = jwt.verify(existingToken, process.env.JWT_SECRET);
      const existingUser = await User.findById(id);
      if (existingUser) {
        existingUser.lastActive = new Date();
        await existingUser.save();
        return res.json({
          user: serializePrivateUser(existingUser),
          isNew: false,
          onlineCount: getTotalOnlineCount(),
        });
      }
    } catch {
      // Invalid or expired cookie; fall through to create a fresh anonymous identity
    }
  }

  // 2. Automatically generate a fresh anonymous identity in MongoDB
  const username = await generateUniqueUsername();
  const anonymousId = `anon_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const avatar = AVATAR_PRESETS[Math.floor(Math.random() * AVATAR_PRESETS.length)];

  const user = await User.create({
    anonymousId,
    username,
    displayName: username,
    avatar,
    isAnonymous: true,
    lastActive: new Date(),
  });

  const token = signSession(user._id);
  res.cookie(SESSION_COOKIE, token, cookieOptions);

  res.status(201).json({
    user: serializePrivateUser(user),
    isNew: true,
    onlineCount: getTotalOnlineCount(),
  });
}

export async function getMe(req, res) {
  res.json({
    user: serializePrivateUser(req.user),
    onlineCount: getTotalOnlineCount(),
  });
}

export async function updateProfile(req, res) {
  const { displayName, avatar } = req.body || {};

  if (typeof displayName === 'string') {
    const clean = displayName.trim();
    if (clean.length < 2 || clean.length > 40) {
      return res.status(400).json({ message: 'Display name must be between 2 and 40 characters.' });
    }
    req.user.displayName = clean;
  }

  if (req.file) {
    req.user.avatar = `/uploads/${req.file.filename}`;
  } else if (typeof avatar === 'string' && avatar.trim()) {
    const cleanAvatar = avatar.trim();
    if (cleanAvatar.length <= 200) {
      req.user.avatar = cleanAvatar;
    }
  }

  req.user.lastActive = new Date();
  await req.user.save();

  res.json({ user: serializePrivateUser(req.user) });
}
