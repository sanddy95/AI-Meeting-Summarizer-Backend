import axios from 'axios';
import { buildSummaryPrompt } from '../utils/promptBuilder.js';
import { logger } from '../utils/logger.js';

// Uses NVIDIA NIM endpoint — matches the test.js sample exactly
const INVOKE_URL = process.env.KIMI_BASE_URL || 'https://integrate.api.nvidia.com/v1';
const CHAT_URL   = `${INVOKE_URL}/chat/completions`;
const MODEL_NAME = process.env.KIMI_MODEL || 'moonshotai/kimi-k2.5';

// ─── AI Status Tracker ────────────────────────────────────────────────────────
const aiStatus = {
  status: 'unknown',
  model: MODEL_NAME,
  provider: 'kimi',
  lastCheckedAt: null,
  latencyMs: null,
  error: null
};

export function getAiStatus() {
  return { ...aiStatus };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeHeaders() {
  return {
    Authorization: `Bearer ${process.env.KIMI_API_KEY}`,
    Accept: 'application/json'
  };
}

/**
 * Robust JSON extractor — handles raw JSON, markdown fences, or leading text.
 */
function extractJson(text) {
  // 1. Direct parse
  try { return JSON.parse(text); } catch (_) {}

  // 2. Strip markdown code fences (```json … ``` or ``` … ```)
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenceMatch) {
    try { return JSON.parse(fenceMatch[1].trim()); } catch (_) {}
  }

  // 3. Find outermost { … } block
  const start = text.indexOf('{');
  const end   = text.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try { return JSON.parse(text.slice(start, end + 1)); } catch (_) {}
  }

  throw new Error('Could not extract JSON from Kimi response');
}

// ─── Connectivity Check ───────────────────────────────────────────────────────

export async function checkAiConnection() {
  const start = Date.now();
  try {
    const response = await axios.post(
      CHAT_URL,
      {
        model: MODEL_NAME,
        messages: [{ role: 'user', content: 'Reply with the single word: ok' }],
        max_tokens: 5,
        temperature: 1.0,
        top_p: 1.0,
        stream: false
      },
      { headers: makeHeaders(), timeout: 60000 }
    );

    aiStatus.status = 'ok';
    aiStatus.latencyMs = Date.now() - start;
    aiStatus.lastCheckedAt = new Date().toISOString();
    aiStatus.error = null;
    logger.info(`Kimi K2.5 API reachable (${aiStatus.latencyMs}ms)`);
  } catch (err) {
    aiStatus.status = 'error';
    aiStatus.latencyMs = null;
    aiStatus.lastCheckedAt = new Date().toISOString();
    aiStatus.error = err.response?.data?.detail || err.message;
    logger.error(`Kimi K2.5 API unreachable: ${aiStatus.error}`);
  }
  return { ...aiStatus };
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
      const response = await axios.post(
        CHAT_URL,
        {
          model: MODEL_NAME,
          messages: [{ role: 'user', content: prompt }],
          max_tokens: 16384,
          temperature: 1.0,
          top_p: 1.0,
          stream: false
        },
        { headers: makeHeaders(), timeout: 120000 }
      );

      const responseText = response.data.choices?.[0]?.message?.content || '';
      const parsed = extractJson(responseText);
      const processingTimeMs = Date.now() - startTime;

      aiStatus.status = 'ok';
      aiStatus.latencyMs = processingTimeMs;
      aiStatus.lastCheckedAt = new Date().toISOString();
      aiStatus.error = null;

      logger.debug(`Kimi summarization complete in ${processingTimeMs}ms (attempt ${attempt})`);

      return {
        headline:    parsed.headline    || 'Meeting in progress',
        tldr:        parsed.tldr        || '',
        keyPoints:   Array.isArray(parsed.keyPoints)   ? parsed.keyPoints   : [],
        decisions:   Array.isArray(parsed.decisions)   ? parsed.decisions   : [],
        actionItems: Array.isArray(parsed.actionItems)
          ? parsed.actionItems.map(normalizeActionItem)
          : [],
        topics:    Array.isArray(parsed.topics)   ? parsed.topics    : [],
        sentiment: ['positive', 'neutral', 'negative', 'mixed'].includes(parsed.sentiment)
          ? parsed.sentiment : 'neutral',
        timeline:  Array.isArray(parsed.timeline) ? parsed.timeline  : [],
        processingTimeMs,
        tokensUsed: response.data.usage?.total_tokens || 0
      };
    } catch (err) {
      lastError = err;
      aiStatus.status = 'error';
      aiStatus.lastCheckedAt = new Date().toISOString();
      aiStatus.error = err.response?.data?.detail || err.message;
      aiStatus.latencyMs = null;

      logger.warn(`Kimi attempt ${attempt} failed: ${aiStatus.error}`);
      if (attempt < maxRetries) {
        await sleep(1000 * Math.pow(2, attempt - 1));
      }
    }
  }

  throw new Error(`Kimi API failed after ${maxRetries} attempts: ${lastError.message}`);
}

function normalizeActionItem(item) {
  return {
    text:     item.text     || item.action || '',
    assignee: item.assignee || item.owner  || null,
    dueDate:  item.dueDate  || item.due    || null,
    priority: ['high', 'medium', 'low'].includes(item.priority) ? item.priority : 'medium',
    completed: false
  };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
