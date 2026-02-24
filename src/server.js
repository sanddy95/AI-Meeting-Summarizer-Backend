import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import { WebSocketServer } from 'ws';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import { connectDB } from './config/db.js';
import { validateEnv } from './config/env.js';
import meetingsRouter from './routes/meetings.js';
import exportRouter from './routes/export.js';
import { initSocketManager } from './sockets/socketManager.js';
import {
  handleTranscriptStart,
  handleTranscriptChunk,
  handleTranscriptStop,
  handleAudioChunk
} from './sockets/transcriptHandler.js';
import {
  getAiStatus,
  checkAiConnection,
  getActiveProvider,
  getAvailableProviders,
  setActiveProvider
} from './services/aiService.js';
import { logger } from './utils/logger.js';
import mongoose from 'mongoose';

// Validate required env vars before anything else
validateEnv();

// Connect to MongoDB
await connectDB();

const app = express();
const httpServer = createServer(app);

// ─── Socket.io (for React Dashboard) ───────────────────────────────────────
const io = new SocketIOServer(httpServer, {
  cors: {
    origin: (process.env.ALLOWED_ORIGINS || 'http://localhost:5173').split(','),
    methods: ['GET', 'POST'],
    credentials: true
  },
  transports: ['websocket', 'polling'],
  pingTimeout: 60000,
  pingInterval: 25000
});

initSocketManager(io);

// Make io accessible to route handlers via req.app.get('io')
app.set('io', io);

// ─── Plain WebSocket (for Chrome Extension service worker) ─────────────────
// Extension background.js uses native WebSocket, not Socket.io
const wss = new WebSocketServer({ server: httpServer, path: '/extension' });

wss.on('connection', (wsClient) => {
  logger.info('Extension WebSocket connected');

  wsClient.on('message', async (raw) => {
    try {
      const { event, data } = JSON.parse(raw.toString());

      switch (event) {
        case 'transcript:start':
          await handleTranscriptStart(data, io);
          break;
        case 'transcript:chunk':
          await handleTranscriptChunk(data, io);
          break;
        case 'transcript:stop':
          await handleTranscriptStop(data, io);
          break;
        case 'audio:chunk':
          await handleAudioChunk(data, io);
          break;
        case 'transcript:ping':
          if (wsClient.readyState === wsClient.OPEN) {
            wsClient.send(JSON.stringify({
              event: 'transcript:pong',
              data: { meetingId: data?.meetingId, ts: Date.now() }
            }));
          }
          break;
        default:
          logger.warn(`Unknown extension event: ${event}`);
      }
    } catch (err) {
      logger.warn(`Extension WS message error: ${err.message}`);
    }
  });

  wsClient.on('close', () => logger.info('Extension WebSocket disconnected'));
  wsClient.on('error', (err) => logger.error(`Extension WS error: ${err.message}`));
})

// ─── Middleware ─────────────────────────────────────────────────────────────
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({
  origin: (process.env.ALLOWED_ORIGINS || 'http://localhost:5173').split(','),
  credentials: true
}));
app.use(express.json({ limit: '10mb' }));
app.use(morgan('combined', {
  stream: { write: (msg) => logger.info(msg.trim()) }
}));
app.use(rateLimit({
  windowMs: 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false
}));

// ─── Routes ─────────────────────────────────────────────────────────────────
app.use('/api/meetings', meetingsRouter);
app.use('/api/export', exportRouter);

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    ts: Date.now(),
    mongo: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected'
  });
});

const AI_DISABLED = process.env.DISABLE_AI === 'true';

// GET /api/status — returns cached AI status (no API call cost)
app.get('/api/status', (_req, res) => {
  res.json({
    backend: 'ok',
    mongo: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    ai: AI_DISABLED ? { status: 'disabled', model: null } : getAiStatus()
  });
});

// GET /api/status/ping — performs a live AI API connectivity check (active provider)
app.get('/api/status/ping', async (_req, res) => {
  if (AI_DISABLED) {
    return res.json({
      backend: 'ok',
      mongo: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
      ai: { status: 'disabled', model: null }
    });
  }
  const ai = await checkAiConnection();
  res.json({
    backend: 'ok',
    mongo: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    ai
  });
});

// GET /api/provider — returns the active provider and available options
app.get('/api/provider', (_req, res) => {
  res.json({
    active: getActiveProvider(),
    available: getAvailableProviders()
  });
});

// POST /api/provider — switch the active AI provider at runtime
// Body: { "provider": "kimi" | "gemini" }
app.post('/api/provider', (req, res) => {
  const { provider } = req.body;
  if (!provider || typeof provider !== 'string') {
    return res.status(400).json({ error: 'provider field is required' });
  }
  try {
    setActiveProvider(provider);
    // Trigger a connectivity check on the new provider in the background
    checkAiConnection().catch(() => {});
    res.json({ active: getActiveProvider(), available: getAvailableProviders() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Global error handler
app.use((err, _req, res, _next) => {
  logger.error(`Unhandled error: ${err.message}`);
  res.status(500).json({ error: 'Internal server error' });
});

// ─── Start ───────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3001;
httpServer.listen(PORT, () => {
  logger.info(`Server running on http://localhost:${PORT}`);
  logger.info(`Socket.io ready for React dashboard`);
  logger.info(`WebSocket ready for Chrome extension at ws://localhost:${PORT}/extension`);
  if (AI_DISABLED) {
    logger.info('AI summarization is DISABLED (DISABLE_AI=true) — transcripts only');
  } else {
    const provider = getActiveProvider();
    logger.info(`Active AI provider: ${provider}`);
    // Skip startup ping for Kimi — NVIDIA NIM has high first-request latency
    // and the ping would just timeout. Status updates after the first real call.
    if (provider !== 'kimi') {
      checkAiConnection().catch(() => {});
    }
  }
});

// ─── Graceful Shutdown ───────────────────────────────────────────────────────
async function shutdown() {
  logger.info('Shutdown signal received — closing gracefully');
  io.close();
  wss.close();
  httpServer.close(async () => {
    await mongoose.connection.close();
    logger.info('Server shut down cleanly');
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000); // Force exit after 10s
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
