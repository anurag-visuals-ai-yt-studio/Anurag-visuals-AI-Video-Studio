# Google Cloud & YouTube Data API v3 OAuth Setup Checklist

> **Never enter your Google password inside this app.** All YouTube uploads use official Google OAuth 2.0 tokens stored server-side.

1. Go to **Google Cloud Console**: https://console.cloud.google.com/
2. Create a new project (e.g., `anurag-bhakti-ai-studio`).
3. Navigate to **APIs & Services → Library**, search for **YouTube Data API v3**, and click **Enable**.
4. Navigate to **APIs & Services → OAuth consent screen**:
   - Choose **External** (or Internal for Workspace).
   - App name: `ANURAG VISUALS - Bhakti AI Studio`.
   - Add your support email & developer email.
   - Add scopes:
     - `https://www.googleapis.com/auth/youtube.upload`
     - `https://www.googleapis.com/auth/youtube.readonly`
   - Under **Test users**, add the Google accounts that own **Treenetra Facts** and **Sanatan Shivoham**.
5. Navigate to **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - Application type: **Web application**.
   - Authorized redirect URI (local): `http://127.0.0.1:4200/api/youtube/callback`
   - (When deployed remotely, add `https://YOUR_DOMAIN/api/youtube/callback`.)
6. Copy the generated **Client ID** and **Client Secret** into `.env` (or the Studio's **API & Cost** modal):
   - `YOUTUBE_CLIENT_ID=...`
   - `YOUTUBE_CLIENT_SECRET=...`
7. Open Bhakti AI Studio → **YouTube Upload & IST** tab → select **Treenetra Facts** → click **Connect Selected YouTube Channel (OAuth)**. Repeat for **Sanatan Shivoham**.

## Important YouTube Quota & Verification Limits
- Default free quota: **10,000 units/day**. One `videos.insert` upload costs **~1,600 units** (approx. 5–6 uploads/day on default quota).
- Unverified API projects can only upload **Private** videos until Google completes an OAuth / YouTube API audit.
- This studio **defaults strictly to Private** and requires explicit user checkbox approval before Public or Scheduled (`Asia/Kolkata` IST) publishing.
