const fs = require('fs');
const path = require('path');
const { v4Fallback } = require('./util');
const { db } = require('../db/database');
const { getSetting } = require('./ai_providers');

/**
 * Official YouTube Data API v3 Integration
 * - Google OAuth 2.0 (NEVER asks for Google password!)
 * - Supports multiple authorized channels
 * - Resumable MP4 upload + custom thumbnail upload + playlist selection
 * - Asia/Kolkata timezone scheduling converted cleanly to UTC RFC3339
 * - Defaults strictly to PRIVATE; requires explicit user approval before PUBLIC/SCHEDULED
 */

const YT_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
].join(' ');

function getOAuthConfig() {
  const baseUrl = (process.env.PUBLIC_URL || process.env.APP_BASE_URL || '').trim().replace(/\/+$/, '');
  const defaultRedirect = baseUrl ? `${baseUrl}/api/youtube/callback` : 'http://127.0.0.1:4200/api/youtube/callback';
  return {
    clientId: getSetting('YOUTUBE_CLIENT_ID'),
    clientSecret: getSetting('YOUTUBE_CLIENT_SECRET'),
    redirectUri: getSetting('YOUTUBE_REDIRECT_URI', defaultRedirect),
  };
}

function buildAuthUrl(channelId) {
  const { clientId, redirectUri } = getOAuthConfig();
  if (!clientId) {
    throw new Error('YOUTUBE_CLIENT_ID is not configured. Add it in .env or Settings → API Keys.');
  }
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: YT_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    state: channelId,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

async function exchangeCodeForTokens(code, channelId) {
  const { clientId, clientSecret, redirectUri } = getOAuthConfig();
  if (!clientId || !clientSecret) {
    throw new Error('YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET are required for OAuth exchange.');
  }
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const data = await resp.json();
  if (!resp.ok) throw new Error(`OAuth exchange failed: ${data.error_description || data.error || resp.status}`);

  // Fetch authorized YouTube channel title & ID
  const chResp = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
    headers: { Authorization: `Bearer ${data.access_token}` },
  });
  const chData = await chResp.json();
  const item = chData?.items?.[0];
  const ytTitle = item?.snippet?.title || 'Connected YouTube Channel';
  const ytId = item?.id || '';

  db.prepare(`
    INSERT INTO youtube_accounts (channel_id, yt_channel_title, yt_channel_id, access_token, refresh_token, expires_at, scope)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(channel_id) DO UPDATE SET
      yt_channel_title=excluded.yt_channel_title,
      yt_channel_id=excluded.yt_channel_id,
      access_token=excluded.access_token,
      refresh_token=COALESCE(excluded.refresh_token, refresh_token),
      expires_at=excluded.expires_at,
      scope=excluded.scope,
      connected_at=datetime('now')
  `).run(channelId, ytTitle, ytId, data.access_token, data.refresh_token || null, Date.now() + (data.expires_in || 3600) * 1000, YT_SCOPES);

  return { channelId, ytTitle, ytId };
}

async function getValidAccessToken(channelId) {
  const acct = db.prepare('SELECT * FROM youtube_accounts WHERE channel_id = ?').get(channelId);
  if (!acct) throw new Error(`No YouTube account connected for channel "${channelId}". Click Connect YouTube first.`);
  if (acct.expires_at && Date.now() < acct.expires_at - 60000 && acct.access_token) {
    return acct.access_token;
  }
  const { clientId, clientSecret } = getOAuthConfig();
  if (!acct.refresh_token || !clientId || !clientSecret) {
    throw new Error('YouTube OAuth session expired. Please reconnect your channel.');
  }
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: acct.refresh_token,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
    }),
  });
  const data = await resp.json();
  if (!resp.ok) throw new Error(`Token refresh failed: ${data.error_description || data.error}`);
  db.prepare('UPDATE youtube_accounts SET access_token = ?, expires_at = ? WHERE channel_id = ?')
    .run(data.access_token, Date.now() + (data.expires_in || 3600) * 1000, channelId);
  return data.access_token;
}

/**
 * Convert Asia/Kolkata (IST, UTC+05:30) local datetime string "YYYY-MM-DDTHH:mm"
 * to UTC RFC3339 format required by YouTube Data API `status.publishAt`.
 */
function istToUtcIso(istLocal) {
  if (!istLocal) return null;
  const normalized = istLocal.length === 16 ? `${istLocal}:00+05:30` : (istLocal.includes('+') ? istLocal : `${istLocal}+05:30`);
  const dt = new Date(normalized);
  if (Number.isNaN(dt.getTime())) throw new Error(`Invalid Asia/Kolkata datetime: ${istLocal}`);
  return dt.toISOString();
}

async function listPlaylists(channelId) {
  const token = await getValidAccessToken(channelId);
  const resp = await fetch('https://www.googleapis.com/youtube/v3/playlists?part=snippet&mine=true&maxResults=25', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) throw new Error(`Failed to fetch playlists (HTTP ${resp.status})`);
  const data = await resp.json();
  return (data.items || []).map((p) => ({ id: p.id, title: p.snippet?.title || p.id }));
}

async function uploadVideoToYouTube(uploadRecord, videoFilePath, thumbFilePath = null) {
  if (!fs.existsSync(videoFilePath)) {
    throw new Error(`Video file not found on disk: ${videoFilePath}`);
  }
  const visibility = uploadRecord.visibility || 'private';
  if ((visibility === 'public' || uploadRecord.publish_at_utc) && !uploadRecord.approved_by_user) {
    throw new Error('Explicit user approval checkbox is required before publishing PUBLIC or SCHEDULED videos.');
  }

  const token = await getValidAccessToken(uploadRecord.channel_id);
  const statusObj = {
    privacyStatus: uploadRecord.publish_at_utc ? 'private' : visibility,
    selfDeclaredMadeForKids: Boolean(uploadRecord.made_for_kids),
  };
  if (uploadRecord.publish_at_utc) {
    statusObj.publishAt = uploadRecord.publish_at_utc;
  }

  const metadata = {
    snippet: {
      title: String(uploadRecord.title || '').slice(0, 100),
      description: String(uploadRecord.description || '').slice(0, 5000),
      tags: JSON.parse(uploadRecord.tags_json || '[]').slice(0, 30),
      categoryId: '22', // People & Blogs / Spiritual Education
      defaultLanguage: 'hi',
    },
    status: statusObj,
  };

  // Step 1: Initiate official resumable upload session (quota ~1600 units)
  const stat = fs.statSync(videoFilePath);
  const initResp = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(stat.size),
      'X-Upload-Content-Type': 'video/mp4',
    },
    body: JSON.stringify(metadata),
  });
  if (!initResp.ok) {
    const err = await initResp.text();
    throw new Error(`YouTube upload init failed (HTTP ${initResp.status}): ${err.slice(0, 300)}`);
  }
  const uploadUrl = initResp.headers.get('location');
  if (!uploadUrl) throw new Error('YouTube API did not return resumable upload location header.');

  // Step 2: Upload MP4 bytes
  const videoBytes = fs.readFileSync(videoFilePath);
  const putResp = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(videoBytes.length) },
    body: videoBytes,
  });
  const putData = await putResp.json();
  if (!putResp.ok) throw new Error(`YouTube upload PUT failed: ${JSON.stringify(putData).slice(0, 260)}`);
  const ytVideoId = putData.id;

  // Step 3: Upload custom thumbnail if available
  if (thumbFilePath && fs.existsSync(thumbFilePath) && ytVideoId) {
    const thumbBytes = fs.readFileSync(thumbFilePath);
    const mime = path.extname(thumbFilePath).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
    await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(ytVideoId)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': mime },
      body: thumbBytes,
    }).catch(() => {});
  }

  return {
    ytVideoId,
    ytUrl: `https://youtu.be/${ytVideoId}`,
  };
}

function createUploadDraft(payload) {
  const id = v4Fallback('upl');
  const visibility = payload.visibility || 'private';
  const publishAtUtc = payload.publishAtIst ? istToUtcIso(payload.publishAtIst) : null;
  if ((visibility === 'public' || publishAtUtc) && !payload.approvedByUser) {
    throw new Error('Explicit user approval is required for public or scheduled publishing.');
  }

  db.prepare(`
    INSERT INTO youtube_uploads (
      id, project_id, short_id, channel_id, title, description, tags_json,
      playlist_id, made_for_kids, visibility, publish_at_ist, publish_at_utc,
      status, approved_by_user
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?)
  `).run(
    id,
    payload.projectId || null,
    payload.shortId || null,
    payload.channelId,
    payload.title,
    payload.description || '',
    JSON.stringify(payload.tags || []),
    payload.playlistId || '',
    payload.madeForKids ? 1 : 0,
    visibility,
    payload.publishAtIst || null,
    publishAtUtc,
    payload.approvedByUser ? 1 : 0
  );
  return db.prepare('SELECT * FROM youtube_uploads WHERE id = ?').get(id);
}

async function getChannelAnalytics(channelId, { startDate, endDate } = {}) {
  const acct = db.prepare('SELECT * FROM youtube_accounts WHERE channel_id = ?').get(channelId);
  if (!acct) {
    return {
      connected: false,
      channelId,
      message: 'YouTube channel not connected yet. Click "Connect YouTube" in Publishing & Scheduler to view real channel & analytics data.',
    };
  }
  const token = await getValidAccessToken(channelId);
  const end = endDate || new Date().toISOString().slice(0, 10);
  const start = startDate || new Date(Date.now() - 28 * 86400000).toISOString().slice(0, 10);

  // 1. Channel statistics (subscribers, total views, video count)
  const chResp = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const chData = await chResp.json();
  const ch = chData?.items?.[0] || {};
  const stats = ch.statistics || {};

  // 2. Recent videos performance
  const searchResp = await fetch('https://www.googleapis.com/youtube/v3/search?part=snippet&forMine=true&type=video&order=date&maxResults=15', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const searchData = await searchResp.json();
  const videoIds = (searchData.items || []).map((i) => i.id?.videoId).filter(Boolean);
  let videos = [];
  if (videoIds.length) {
    const vResp = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,contentDetails&id=${videoIds.join(',')}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const vData = await vResp.json();
    videos = (vData.items || []).map((v) => ({
      id: v.id,
      title: v.snippet?.title,
      publishedAt: v.snippet?.publishedAt,
      duration: v.contentDetails?.duration,
      views: Number(v.statistics?.viewCount || 0),
      likes: Number(v.statistics?.likeCount || 0),
      comments: Number(v.statistics?.commentCount || 0),
    }));
  }

  // 3. YouTube Analytics API v2 report (views, watch time, avg view duration, subscribers gained)
  let analyticsReport = null;
  let trafficSources = [];
  try {
    const repUrl = `https://youtubeanalytics.googleapis.com/v2/reports?ids=channel==MINE&startDate=${start}&endDate=${end}&metrics=views,estimatedMinutesWatched,averageViewDuration,subscribersGained&dimensions=day&sort=day`;
    const rResp = await fetch(repUrl, { headers: { Authorization: `Bearer ${token}` } });
    if (rResp.ok) analyticsReport = await rResp.json();

    const trUrl = `https://youtubeanalytics.googleapis.com/v2/reports?ids=channel==MINE&startDate=${start}&endDate=${end}&metrics=views&dimensions=insightTrafficSourceType&sort=-views&maxResults=6`;
    const tResp = await fetch(trUrl, { headers: { Authorization: `Bearer ${token}` } });
    if (tResp.ok) {
      const tr = await tResp.json();
      trafficSources = (tr.rows || []).map((r) => ({ source: r[0], views: r[1] }));
    }
  } catch { /* Analytics API may need yt-analytics.readonly scope re-consent */ }

  const sorted = [...videos].sort((a, b) => b.views - a.views);
  return {
    connected: true,
    channelTitle: ch.snippet?.title || acct.yt_channel_title,
    startDate: start,
    endDate: end,
    subscribers: Number(stats.subscriberCount || 0),
    totalViews: Number(stats.viewCount || 0),
    videoCount: Number(stats.videoCount || 0),
    topVideos: sorted.slice(0, 5),
    lowVideos: sorted.slice(-3).reverse(),
    dailyRows: analyticsReport?.rows || [],
    trafficSources,
    note: analyticsReport ? 'Live YouTube Data & Analytics API v2 metrics' : 'Channel stats loaded. Reconnect OAuth with yt-analytics.readonly if daily watch-time rows are unavailable.',
  };
}

module.exports = {
  getOAuthConfig,
  buildAuthUrl,
  exchangeCodeForTokens,
  listPlaylists,
  uploadVideoToYouTube,
  createUploadDraft,
  istToUtcIso,
  getChannelAnalytics,
};
