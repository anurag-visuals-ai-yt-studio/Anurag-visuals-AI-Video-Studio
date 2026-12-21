# Installation, User & Administrator Guide

## 1. Public HTTPS Cloud Deployment
Push this repository to GitHub and deploy using **Render** (`render.yaml`), **Docker Compose** (`docker-compose.yml`), or any Linux VPS with Node 22+, Python 3.11+, FFmpeg, and Chromium:
```bash
docker compose up -d --build
```
Place Caddy or Nginx in front of port `4200` for automatic HTTPS SSL certificates.

## 2. User Guide (Non-Technical Workflow)
1. **Open App** (Desktop browser, Android PWA, or Desktop Electron app).
2. **Sign in with Google** (Account & Downloads tab) and **Connect YouTube Channel**.
3. Go to **Create Video**, choose your channel (`Treenetra Facts` or `Sanatan Shivoham`), enter a Hindi/English topic or script, pick one of **16 Visual Styles**, and click **Generate Complete Video Package**.
4. Review in **AI Script Studio** and **Video Editor & Clips** (use **Global Settings → APPLY TO ALL SCENES**, **Undo/Redo**, or upload your own clips/voiceover).
5. Preview Long MP4, 3 Shorts, and 3 Thumbnails in **Thumbnail & Multi-Video**, then **Schedule (Asia/Kolkata)** or **Upload** in **Publishing & Scheduler**.

## 3. Administrator Guide
- **Master Encryption Key:** Set `TOKEN_ENCRYPTION_KEY` (32+ chars) in `.env` so OAuth tokens are encrypted with AES-256-GCM.
- **Database Backups:** Click **Backup Database** in **My Projects & Queue** (`POST /api/admin/backup`) to snapshot `data/studio.db` into `data/backups/`.
- **Cross-Platform Installers:** Trigger `.github/workflows/build-all-platforms.yml` on GitHub Actions to produce Windows `.exe`, macOS `.dmg`, Linux `.AppImage`, and Android `.apk` artifacts.
