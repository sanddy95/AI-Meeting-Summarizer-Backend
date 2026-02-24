import { GoogleGenerativeAI } from '@google/generative-ai';
import { buildSummaryPrompt } from '../utils/promptBuilder.js';
import { logger } from '../utils/logger.js';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const MODEL_NAME = process.env.GEMINI_MODEL || 'gemini-1.5-flash';

const model = genAI.getGenerativeModel({
  model: MODEL_NAME,
  generationConfig: {
    responseMimeType: 'application/json',
    temperature: parseFloat(process.env.GEMINI_TEMPERATURE || '0.2'),
    topP: 0.8,
    maxOutputTokens: parseInt(process.env.GEMINI_MAX_OUTPUT_TOKENS || '2048')
  }
});

// ─── AI Status Tracker ────────────────────────────────────────────────────────
// Updated after every real API call so the status endpoint reflects live state.
const aiStatus = {
  status: 'unknown',   // 'unknown' | 'ok' | 'error'
  model: MODEL_NAME,
  lastCheckedAt: null, // ISO string
  latencyMs: null,
  error: null
};

export function getAiStatus() {
  return { ...aiStatus };
}

/**
 * Performs a lightweight Gemini API ping to verify the key is valid.
 * Uses minimal tokens (maxOutputTokens: 5).
 * Called once on server startup and on-demand via /api/status/ping.
 */
export async function checkAiConnection() {
  const pingModel = genAI.getGenerativeModel({
    model: MODEL_NAME,
    generationConfig: { maxOutputTokens: 5, temperature: 0 }
  });
  const start = Date.now();
  try {
    await pingModel.generateContent('Reply with the single word: ok');
    aiStatus.status = 'ok';
    aiStatus.latencyMs = Date.now() - start;
    aiStatus.lastCheckedAt = new Date().toISOString();
    aiStatus.error = null;
    logger.info(`Gemini API reachable (${aiStatus.latencyMs}ms)`);
  } catch (err) {
    aiStatus.status = 'error';
    aiStatus.latencyMs = null;
    aiStatus.lastCheckedAt = new Date().toISOString();
    aiStatus.error = err.message;
    logger.error(`Gemini API unreachable: ${err.message}`);
  }
  return { ...aiStatus };
}

// ─── Audio Transcription ──────────────────────────────────────────────────────

/**
 * Transcribes a base64-encoded audio chunk (tab capture) using Gemini multimodal.
 * @param {string} audioData  Base64-encoded audio
 * @param {string} mimeType   e.g. 'audio/webm;codecs=opus'
 * @returns {Promise<string>} Transcript text, or '' for silence
 */
export async function transcribeAudioChunk({ audioData, mimeType }) {
  const transcribeModel = genAI.getGenerativeModel({
    model: MODEL_NAME,
    generationConfig: { temperature: 0, maxOutputTokens: 1024 }
  });

  const result = await transcribeModel.generateContent([
    {
      inlineData: {
        data: audioData,
        mimeType: mimeType || 'audio/webm'
      }
    },
    'Transcribe every word spoken in this audio clip exactly as heard. ' +
    'If multiple people speak, include all of them. ' +
    'Return only the raw transcript text — no labels, no timestamps, no explanations. ' +
    'If there is only silence or no speech, return an empty string.'
  ]);

  const text = result.response.text().trim();
  aiStatus.status = 'ok';
  aiStatus.lastCheckedAt = new Date().toISOString();
  aiStatus.error = null;
  return text;
}

// ─── Summarization ────────────────────────────────────────────────────────────

export async function summarizeTranscriptChunk({
  fullTranscript,
  newChunks,
  previousSummary,
  meetingContext,
  sequenceNumber
}) {
  const startTime = Date.now();
  const prompt = buildSummaryPrompt({
    fullTranscript,
    newChunks,
    previousSummary,
    meetingContext,
    sequenceNumber
  });

  const maxRetries = 3;
  let lastError;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const result = await model.generateContent(prompt);
      const responseText = result.response.text();
      const parsed = JSON.parse(responseText);
      const processingTimeMs = Date.now() - startTime;

      // Update status tracker on success
      aiStatus.status = 'ok';
      aiStatus.latencyMs = processingTimeMs;
      aiStatus.lastCheckedAt = new Date().toISOString();
      aiStatus.error = null;

      logger.debug(`Gemini summarization complete in ${processingTimeMs}ms (attempt ${attempt})`);

      return {
        headline: parsed.headline || 'Meeting in progress',
        tldr: parsed.tldr || '',
        keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [],
        decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
        actionItems: Array.isArray(parsed.actionItems)
          ? parsed.actionItems.map(normalizeActionItem)
          : [],
        topics: Array.isArray(parsed.topics) ? parsed.topics : [],
        sentiment: ['positive', 'neutral', 'negative', 'mixed'].includes(parsed.sentiment)
          ? parsed.sentiment
          : 'neutral',
        timeline: Array.isArray(parsed.timeline) ? parsed.timeline : [],
        processingTimeMs,
        tokensUsed: result.response.usageMetadata?.totalTokenCount || 0
      };
    } catch (err) {
      lastError = err;
      // Update status tracker on failure
      aiStatus.status = 'error';
      aiStatus.lastCheckedAt = new Date().toISOString();
      aiStatus.error = err.message;
      aiStatus.latencyMs = null;

      logger.warn(`Gemini attempt ${attempt} failed: ${err.message}`);
      if (attempt < maxRetries) {
        await sleep(1000 * Math.pow(2, attempt - 1));
      }
    }
  }

  throw new Error(`Gemini API failed after ${maxRetries} attempts: ${lastError.message}`);
}

function normalizeActionItem(item) {
  return {
    text: item.text || item.action || '',
    assignee: item.assignee || item.owner || null,
    dueDate: item.dueDate || item.due || null,
    priority: ['high', 'medium', 'low'].includes(item.priority) ? item.priority : 'medium',
    completed: false
  };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
