/**
 * aiService.js — Provider router for AI summarization.
 * Delegates to geminiService or kimiService based on the active provider.
 * The active provider can be changed at runtime via POST /api/provider.
 */

import * as geminiService from './geminiService.js';
import * as kimiService from './kimiService.js';
import { logger } from '../utils/logger.js';

// Audio transcription always uses Gemini (multimodal audio support).
// Kimi/NVIDIA NIM does not expose an audio transcription endpoint in our setup.

const PROVIDERS = {
  gemini: geminiService,
  kimi: kimiService
};

let activeProvider = process.env.AI_PROVIDER || 'gemini';

// Normalise to a known provider; fall back to gemini if misconfigured
if (!PROVIDERS[activeProvider]) {
  logger.warn(`Unknown AI_PROVIDER "${activeProvider}", falling back to gemini`);
  activeProvider = 'gemini';
}

function getService() {
  return PROVIDERS[activeProvider];
}

export function getActiveProvider() {
  return activeProvider;
}

export function getAvailableProviders() {
  return Object.keys(PROVIDERS);
}

/**
 * Switches the active provider at runtime.
 * @param {string} provider - 'gemini' | 'kimi'
 */
export function setActiveProvider(provider) {
  if (!PROVIDERS[provider]) {
    throw new Error(
      `Unknown provider "${provider}". Valid options: ${Object.keys(PROVIDERS).join(', ')}`
    );
  }
  activeProvider = provider;
  logger.info(`AI provider switched to: ${provider}`);
}

export function getAiStatus() {
  const status = getService().getAiStatus();
  return { ...status, provider: activeProvider };
}

export async function checkAiConnection() {
  const status = await getService().checkAiConnection();
  return { ...status, provider: activeProvider };
}

export async function summarizeTranscriptChunk(opts) {
  return getService().summarizeTranscriptChunk(opts);
}

/**
 * Transcribes a base64 audio chunk using Gemini multimodal API.
 * Always routes through geminiService regardless of the active summarization provider.
 */
export async function transcribeAudioChunk(opts) {
  return geminiService.transcribeAudioChunk(opts);
}
