import 'dotenv/config';
import http from 'http';
import express from 'express';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { Server as SocketIOServer } from 'socket.io';
import connectDB from './config/db.js';
import { startRoomCleanupJob } from './services/roomCleanupService.js';
import authRoutes from './routes/auth.js';
import roomRoutes from './routes/rooms.js';
import messageRoutes from './routes/messages.js';
import matchingRoutes from './routes/matching.js';
import safetyRoutes from './routes/safety.js';
import gifRoutes from './routes/gifs.js';
import setupSockets from './sockets/index.js';
import dns from 'node:dns';

dns.setServers(['8.8.8.8', '1.1.1.1']);

if (!process.env.MONGO_URI || !process.env.JWT_SECRET) {
  throw new Error('Set MONGO_URI and JWT_SECRET in server/.env');
}

const app = express();
const server = http.createServer(app);

const allowedOrigins = (process.env.CLIENT_URL || 'http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

// Trust proxy in production (Render / Vercel) for secure cookies & rate limiting
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// Strict CORS with credentials for cross-origin Vercel -> Render deployment
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (allowedOrigins.includes(origin) || process.env.NODE_ENV !== 'production')) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const io = new SocketIOServer(server, {
  cors: {
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin) || process.env.NODE_ENV !== 'production') {
        callback(null, true);
      } else {
        callback(new Error('CORS blocked'));
      }
    },
    credentials: true,
  },
});

app.set('io', io);
setupSockets(io);

app.use(express.json({ limit: '1mb' }), cookieParser());
app.use('/uploads', express.static('uploads'));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 200,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api', apiLimiter);

app.get('/api/health', (req, res) => res.json({ status: 'ok', service: 'connectly' }));
app.use('/api/auth', authRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/matching', matchingRoutes);
app.use('/api', safetyRoutes);
app.use('/api/gifs', gifRoutes);

app.use((err, req, res, next) => {
  const status =
    err.code === 11000 ? 409 :
    err.code === 'LIMIT_FILE_SIZE' ? 413 :
    err.code === 'LIMIT_FILE_COUNT' ? 400 :
    err.status || 500;
  if (status === 500) console.error(err);
  const message =
    status === 409 ? 'That value is already in use.' :
    err.code === 'LIMIT_FILE_SIZE' ? 'File is too large.' :
    status === 500 ? 'Something went wrong.' :
    err.message;
  res.status(status).json({ message });
});

await connectDB();
startRoomCleanupJob(io);

const port = process.env.PORT || 5000;
server.listen(port, () => console.log(`Connectly API & Socket.IO running on port ${port}`));
