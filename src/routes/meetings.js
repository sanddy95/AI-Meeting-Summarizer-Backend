import { Router } from 'express';
import Meeting from '../models/Meeting.js';
import Transcript from '../models/Transcript.js';
import Summary from '../models/Summary.js';
import { analyseOnDemand } from '../services/summaryScheduler.js';
import { logger } from '../utils/logger.js';

const router = Router();

// GET /api/meetings — list with pagination and optional filters
router.get('/', async (req, res) => {
  try {
    const { page = 1, limit = 20, status, platform } = req.query;
    const filter = {};
    if (status) filter.status = status;
    if (platform) filter.platform = platform;

    const [meetings, total] = await Promise.all([
      Meeting.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(Number(limit))
        .lean(),
      Meeting.countDocuments(filter)
    ]);

    res.json({ meetings, total, page: Number(page), pages: Math.ceil(total / limit) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/meetings — create new meeting session
router.post('/', async (req, res) => {
  try {
    const { title, platform, url, metadata } = req.body;
    const meeting = await Meeting.create({ title, platform, url, metadata });
    // Initialize empty transcript document
    await Transcript.create({ meetingId: meeting._id, chunks: [] });
    res.status(201).json(meeting);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/meetings/:id — get meeting with latest summary and transcript
router.get('/:id', async (req, res) => {
  try {
    const meeting = await Meeting.findById(req.params.id).lean();
    if (!meeting) return res.status(404).json({ error: 'Meeting not found' });

    const [transcript, summaries] = await Promise.all([
      Transcript.findOne({ meetingId: req.params.id }).lean(),
      Summary.find({ meetingId: req.params.id }).sort({ sequenceNumber: 1 }).lean()
    ]);

    res.json({ meeting, transcript, summaries });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/meetings/:id — update allowed fields
router.patch('/:id', async (req, res) => {
  try {
    const allowed = ['title', 'status', 'tags', 'endedAt', 'duration', 'participantCount'];
    const updates = Object.fromEntries(
      Object.entries(req.body).filter(([k]) => allowed.includes(k))
    );
    const meeting = await Meeting.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      { new: true, runValidators: true }
    );
    if (!meeting) return res.status(404).json({ error: 'Meeting not found' });
    res.json(meeting);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/meetings/:id/analyse — on-demand AI analysis of recorded transcript
// Generates a fresh 'final' summary regardless of meeting status.
// Can take up to 2 minutes for large transcripts (Kimi K2.5 cold-start latency).
// Note: request body is intentionally empty — meeting ID comes from the URL path.
router.post('/:id/analyse', async (req, res) => {
  logger.info(`[analyse] POST /api/meetings/${req.params.id}/analyse`);
  try {
    const io = req.app.get('io');
    const summary = await analyseOnDemand(req.params.id, io);
    logger.info(`[analyse] success for meeting ${req.params.id}`);
    res.json({ summary });
  } catch (err) {
    logger.error(`[analyse] failed for meeting ${req.params.id}: ${err.message}`);
    const status = err.message.includes('No transcript') || err.message.includes('disabled')
      ? 400
      : 500;
    res.status(status).json({ error: err.message });
  }
});

// DELETE /api/meetings/:id — cascade delete transcript and summaries
router.delete('/:id', async (req, res) => {
  try {
    const meeting = await Meeting.findByIdAndDelete(req.params.id);
    if (!meeting) return res.status(404).json({ error: 'Meeting not found' });
    await Promise.all([
      Transcript.deleteMany({ meetingId: req.params.id }),
      Summary.deleteMany({ meetingId: req.params.id })
    ]);
    res.json({ deleted: true, id: req.params.id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
