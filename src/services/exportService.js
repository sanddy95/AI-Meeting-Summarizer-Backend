import PDFDocument from 'pdfkit';
import Meeting from '../models/Meeting.js';
import Transcript from '../models/Transcript.js';
import Summary from '../models/Summary.js';

async function getMeetingData(meetingId) {
  const [meeting, transcript, summaries] = await Promise.all([
    Meeting.findById(meetingId).lean(),
    Transcript.findOne({ meetingId }).lean(),
    Summary.find({ meetingId }).sort({ sequenceNumber: 1 }).lean()
  ]);

  if (!meeting) throw new Error(`Meeting ${meetingId} not found`);

  const finalSummary = summaries.find(s => s.type === 'final')
    || summaries[summaries.length - 1]
    || null;

  return { meeting, transcript, summaries, finalSummary };
}

export async function exportMeetingAsJSON(meetingId) {
  const { meeting, transcript, summaries, finalSummary } = await getMeetingData(meetingId);
  return {
    meeting,
    transcript: {
      fullText: transcript?.fullText || '',
      chunks: transcript?.chunks || [],
      totalChunks: transcript?.totalChunks || 0
    },
    summary: finalSummary?.content || null,
    allSummaries: summaries.map(s => ({ sequenceNumber: s.sequenceNumber, type: s.type, content: s.content }))
  };
}

export async function exportMeetingAsMarkdown(meetingId) {
  const { meeting, transcript, finalSummary } = await getMeetingData(meetingId);
  const c = finalSummary?.content;
  const date = new Date(meeting.startedAt).toLocaleString();
  const duration = meeting.duration ? `${Math.floor(meeting.duration / 60)}m ${meeting.duration % 60}s` : 'N/A';

  let md = `# ${meeting.title || 'Meeting Summary'}\n\n`;
  md += `**Date:** ${date}  \n`;
  md += `**Platform:** ${meeting.platform || 'Unknown'}  \n`;
  md += `**Duration:** ${duration}  \n`;
  md += `**Status:** ${meeting.status}  \n\n`;
  md += `---\n\n`;

  if (c) {
    if (c.tldr) {
      md += `## TL;DR\n${c.tldr}\n\n`;
    }
    if (c.topics?.length) {
      md += `## Topics Discussed\n`;
      c.topics.forEach(t => { md += `- ${t}\n`; });
      md += '\n';
    }
    if (c.keyPoints?.length) {
      md += `## Key Points\n`;
      c.keyPoints.forEach(p => { md += `- ${p}\n`; });
      md += '\n';
    }
    if (c.decisions?.length) {
      md += `## Decisions Made\n`;
      c.decisions.forEach(d => { md += `- ${d}\n`; });
      md += '\n';
    }
    if (c.actionItems?.length) {
      md += `## Action Items\n`;
      c.actionItems.forEach(item => {
        const assignee = item.assignee ? ` *(${item.assignee})* ` : ' ';
        const due = item.dueDate ? `— Due: ${item.dueDate}` : '';
        const priority = `[${item.priority.toUpperCase()}]`;
        md += `- ${priority}${assignee}${item.text} ${due}\n`;
      });
      md += '\n';
    }
  }

  if (transcript?.fullText) {
    md += `## Full Transcript\n\n`;
    md += `\`\`\`\n${transcript.fullText}\n\`\`\`\n`;
  }

  return md;
}

export async function exportMeetingAsPDF(meetingId) {
  const { meeting, transcript, finalSummary } = await getMeetingData(meetingId);
  const c = finalSummary?.content;
  const date = new Date(meeting.startedAt).toLocaleString();
  const duration = meeting.duration
    ? `${Math.floor(meeting.duration / 60)}m ${meeting.duration % 60}s`
    : 'N/A';

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, size: 'A4' });
    const chunks = [];

    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // Header
    doc.fontSize(22).font('Helvetica-Bold').text(meeting.title || 'Meeting Summary', { align: 'left' });
    doc.moveDown(0.3);
    doc.fontSize(11).font('Helvetica').fillColor('#555555')
      .text(`Date: ${date}  |  Platform: ${meeting.platform}  |  Duration: ${duration}`, { align: 'left' });
    doc.moveDown(0.5);
    doc.moveTo(50, doc.y).lineTo(550, doc.y).strokeColor('#cccccc').stroke();
    doc.moveDown(0.8);

    doc.fillColor('#000000');

    if (c) {
      if (c.tldr) {
        doc.fontSize(14).font('Helvetica-Bold').text('TL;DR');
        doc.fontSize(11).font('Helvetica').moveDown(0.3).text(c.tldr).moveDown(0.8);
      }

      const section = (title, items) => {
        if (!items?.length) return;
        doc.fontSize(14).font('Helvetica-Bold').text(title);
        doc.moveDown(0.3);
        items.forEach(item => {
          doc.fontSize(11).font('Helvetica').text(`• ${item}`, { indent: 10 });
        });
        doc.moveDown(0.8);
      };

      section('Topics Discussed', c.topics);
      section('Key Points', c.keyPoints);
      section('Decisions Made', c.decisions);

      if (c.actionItems?.length) {
        doc.fontSize(14).font('Helvetica-Bold').text('Action Items');
        doc.moveDown(0.3);
        c.actionItems.forEach(item => {
          const line = `[${item.priority.toUpperCase()}] ${item.text}${item.assignee ? ` (${item.assignee})` : ''}${item.dueDate ? ` — Due: ${item.dueDate}` : ''}`;
          doc.fontSize(11).font('Helvetica').text(`• ${line}`, { indent: 10 });
        });
        doc.moveDown(0.8);
      }
    }

    if (transcript?.fullText) {
      doc.addPage();
      doc.fontSize(14).font('Helvetica-Bold').text('Full Transcript');
      doc.moveDown(0.5);
      doc.fontSize(10).font('Helvetica').text(transcript.fullText, { lineGap: 4 });
    }

    doc.end();
  });
}
