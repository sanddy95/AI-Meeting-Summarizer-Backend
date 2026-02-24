import { summarizeTranscriptChunk } from './aiService.js';
import Transcript from '../models/Transcript.js';
import Summary from '../models/Summary.js';
import Meeting from '../models/Meeting.js';
import { logger } from '../utils/logger.js';

const SUMMARIZE_INTERVAL_MS = parseInt(process.env.SUMMARIZE_INTERVAL_MS || '30000');
const MIN_NEW_WORDS = parseInt(process.env.MIN_NEW_WORDS_TO_SUMMARIZE || '50');
const AI_DISABLED = process.env.DISABLE_AI === 'true';

// Map of meetingId -> { intervalId, lastProcessedSequence, sequenceCounter }
const activeSchedulers = new Map();

export function startScheduler(meetingId, io) {
  if (AI_DISABLED) {
    logger.info(`AI disabled — skipping summarization scheduler for meeting ${meetingId}`);
    return;
  }
  if (activeSchedulers.has(meetingId)) return;

  const state = { lastProcessedSequence: 0, sequenceCounter: 0 };
  const intervalId = setInterval(
    () => runSummarizationCycle(meetingId, state, io),
    SUMMARIZE_INTERVAL_MS
  );

  activeSchedulers.set(meetingId, { intervalId, state });
  logger.info(`Summarization scheduler started for meeting ${meetingId}`);
}

export async function stopScheduler(meetingId, io) {
  if (AI_DISABLED) {
    // No scheduler running — just mark the meeting as completed
    await Meeting.findByIdAndUpdate(meetingId, { status: 'completed' });
    logger.info(`Meeting ${meetingId} marked completed (AI disabled)`);
    return;
  }

  const scheduler = activeSchedulers.get(meetingId);
  if (!scheduler) return;

  clearInterval(scheduler.intervalId);
  activeSchedulers.delete(meetingId);
  logger.info(`Scheduler stopped for meeting ${meetingId}, running final summarization`);

  // Run one final summarization covering the entire meeting
  await runFinalSummarization(meetingId, scheduler.state, io);
}

async function runSummarizationCycle(meetingId, state, io) {
  try {
    const transcript = await Transcript.findOne({ meetingId }).lean();
    if (!transcript || !transcript.chunks.length) return;

    const newChunks = transcript.chunks.filter(
      c => c.sequence > state.lastProcessedSequence && c.isFinal
    );

    if (!newChunks.length) return;

    const newWordCount = newChunks.reduce(
      (acc, c) => acc + c.text.split(/\s+/).filter(Boolean).length,
      0
    );

    if (newWordCount < MIN_NEW_WORDS) {
      logger.debug(`Skipping summarization — only ${newWordCount} new words (min: ${MIN_NEW_WORDS})`);
      return;
    }

    const [previousSummary, meeting] = await Promise.all([
      Summary.findOne({ meetingId }).sort({ sequenceNumber: -1 }).lean(),
      Meeting.findById(meetingId).lean()
    ]);

    state.sequenceCounter += 1;

    const summaryData = await summarizeTranscriptChunk({
      fullTranscript: transcript.fullText,
      newChunks: newChunks.map(c => c.text).join(' '),
      previousSummary: previousSummary?.content || null,
      meetingContext: { title: meeting?.title, platform: meeting?.platform },
      sequenceNumber: state.sequenceCounter
    });

    const lastNewChunk = newChunks[newChunks.length - 1];
    const savedSummary = await Summary.create({
      meetingId,
      type: 'incremental',
      sequenceNumber: state.sequenceCounter,
      transcriptRangeStart: state.lastProcessedSequence + 1,
      transcriptRangeEnd: lastNewChunk?.sequence || 0,
      content: {
        headline: summaryData.headline,
        tldr: summaryData.tldr,
        keyPoints: summaryData.keyPoints,
        decisions: summaryData.decisions,
        actionItems: summaryData.actionItems,
        topics: summaryData.topics,
        sentiment: summaryData.sentiment,
        timeline: summaryData.timeline
      },
      processingTimeMs: summaryData.processingTimeMs,
      tokensUsed: summaryData.tokensUsed
    });

    state.lastProcessedSequence = lastNewChunk?.sequence || state.lastProcessedSequence;

    io.to(`meeting:${meetingId}`).emit('summary:updated', {
      meetingId,
      summary: savedSummary.toJSON(),
      type: 'incremental'
    });

    logger.info(`Summary #${state.sequenceCounter} generated for meeting ${meetingId}`);
  } catch (err) {
    logger.error(`Summarization cycle failed for ${meetingId}: ${err.message}`);
    io.to(`meeting:${meetingId}`).emit('summary:error', {
      meetingId,
      error: err.message
    });
  }
}

// ─── On-demand analysis (called from REST route) ──────────────────────────────
// Works on any meeting regardless of whether a scheduler was ever active.
export async function analyseOnDemand(meetingId, io) {
  const AI_DISABLED = process.env.DISABLE_AI === 'true';
  if (AI_DISABLED) throw new Error('AI is disabled (DISABLE_AI=true in env)');

  const [transcript, meeting] = await Promise.all([
    Transcript.findOne({ meetingId }).lean(),
    Meeting.findById(meetingId).lean()
  ]);

  if (!meeting) throw new Error('Meeting not found');
  if (!transcript || !transcript.fullText?.trim()) {
    throw new Error('No transcript text available — record some speech first');
  }

  const previousSummary = await Summary.findOne({ meetingId })
    .sort({ sequenceNumber: -1 })
    .lean();

  const nextSeq = (previousSummary?.sequenceNumber || 0) + 1;

  logger.info(`On-demand analysis starting for meeting ${meetingId} (seq ${nextSeq})`);

  const summaryData = await summarizeTranscriptChunk({
    fullTranscript: transcript.fullText,
    newChunks: transcript.fullText,
    previousSummary: previousSummary?.content || null,
    meetingContext: { title: meeting?.title, platform: meeting?.platform },
    sequenceNumber: nextSeq
  });

  const savedSummary = await Summary.create({
    meetingId,
    type: 'final',
    sequenceNumber: nextSeq,
    transcriptRangeStart: 0,
    transcriptRangeEnd: transcript.lastSequence,
    content: {
      headline: summaryData.headline,
      tldr: summaryData.tldr,
      keyPoints: summaryData.keyPoints,
      decisions: summaryData.decisions,
      actionItems: summaryData.actionItems,
      topics: summaryData.topics,
      sentiment: summaryData.sentiment,
      timeline: summaryData.timeline
    },
    processingTimeMs: summaryData.processingTimeMs,
    tokensUsed: summaryData.tokensUsed
  });

  await Meeting.findByIdAndUpdate(meetingId, { status: 'completed' });

  if (io) {
    io.to(`meeting:${meetingId}`).emit('summary:final', {
      meetingId,
      summary: savedSummary.toJSON(),
      type: 'final'
    });
  }

  logger.info(`On-demand analysis done for meeting ${meetingId} in ${summaryData.processingTimeMs}ms`);
  return savedSummary.toJSON();
}

async function runFinalSummarization(meetingId, state, io) {
  try {
    const [transcript, meeting] = await Promise.all([
      Transcript.findOne({ meetingId }).lean(),
      Meeting.findById(meetingId).lean()
    ]);

    if (!transcript || !transcript.fullText) {
      logger.warn(`No transcript found for final summarization of meeting ${meetingId}`);
      return;
    }

    const previousSummary = await Summary.findOne({ meetingId })
      .sort({ sequenceNumber: -1 })
      .lean();

    state.sequenceCounter += 1;

    const summaryData = await summarizeTranscriptChunk({
      fullTranscript: transcript.fullText,
      newChunks: transcript.fullText, // for final, use full text
      previousSummary: previousSummary?.content || null,
      meetingContext: { title: meeting?.title, platform: meeting?.platform },
      sequenceNumber: state.sequenceCounter
    });

    const savedSummary = await Summary.create({
      meetingId,
      type: 'final',
      sequenceNumber: state.sequenceCounter,
      transcriptRangeStart: 0,
      transcriptRangeEnd: transcript.lastSequence,
      content: {
        headline: summaryData.headline,
        tldr: summaryData.tldr,
        keyPoints: summaryData.keyPoints,
        decisions: summaryData.decisions,
        actionItems: summaryData.actionItems,
        topics: summaryData.topics,
        sentiment: summaryData.sentiment,
        timeline: summaryData.timeline
      },
      processingTimeMs: summaryData.processingTimeMs,
      tokensUsed: summaryData.tokensUsed
    });

    await Meeting.findByIdAndUpdate(meetingId, { status: 'completed' });

    io.to(`meeting:${meetingId}`).emit('summary:final', {
      meetingId,
      summary: savedSummary.toJSON(),
      type: 'final'
    });

    logger.info(`Final summary generated for meeting ${meetingId}`);
  } catch (err) {
    logger.error(`Final summarization failed for ${meetingId}: ${err.message}`);
    await Meeting.findByIdAndUpdate(meetingId, { status: 'error' });
    io.to(`meeting:${meetingId}`).emit('summary:error', {
      meetingId,
      error: err.message
    });
  }
}
