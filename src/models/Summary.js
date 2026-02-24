import mongoose from 'mongoose';

const ActionItemSchema = new mongoose.Schema({
  text: { type: String, required: true },
  assignee: { type: String, default: null },
  dueDate: { type: String, default: null },
  priority: {
    type: String,
    enum: ['high', 'medium', 'low'],
    default: 'medium'
  },
  completed: { type: Boolean, default: false }
}, { _id: true });

const TimelineEventSchema = new mongoose.Schema({
  timestampMs: { type: Number, required: true },
  label: { type: String, required: true },
  category: {
    type: String,
    enum: ['decision', 'topic-change', 'action-item', 'key-point'],
    default: 'key-point'
  }
}, { _id: false });

const SummarySchema = new mongoose.Schema({
  meetingId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Meeting',
    required: true,
    index: true
  },
  type: {
    type: String,
    enum: ['incremental', 'final'],
    default: 'incremental'
  },
  sequenceNumber: { type: Number, default: 0 },
  transcriptRangeStart: { type: Number },
  transcriptRangeEnd: { type: Number },
  content: {
    headline: { type: String },
    tldr: { type: String },
    keyPoints: [{ type: String }],
    decisions: [{ type: String }],
    actionItems: [ActionItemSchema],
    topics: [{ type: String }],
    sentiment: {
      type: String,
      enum: ['positive', 'neutral', 'negative', 'mixed'],
      default: 'neutral'
    },
    timeline: [TimelineEventSchema]
  },
  processingTimeMs: { type: Number },
  tokensUsed: { type: Number }
}, { timestamps: true });

SummarySchema.index({ meetingId: 1, sequenceNumber: 1 });
SummarySchema.index({ meetingId: 1, type: 1 });

export default mongoose.model('Summary', SummarySchema);
