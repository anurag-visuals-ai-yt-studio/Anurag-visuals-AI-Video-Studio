# ANURAG VISUALS – Bhakti AI Studio

Complete, mobile-friendly, free-first **AI YouTube Video Automation Studio** built for:
- **Channel 1:** `Treenetra Facts` (Presenter: **Anurag**)
- **Channel 2:** `Sanatan Shivoham` (Presenter: **Neeraj**)

## Quick Launch (Windows)
```powershell
cd C:\Users\GCS\.gemini\antigravity\scratch\anurag-bhakti-ai-studio
npm install
copy .env.example .env
npm start
```
Open **`http://127.0.0.1:4200`** on desktop (or `http://<PC-IP>:4200` on Android Chrome).

## Run Automated Tests
```powershell
npm test
```

## Core Architecture
- `backend/server.js` — Express REST API, Multer uploads, static PWA & media server
- `backend/db/database.js` — Persistent SQLite (`node:sqlite`, WAL mode) schema & channel seeding
- `backend/services/ai_providers.js` — Gemini API, optional Claude API, Google Video status, Free-first local Hindi generator
- `backend/services/research.js` — 20 curated spiritual topics + live Wikipedia Hindi search
- `backend/services/validator.js` — Strict narration & scene coverage validator
- `backend/services/renderer.js` — Headless Chrome GPU multilayer renderer → FFmpeg H.264/AAC MP4
- `backend/services/youtube.js` — Official YouTube Data API v3 OAuth 2.0 + IST scheduler (`private` default)
- `backend/services/job_queue.js` — Persistent background job queue with retries
- `backend/scripts/remove_bg.py` — Outer white background remover preserving inner white artwork
- `backend/scripts/voiceover.py` — Neural Hindi `edge-tts` + custom audio sync + SRT
- `backend/scripts/audio_mix.py` — Copyright-safe procedural devotional BGM + ducking
- `public/` — Responsive dark-mode Android-installable PWA dashboard

## Further Docs
- [Google Cloud & YouTube OAuth Checklist](docs/GOOGLE_CLOUD_YOUTUBE_OAUTH.md)
- [API Keys, Free vs Paid & Mobile Deployment](docs/API_KEYS_AND_COSTS.md)
