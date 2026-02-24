import Transcript from '../models/Transcript.js';
import Meeting from '../models/Meeting.js';
import { startScheduler, stopScheduler } from '../services/summaryScheduler.js';
import { transcribeAudioChunk } from '../services/aiService.js';
import { logger } from '../utils/logger.js';

const AI_DISABLED = process.env.DISABLE_AI === 'true';

// ─── Standalone business logic ───────────────────────────────────────────────
// These are called directly by both the Socket.io handler (dashboard)
// and the plain WebSocket handler (Chrome extension).

export async function handleTranscriptStart({ meetingId, platform, title, url }, io) {
  logger.info(`[start] transcript:start received — meetingId=${meetingId} platform=${platform} title="${title}"`);
  if (!meetingId) {
    logger.warn('[start] transcript:start dropped — missing meetingId');
    return;
  }
  try {
    await Meeting.findByIdAndUpdate(meetingId, {
      status: 'recording',
      platform: platform || 'unknown',
      title: title || 'Untitled Meeting',
      url,
      startedAt: new Date()
    });
    startScheduler(meetingId, io);
    io.to(`meeting:${meetingId}`).emit('meeting:started', { meetingId, ts: Date.now() });
    logger.info(`Meeting ${meetingId} started (${platform})`);
  } catch (err) {
    logger.error(`transcript:start failed for ${meetingId}: ${err.message}`);
  }
}

export async function handleTranscriptChunk(payload, io) {
  const { meetingId, sequence, text, isFinal, confidence, timestamp } = payload;

  logger.info(`[chunk] received meetingId=${meetingId} isFinal=${isFinal} seq=${sequence} text="${String(text || '').slice(0, 60)}"`);

  if (!meetingId || !text) {
    logger.warn(`[chunk] dropped — missing meetingId or text`);
    return;
  }

  // Always echo to the dashboard room for live display (interim + final)
  io.to(`meeting:${meetingId}`).emit('transcript:chunk', payload);

  // Only persist FINAL chunks to MongoDB.
  // Interim chunks (isFinal: false) have no sequence number and are transient —
  // saving them caused silent validation failures that blocked transcript storage.
  if (!isFinal) {
    logger.debug(`[chunk] interim only — not persisting`);
    return;
  }

  try {
    const result = await Transcript.findOneAndUpdate(
      { meetingId },
      {
        $push: {
          chunks: {
            sequence: sequence || 0,
            text: text.trim(),
            isFinal: true,
            confidence: confidence ?? null,
            timestamp: timestamp ?? 0,
            capturedAt: new Date()
          }
        },
        $inc: { totalChunks: 1 },
        $set: { lastSequence: sequence || 0 }
      },
      { upsert: true, new: true }
    );

    if (result) {
      logger.info(`[chunk] saved to DB — meetingId=${meetingId} totalChunks=${result.totalChunks}`);
    } else {
      logger.warn(`[chunk] findOneAndUpdate returned null for meetingId=${meetingId}`);
    }

    // Append to denormalized fullText for fast AI summarization reads
    const doc = await Transcript.findOne({ meetingId });
    if (doc) {
      doc.fullText = doc.fullText ? `${doc.fullText} ${text.trim()}` : text.trim();
      await doc.save();
      logger.debug(`[chunk] fullText updated, length=${doc.fullText.length}`);
    }
  } catch (err) {
    logger.error(`[chunk] Failed to store chunk for meeting ${meetingId}: ${err.message}`, { stack: err.stack });
  }
}

export async function handleTranscriptStop({ meetingId, duration }, io) {
  if (!meetingId) return;
  try {
    await Meeting.findByIdAndUpdate(meetingId, {
      status: 'processing',
      endedAt: new Date(),
      duration: duration || 0
    });
    await stopScheduler(meetingId, io);
    io.to(`meeting:${meetingId}`).emit('meeting:stopped', { meetingId, duration });
    logger.info(`Meeting ${meetingId} stopped (duration: ${duration}s)`);
  } catch (err) {
    logger.error(`transcript:stop failed for ${meetingId}: ${err.message}`);
  }
}

// ─── Tab Audio Chunk ──────────────────────────────────────────────────────────

export async function handleAudioChunk({ meetingId, audioData, mimeType, index, timestamp }, io) {
  if (!meetingId || !audioData) return;

  if (AI_DISABLED) {
    logger.debug(`audio:chunk #${index} for ${meetingId} — AI disabled, skipping transcription`);
    return;
  }

  try {
    const text = await transcribeAudioChunk({ audioData, mimeType });
    if (!text || !text.trim()) return; // silence or empty

    // Persist as a final transcript chunk
    await Transcript.findOneAndUpdate(
      { meetingId },
      {
        $push: {
          chunks: {
            sequence: index,
            text: text.trim(),
            isFinal: true,
            confidence: 0.9,
            timestamp: timestamp ?? 0,
            capturedAt: new Date(),
            source: 'tab'
          }
        },
        $inc: { totalChunks: 1 }
      },
      { upsert: true }
    );

    // Append to denormalized fullText
    const doc = await Transcript.findOne({ meetingId });
    if (doc) {
      doc.fullText = doc.fullText
        ? `${doc.fullText} ${text.trim()}`
        : text.trim();
      await doc.save();
    }

    // Echo to dashboard for live transcript display
    io.to(`meeting:${meetingId}`).emit('transcript:chunk', {
      meetingId,
      sequence: index,
      text: text.trim(),
      isFinal: true,
      source: 'tab',
      timestamp
    });

    logger.debug(`Tab audio chunk #${index} transcribed for ${meetingId}: "${text.slice(0, 60)}…"`);
  } catch (err) {
    logger.error(`Audio chunk transcription failed for ${meetingId}: ${err.message}`);
  }
}

// ─── Socket.io event binding (React dashboard) ───────────────────────────────

export function handleTranscriptEvents(socket, io) {
  socket.on('transcript:start', (data) => handleTranscriptStart(data, io));
  socket.on('transcript:chunk', (data) => handleTranscriptChunk(data, io));
  socket.on('transcript:stop', (data) => handleTranscriptStop(data, io));
  socket.on('transcript:ping', ({ meetingId }) => {
    socket.emit('transcript:pong', { meetingId, ts: Date.now() });
  });
}
