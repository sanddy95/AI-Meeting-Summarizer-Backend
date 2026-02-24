import mongoose from 'mongoose';

const MeetingSchema = new mongoose.Schema({
  title: { type: String, default: 'Untitled Meeting' },
  platform: {
    type: String,
    enum: ['google-meet', 'zoom', 'teams', 'unknown'],
    default: 'unknown'
  },
  url: { type: String },
  status: {
    type: String,
    enum: ['idle', 'recording', 'processing', 'completed', 'error'],
    default: 'idle'
  },
  startedAt: { type: Date, default: Date.now },
  endedAt: { type: Date },
  duration: { type: Number }, // seconds
  participantCount: { type: Number, default: 0 },
  tags: [{ type: String }],
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} }
}, {
  timestamps: true,
  toJSON: { virtuals: true }
});

MeetingSchema.virtual('transcripts', {
  ref: 'Transcript',
  localField: '_id',
  foreignField: 'meetingId'
});

MeetingSchema.virtual('summaries', {
  ref: 'Summary',
  localField: '_id',
  foreignField: 'meetingId'
});

MeetingSchema.index({ status: 1, createdAt: -1 });
MeetingSchema.index({ platform: 1 });

export default mongoose.model('Meeting', MeetingSchema);
