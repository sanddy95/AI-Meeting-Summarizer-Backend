/**
 * Builds the Gemini summarization prompt.
 * Uses incremental strategy: pass only new chunks + previous summary state
 * to minimize token usage on long meetings (~70% reduction vs. full re-summarize).
 */
export function buildSummaryPrompt({
  fullTranscript,
  newChunks,
  previousSummary,
  meetingContext,
  sequenceNumber
}) {
  const isFirstSummary = sequenceNumber === 1;

  const systemContext = `You are an expert meeting analyst. Your job is to analyze meeting transcripts and extract structured, actionable information. Rules:
- Only summarize content actually present in the transcript. Never invent or assume information.
- Be concise and professional. Write for a business audience.
- Merge repetitive discussion intelligently — do not list the same point twice.
- Extract action items only when a clear task + responsible outcome is implied.
- Detect topic changes and label them in the timeline.`;

  const previousSummarySection = previousSummary
    ? `PREVIOUS SUMMARY STATE (update and merge with new content — do not lose prior information):
${JSON.stringify(previousSummary, null, 2)}`
    : 'This is the first summary segment — no previous state exists.';

  const transcriptSection = isFirstSummary
    ? `FULL TRANSCRIPT TO ANALYZE:\n${fullTranscript || newChunks || '(no content yet)'}`
    : `NEW TRANSCRIPT SEGMENT (last ~30 seconds of new speech — merge with previous summary):
${newChunks || '(no new content)'}

FULL TRANSCRIPT FOR CONTEXT (do not re-summarize, use for reference only):
${fullTranscript || ''}`;

  const outputSchema = `RESPOND WITH ONLY VALID JSON — no markdown, no code fences, no extra text:
{
  "headline": "One-line descriptive title for this meeting (max 80 chars)",
  "tldr": "2-3 sentence executive summary of the entire meeting so far",
  "keyPoints": ["Key insight 1", "Key insight 2"],
  "decisions": ["Decision made 1", "Decision made 2"],
  "actionItems": [
    {
      "text": "Clear description of what needs to be done",
      "assignee": "Person responsible or null if not mentioned",
      "dueDate": "Due date if mentioned or null",
      "priority": "high | medium | low"
    }
  ],
  "topics": ["Topic 1", "Topic 2"],
  "sentiment": "positive | neutral | negative | mixed",
  "timeline": [
    {
      "timestampMs": 0,
      "label": "Brief description of what happened",
      "category": "decision | topic-change | action-item | key-point"
    }
  ]
}`;

  return `${systemContext}

MEETING CONTEXT:
- Title: ${meetingContext?.title || 'Unknown'}
- Platform: ${meetingContext?.platform || 'Unknown'}
- Summary Segment #: ${sequenceNumber}

${previousSummarySection}

${transcriptSection}

${outputSchema}`;
}
