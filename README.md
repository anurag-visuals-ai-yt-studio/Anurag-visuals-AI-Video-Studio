---
title: Sanatan AI Video Studio
emoji: 🎬
colorFrom: yellow
colorTo: red
sdk: docker
app_port: 7860
pinned: false
---

# ANURAG VISUALS AI YT STUDIO (`Sanatan-AI-Video-Studio`)

Cross-platform, free-first **AI YouTube Video Automation Studio** with 3D multilayer paper craft animation, animated motion graphics, Hindi & English Edge-TTS neural voiceover, SRT subtitles, thumbnails, Shorts/Reels (`9:16`), long-form (`16:9` 1080p & low-resource 720p), and YouTube Data API v3 publishing.

## Quick Local Launch
```powershell
npm ci
copy .env.example .env
npm start
```
Open `http://127.0.0.1:4200` (or `http://127.0.0.1:7860` inside Docker).

## Hugging Face Spaces Free CPU Optimization
- Runs **1 rendering job at a time** via persistent SQLite job queue (`backend/services/job_queue.js`).
- Automatically cleans up temporary `vo_segs/` audio chunks and `.tmp.mp4` render files after export.
- Supports **720p Draft Render** for low-RAM/CPU free containers alongside **1080p Export**.
- Download generated MP4/JPG/SRT outputs promptly on ephemeral free storage.

## Required Space Secrets (Environment Variables)
- `TOKEN_ENCRYPTION_KEY` (32+ random characters for AES-256-GCM token encryption)
- `OWNER_EMAIL` (Admin email, e.g. `anuragthakkar4@gmail.com`)
- `PUBLIC_URL` (Your live `https://<user>-sanatan-ai-video-studio.hf.space` URL)
- Optional: `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_AUTH_CLIENT_ID`, `GOOGLE_AUTH_CLIENT_SECRET`, `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`

## Automated Tests
```powershell
node tests/run_tests.js
node tests/cross_platform_qa.js
```
