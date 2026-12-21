# API Keys, Free vs Paid Features & Deployment Guide

## Free Features (Available Right Now — \$0.00)
- **Full Dual-Channel Management** (`Treenetra Facts` / Anurag & `Sanatan Shivoham` / Neeraj)
- **Logo White Background Removal** (flood-fill + edge decontamination protecting inner white bhasma/tripundra)
- **20 Curated Trending Topics** + live **Wikipedia Hindi API** research with source links
- **Local Hindi Script Generator** (3–4 min 7-part devotional structure, zero fake Sanskrit/science)
- **Script & Scene Coverage Validator** (detects missing lines, presenter check, timing continuity)
- **Automatic Scene Planning** (full narration coverage + manual asset upload per scene)
- **Hindi Neural Voiceover** (`edge-tts` `hi-IN-MadhurNeural` / `hi-IN-SwaraNeural`, speed/pitch/pronunciation) + **Upload Your Own Voiceover**
- **Copyright-Safe Procedural Devotional Music & SFX** (Tanpura, Raag Bhupali Bansuri, Temple Bells, ducking)
- **Dual-Style Video Rendering** (Default: *3D Multilayer Paper Craft*; Optional: *Dark-Mode Neon Lime Infotainment*)
- **Long Video MP4 Export** (`1920×1080`, 16:9, 30 FPS, H.264/AAC) + **720p Draft Mode**
- **3 Automated Shorts MP4 Export** (`1080×1920`, 9:16, 40–50s, matching channel CTA)
- **3 High-CTR Thumbnails** (`1280×720`, 16:9, JPG & PNG, flawless Hindi HarfBuzz shaping)
- **Complete SEO Package** (5 titles, description, tags, hashtags, pinned comment, community post, IG caption)
- **Persistent SQLite Database & Background Job Queue** with retry controls
- **Responsive Android Chrome PWA**

## Optional Paid / API-Quota Features (Only When You Add Keys)
- **Gemini API (`GEMINI_API_KEY`)**: Higher-creativity Hindi scripts & custom topics. *(Free tier has rate limits; consumer Gemini subscriptions do NOT include API credits.)*
- **Claude API (`ANTHROPIC_API_KEY`)**: Strictly optional secondary script writer (requires Anthropic API credits).
- **Google Veo / Imagen Video API (`GOOGLE_CLOUD_PROJECT`)**: Requires a billed Google Cloud project with official API access. When disabled, Studio uses the built-in 3D Multilayer Paper Craft renderer + manual scene image upload.
- **YouTube Data API v3 (`YOUTUBE_CLIENT_ID` / `SECRET`)**: Free within 10,000 units/day quota; requires Google Cloud OAuth setup & audit for public uploads.

## Android Mobile Access
1. **Same Wi-Fi (Instant Local Network)**:
   - Find your PC's IPv4 address (`ipconfig` on Windows, e.g., `192.168.1.12`).
   - On Android Chrome, open `http://192.168.1.12:4200`.
   - Tap Chrome menu `⋮` → **Add to Home screen / Install app** (PWA).
   - All heavy rendering runs on your PC GPU/CPU, NOT your phone!
2. **Remote Access / Cloud Deployment**:
   - Deploy backend on a VPS/cloud VM (Ubuntu + Node 22+, Python 3.11+, `ffmpeg`, Chromium) behind HTTPS (Caddy/Nginx).
   - Note: For remote access, set a reverse-proxy auth layer or VPN (e.g., Tailscale) so your studio and API keys stay private.
