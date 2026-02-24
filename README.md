# AI Meeting Summarizer - Backend

Real-time meeting transcription and AI summarization engine. Pairs with the Chrome Extension and React Dashboard.

## What it does

- Receives live speech transcript chunks from the Chrome Extension via **plain WebSocket**
- Stores transcripts in **MongoDB** as meetings progress
- Runs an **AI summarization cycle every 30 seconds** producing: headline, TL;DR, key points, decisions, action items, topics, sentiment, and timeline
- Supports two AI providers switchable at runtime: **Google Gemini** and **Kimi K2.5** (NVIDIA NIM)
- Transcribes tab audio (all participants) using the **Gemini multimodal API**
- Exposes a **REST API** for the React dashboard: meeting CRUD, on-demand analysis, PDF/Markdown/JSON export
- Broadcasts live updates to the dashboard via **Socket.io**

## Stack

| Layer | Technology |
|---|---|
| Server | Node.js, Express |
| Real-time | Socket.io (dashboard) + `ws` (Chrome Extension) |
| Database | MongoDB + Mongoose |
| AI - Text | Google Gemini 2.0 Flash / Kimi K2.5 (NVIDIA NIM) |
| AI - Audio | Gemini multimodal API |
| Export | PDFKit, Markdown string builder |

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Configure environment
cp .env.example .env
# Fill in your API keys in .env

# 3. Start MongoDB (if running locally)
mongod

# 4. Start the server
npm run dev     # development (nodemon)
npm start       # production
```

Server runs on `http://localhost:3001`

## Environment Variables

See [.env.example](.env.example) for the full list. Key variables:

| Variable | Description |
|---|---|
| `MONGODB_URI` | MongoDB connection string |
| `AI_PROVIDER` | `gemini` or `kimi` |
| `GEMINI_API_KEY` | Google AI Studio key |
| `KIMI_API_KEY` | NVIDIA NIM key (only if `AI_PROVIDER=kimi`) |
| `DISABLE_AI` | Set `true` to save transcripts without any AI calls |

## API Endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Server + DB health check |
| GET | `/api/meetings` | List meetings (paginated) |
| POST | `/api/meetings` | Create new meeting |
| GET | `/api/meetings/:id` | Get meeting + transcript + summaries |
| POST | `/api/meetings/:id/analyse` | Trigger on-demand AI analysis |
| DELETE | `/api/meetings/:id` | Delete meeting (cascades) |
| GET | `/api/export/:id?format=pdf\|markdown\|json` | Export meeting report |
| GET | `/api/provider` | Get active AI provider |
| POST | `/api/provider` | Switch AI provider at runtime |

## WebSocket Events (Chrome Extension)

Extension connects to `ws://localhost:3001/extension`.

| Event | Direction | Description |
|---|---|---|
| `transcript:start` | Extension -> Server | Recording started |
| `transcript:chunk` | Extension -> Server | New speech segment |
| `transcript:stop` | Extension -> Server | Recording ended |
| `audio:chunk` | Extension -> Server | Tab audio for AI transcription |
| `summary:updated` | Server -> Dashboard | Incremental summary ready |
| `summary:final` | Server -> Dashboard | Final summary after stop |

## Project Structure

```
src/
├── server.js               Entry point
├── config/                 DB connection, env validation
├── models/                 Meeting, Transcript, Summary schemas
├── routes/                 meetings.js, export.js
├── services/
│   ├── aiService.js        Provider router (Gemini / Kimi)
│   ├── geminiService.js    Gemini summarization + audio transcription
│   ├── kimiService.js      Kimi K2.5 via NVIDIA NIM
│   ├── summaryScheduler.js 30s incremental summarization + on-demand
│   └── exportService.js    PDF / Markdown / JSON export
├── sockets/                Socket.io event handlers
└── utils/                  promptBuilder.js, logger.js
```

## Related

- **Dashboard** - React + Vite frontend with live transcript and summary panels
- **Chrome Extension** - MV3 extension capturing mic and tab audio from Google Meet, Zoom, and Teams
