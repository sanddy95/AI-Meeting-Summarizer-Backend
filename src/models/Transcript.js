import mongoose from 'mongoose';

const TranscriptChunkSchema = new mongoose.Schema({
  sequence: { type: Number, required: true },
  text: { type: String, required: true },
  isFinal: { type: Boolean, default: false },
  confidence: { type: Number, min: 0, max: 1 },
  timestamp: { type: Number, required: true }, // ms since meeting start
  speakerLabel: { type: String, default: 'Speaker' },
  capturedAt: { type: Date, default: Date.now }
}, { _id: false });

const TranscriptSchema = new mongoose.Schema({
  meetingId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Meeting',
    required: true,
    index: true
  },
  chunks: [TranscriptChunkSchema],
  fullText: { type: String, default: '' }, // denormalized running concatenation
  totalChunks: { type: Number, default: 0 },
  lastSequence: { type: Number, default: 0 }
}, { timestamps: true });

TranscriptSchema.index({ meetingId: 1 });

export default mongoose.model('Transcript', TranscriptSchema);
