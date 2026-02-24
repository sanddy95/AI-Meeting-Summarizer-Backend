import { Router } from 'express';
import { exportMeetingAsPDF, exportMeetingAsMarkdown, exportMeetingAsJSON } from '../services/exportService.js';

const router = Router();

// GET /api/export/:meetingId?format=pdf|markdown|json
router.get('/:meetingId', async (req, res) => {
  const { format = 'markdown' } = req.query;
  const { meetingId } = req.params;

  try {
    switch (format) {
      case 'pdf': {
        const buffer = await exportMeetingAsPDF(meetingId);
        res.set('Content-Type', 'application/pdf');
        res.set('Content-Disposition', `attachment; filename="meeting-${meetingId}.pdf"`);
        return res.send(buffer);
      }
      case 'markdown': {
        const md = await exportMeetingAsMarkdown(meetingId);
        res.set('Content-Type', 'text/markdown; charset=utf-8');
        res.set('Content-Disposition', `attachment; filename="meeting-${meetingId}.md"`);
        return res.send(md);
      }
      case 'json': {
        const data = await exportMeetingAsJSON(meetingId);
        res.set('Content-Disposition', `attachment; filename="meeting-${meetingId}.json"`);
        return res.json(data);
      }
      default:
        return res.status(400).json({ error: `Unsupported format: ${format}. Use pdf, markdown, or json.` });
    }
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
