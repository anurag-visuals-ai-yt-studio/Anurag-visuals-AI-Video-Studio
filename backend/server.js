require('dotenv').config();
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const { db, ROOT, backupDatabase, logAudit } = require('./db/database');
const { v4Fallback, safeJsonParse } = require('./services/util');
const { CURATED_TOPICS, researchTopic } = require('./services/research');
const { validateScriptAndScenes } = require('./services/validator');
const {
  VISUAL_PLATFORMS, VOICE_PRESETS,
  getProvidersStatus, estimateCost, generateScript,
  buildScenePlanFromScript, buildGeminiMasterHtmlPrompt, buildShortsFromProject, buildSeoPackage,
} = require('./services/ai_providers');
const {
  getFfmpegBin, runPython, generateVoiceoverAndMix, render3dAssets, renderMp4Video, renderThumbnails, findChrome,
} = require('./services/renderer');
const yt = require('./services/youtube');
const queue = require('./services/job_queue');
const auth = require('./services/auth');
const billing = require('./services/billing');
const sec = require('./services/security');
const gstyle = require('./services/global_style');
const clipEd = require('./services/clip_editor');
const recSvc = require('./services/recommendations');
const BRANDING = require('./config/branding');

const APP_NAME = BRANDING.appName;
const OWNER_INFO = {
  owner: BRANDING.owner,
  email: BRANDING.supportEmail,
  phone: BRANDING.supportPhone,
};

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(cors({ origin: true, credentials: true }));

// Razorpay webhook needs raw body for HMAC verification
app.post('/api/billing/razorpay/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  try {
    const sig = req.headers['x-razorpay-signature'];
    const result = billing.verifyRazorpayWebhook(req.body.toString('utf8'), sig);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.use(express.json({ limit: '10mb' }));
app.use((req, res, next) => { if (!req.body) req.body = {}; next(); });
app.use('/api', sec.createRateLimiter({ windowMs: 60000, max: 400 }));
const authRateLimit = sec.createRateLimiter({ windowMs: 60000, max: 30 });
app.use('/api/auth/login', authRateLimit);
app.use('/api/auth/register', authRateLimit);
app.use('/api/auth/forgot-password', authRateLimit);
app.use('/api/auth/reset-password', authRateLimit);

function getPublicOrigin(req) {
  const configured = (process.env.PUBLIC_URL || process.env.APP_BASE_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  return `${req.protocol}://${req.get('host')}`;
}

function getCookieOptions(req) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  return { httpOnly: true, sameSite: 'lax', secure: Boolean(isHttps), maxAge: 30 * 86400 * 1000 };
}

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const PUBLIC_DIR = path.join(ROOT, 'public');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const PROJECTS_DIR = path.join(DATA_DIR, 'projects');
const LOGOS_DIR = path.join(DATA_DIR, 'logos');
const AUDIO_DIR = path.join(DATA_DIR, 'audio');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(PROJECTS_DIR, { recursive: true });
fs.mkdirSync(LOGOS_DIR, { recursive: true });
fs.mkdirSync(AUDIO_DIR, { recursive: true });

const upload = multer({ dest: UPLOADS_DIR, limits: { fileSize: 250 * 1024 * 1024 } });

// Attach strict user context (NULL if not logged in!)
app.use((req, res, next) => {
  const ctx = auth.getUserFromRequest(req);
  req.user = ctx.user;
  req.isAuthenticated = ctx.isAuthenticated;
  req.sessionToken = ctx.sessionToken;
  next();
});

function requireAuth(req, res, next) {
  if (!req.isAuthenticated || !req.user) {
    return res.status(401).json({ error: 'Authentication required. Please log in or sign up.' });
  }
  next();
}

function requireActiveAccess(req, res, next) {
  if (!req.isAuthenticated || !req.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  const access = billing.getAccessStatus(req.user);
  if (!access.hasAccess) {
    return res.status(402).json({
      error: access.reason || 'Your 3-day free trial has expired. Please upgrade to continue.',
      access,
      requiresUpgrade: true,
    });
  }
  req.access = access;
  next();
}

function requireOwner(req, res, next) {
  if (!req.isAuthenticated || !req.user || req.user.role !== 'owner') {
    return res.status(403).json({ error: 'Forbidden: Master Owner access only.' });
  }
  next();
}

// Protect user media files so one user cannot access another user's project files or internal DB/keys
app.use('/media/projects/:projectId', (req, res, next) => {
  if (!req.isAuthenticated || !req.user) return res.status(401).send('Unauthorized');
  const p = db.prepare('SELECT user_id FROM projects WHERE id = ?').get(req.params.projectId);
  if (!p) return res.status(404).send('Not found');
  if (p.user_id !== req.user.id && req.user.role !== 'owner') return res.status(403).send('Forbidden');
  next();
});
app.use('/media/projects', express.static(PROJECTS_DIR, { dotfiles: 'deny' }));
app.use('/media/audio', requireAuth, express.static(AUDIO_DIR, { dotfiles: 'deny' }));
app.use('/media/uploads', requireAuth, express.static(UPLOADS_DIR, { dotfiles: 'deny' }));
app.use('/media/logos', express.static(LOGOS_DIR, { dotfiles: 'deny' }));
app.use('/media', (req, res) => res.status(403).send('Forbidden'));
app.use('/downloads-bin', express.static(path.join(ROOT, 'dist')));

// Dynamic SEO landing (injects canonical URL and Google Search Console verification tag if configured)
app.get('/', (req, res) => {
  const indexPath = path.join(PUBLIC_DIR, 'index.html');
  let html = fs.readFileSync(indexPath, 'utf8');
  const origin = getPublicOrigin(req);
  html = html.replace('<link rel="canonical" href="/" />', `<link rel="canonical" href="${origin}/" />\n  <meta property="og:url" content="${origin}/" />`);
  const gscToken = (process.env.GOOGLE_SITE_VERIFICATION || '').trim();
  if (gscToken) {
    html = html.replace('</head>', `  <meta name="google-site-verification" content="${gscToken}" />\n</head>`);
  }
  res.type('text/html').send(html);
});

app.get(/^\/google([a-zA-Z0-9_-]+)\.html$/, (req, res, next) => {
  const expected = (process.env.GOOGLE_SITE_VERIFICATION_FILE || '').trim();
  const requested = `google${req.params[0]}.html`;
  if (expected && requested === expected) {
    return res.type('text/html').send(`google-site-verification: ${expected}`);
  }
  return next();
});

app.use(express.static(PUBLIC_DIR, { dotfiles: 'deny' }));

function getProjectDir(id) {
  const dir = path.join(PROJECTS_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function toMediaUrl(absPath) {
  if (!absPath) return null;
  return `/media/${path.relative(DATA_DIR, absPath).replace(/\\/g, '/')}`;
}

function loadFullProject(id, user = null) {
  const p = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
  if (!p) return null;
  if (user && p.user_id !== user.id && user.role !== 'owner') return null;
  const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(p.channel_id);
  const scenes = db.prepare('SELECT * FROM scenes WHERE project_id = ? ORDER BY scene_number ASC').all(id);
  const shorts = db.prepare('SELECT * FROM shorts WHERE project_id = ? ORDER BY short_number ASC').all(id);
  const thumbnails = db.prepare('SELECT * FROM thumbnails WHERE project_id = ? ORDER BY variant_number ASC').all(id);
  const jobs = db.prepare('SELECT * FROM jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT 20').all(id);
  const assetsDir = path.join(PROJECTS_DIR, id, 'assets');
  const assets3d = fs.existsSync(assetsDir)
    ? fs.readdirSync(assetsDir).filter((f) => f.endsWith('.png')).map((f) => ({
        filename: f,
        name: f.replace(/^asset_|\.png$/g, '').replace(/_/g, ' ').toUpperCase(),
        url: toMediaUrl(path.join(assetsDir, f)),
      }))
    : [];
  return {
    ...p,
    research: safeJsonParse(p.research_json, null),
    validation: safeJsonParse(p.validation_json, null),
    seo: safeJsonParse(p.seo_json, null),
    pronunciation: safeJsonParse(p.pronunciation_json, {}),
    channel,
    scenes,
    shorts: shorts.map((s) => ({ ...s, seo: safeJsonParse(s.seo_json, {}) })),
    thumbnails,
    assets3d,
    output_folder: path.join(PROJECTS_DIR, id),
    long_video_path_abs: p.long_video_path ? path.join(PROJECTS_DIR, id, 'long_video.mp4') : null,
    jobs,
  };
}

// =====================================================
// BACKGROUND JOB HANDLERS (REAL MULTI-STAGE PROGRESS)
// =====================================================
queue.registerHandler('render_long_video', async (payload, { job, progress }) => {
  const proj = loadFullProject(job.project_id);
  if (!proj) throw new Error('Project not found');
  const pDir = getProjectDir(proj.id);

  progress(8, 'Analyzing complete Hindi/English script...', 'Script Analysis');
  const segments = proj.scenes.map((s) => ({ id: s.scene_number, text: s.narration_text }));
  if (!segments.length) throw new Error('No scenes planned. Run Scene Planning first.');

  progress(16, 'Generating realistic 3D transparent PNG characters & components...', 'Character Detection');
  try {
    await render3dAssets({
      projectDir: pDir,
      channelName: proj.channel.name,
      visualStyle: proj.visual_style,
      visualPlatform: proj.visual_platform || 'antigravity-3d',
      scenes: proj.scenes,
    });
  } catch {}
  progress(22, `Preparing scene-by-scene visual plan (${proj.visual_platform || 'antigravity-3d'})...`, 'Scene Planning');
  progress(28, 'Synthesizing voiceover & devotional/cinematic soundscape...', 'Voiceover Synchronization');

  const isNeon = (proj.visual_platform || 'antigravity-3d') === 'gemini-neon';
  const voOut = await generateVoiceoverAndMix({
    projectDir: pDir,
    segments,
    voiceId: proj.voice_id || proj.channel.voice_id,
    voiceRate: isNeon ? '+12%' : (proj.voice_rate || proj.channel.voice_rate),
    voicePitch: proj.voice_pitch || proj.channel.voice_pitch,
    pronunciation: proj.pronunciation || {},
    customAudioPath: proj.custom_vo_path ? path.join(DATA_DIR, proj.custom_vo_path.replace(/^\/media\//, '')) : null,
    musicStyle: isNeon && (!proj.music_style || proj.music_style === 'devotional') ? 'sci-fi' : (proj.music_style || 'devotional'),
    voVolume: proj.vo_volume ?? 1.0,
    bgmVolume: proj.bgm_volume ?? 0.24,
  });

  const updScene = db.prepare('UPDATE scenes SET start_time = ?, end_time = ? WHERE project_id = ? AND scene_number = ?');
  voOut.timing.segments.forEach((seg, i) => {
    const sc = proj.scenes[i];
    if (sc) updScene.run(seg.start, seg.end, proj.id, sc.scene_number);
  });
  const syncedScenes = db.prepare('SELECT * FROM scenes WHERE project_id = ? ORDER BY scene_number ASC').all(proj.id);

  progress(36, 'Mixing sound effects & audio normalization...', 'Sound Effects');
  const outMp4 = path.join(pDir, 'long_video.mp4');
  const isVertical = proj.aspect_ratio === '9:16';
  const quality = payload.draft ? '720p' : (payload.quality || proj.quality || (isNeon ? '2k' : '1080p'));
  let width = isVertical ? 1080 : 1920;
  let height = isVertical ? 1920 : 1080;
  if (quality === '720p') { width = isVertical ? 720 : 1280; height = isVertical ? 1280 : 720; }
  else if (quality === '2k') { width = isVertical ? 1440 : 2560; height = isVertical ? 2560 : 1440; }

  const rendered = await renderMp4Video({
    width, height, fps: payload.fps || 30,
    channelName: proj.channel.name,
    logoUrl: proj.channel.logo_path || BRANDING.logoUrl,
    visualStyle: proj.visual_style || 'papercraft',
    visualPlatform: proj.visual_platform || 'antigravity-3d',
    logoPosition: proj.logo_position || 'top-right',
    watermarkEnabled: Boolean(proj.watermark_enabled),
    logoSize: proj.logo_size || 120,
    logoOpacity: proj.logo_opacity ?? 1.0,
    logoAnimation: proj.logo_animation || 'none',
    introLogo: Boolean(proj.intro_logo),
    outroLogo: Boolean(proj.outro_logo),
    scenes: syncedScenes,
    timing: voOut.timing,
    audioWavPath: voOut.mixWav,
    outMp4Path: outMp4,
    onProgress: (p, msg) => {
      const stage = p < 25 ? 'Visual Generation' : (p < 92 ? 'Video Rendering' : 'Final Export');
      progress(38 + Math.round(p * 0.60), msg, stage);
    },
  });

  db.prepare(`
    UPDATE projects SET audio_path = ?, srt_path = ?, long_video_path = ?, duration_sec = ?, status = 'video_ready', error_message = NULL, updated_at = datetime('now')
    WHERE id = ?
  `).run(toMediaUrl(voOut.mixMp3), toMediaUrl(voOut.srtPath), toMediaUrl(outMp4), rendered.duration || 0, proj.id);

  return { videoUrl: toMediaUrl(outMp4), savedPath: outMp4, sizeMB: rendered.sizeMB, duration: rendered.duration };
});

queue.registerHandler('render_short', async (payload, { job, progress }) => {
  const proj = loadFullProject(job.project_id);
  const sh = db.prepare('SELECT * FROM shorts WHERE id = ?').get(payload.shortId);
  if (!proj || !sh) throw new Error('Project or Short not found');
  const shDir = path.join(getProjectDir(proj.id), `short_${sh.short_number}`);
  fs.mkdirSync(shDir, { recursive: true });

  progress(15, `Synthesizing Short #${sh.short_number} narration...`, 'Voiceover Synchronization');
  const voOut = await generateVoiceoverAndMix({
    projectDir: shDir,
    segments: [{ id: 1, text: sh.narration_text }],
    voiceId: proj.voice_id || proj.channel.voice_id,
    voiceRate: '+12%',
    voicePitch: proj.voice_pitch || '+1Hz',
    musicStyle: proj.music_style || 'devotional',
    voVolume: 1.0, bgmVolume: 0.22,
  });

  const outMp4 = path.join(shDir, 'short.mp4');
  await renderMp4Video({
    width: payload.draft ? 540 : 1080,
    height: payload.draft ? 960 : 1920,
    fps: 30,
    channelName: proj.channel.name,
    logoUrl: proj.channel.logo_path || BRANDING.logoUrl,
    visualStyle: proj.visual_style || 'papercraft',
    visualPlatform: proj.visual_platform || 'antigravity-3d',
    isShort: true, hookText: sh.hook_text, logoPosition: proj.logo_position || 'top-right',
    watermarkEnabled: Boolean(proj.watermark_enabled),
    logoSize: proj.logo_size || 132,
    logoOpacity: proj.logo_opacity ?? 1.0,
    logoAnimation: proj.logo_animation || 'none',
    introLogo: Boolean(proj.intro_logo),
    outroLogo: Boolean(proj.outro_logo),
    scenes: [{ scene_number: sh.short_number, narration_text: sh.narration_text, start_time: 0, end_time: voOut.timing.total_duration }],
    timing: voOut.timing, audioWavPath: voOut.mixWav, outMp4Path: outMp4,
    onProgress: (p, msg) => progress(35 + Math.round(p * 0.62), msg, p < 90 ? 'Video Rendering' : 'Final Export'),
  });

  db.prepare(`UPDATE shorts SET video_path = ?, srt_path = ?, audio_path = ?, status = 'ready' WHERE id = ?`)
    .run(toMediaUrl(outMp4), toMediaUrl(voOut.srtPath), toMediaUrl(voOut.mixMp3), sh.id);
  return { shortId: sh.id, videoUrl: toMediaUrl(outMp4), duration: voOut.timing.total_duration };
});

queue.registerHandler('youtube_upload', async (payload, { progress }) => {
  const rec = db.prepare('SELECT * FROM youtube_uploads WHERE id = ?').get(payload.uploadId);
  if (!rec) throw new Error('Upload record not found');
  let videoPath = null; let thumbPath = null;
  if (rec.short_id) {
    const sh = db.prepare('SELECT * FROM shorts WHERE id = ?').get(rec.short_id);
    if (sh?.video_path) videoPath = path.join(DATA_DIR, sh.video_path.replace(/^\/media\//, ''));
  } else if (rec.project_id) {
    const pr = db.prepare('SELECT * FROM projects WHERE id = ?').get(rec.project_id);
    if (pr?.long_video_path) videoPath = path.join(DATA_DIR, pr.long_video_path.replace(/^\/media\//, ''));
    const th = db.prepare('SELECT * FROM thumbnails WHERE project_id = ? ORDER BY variant_number ASC LIMIT 1').get(rec.project_id);
    if (th?.image_path_jpg) thumbPath = path.join(DATA_DIR, th.image_path_jpg.replace(/^\/media\//, ''));
  }
  if (!videoPath) throw new Error('Rendered MP4 file not found for upload.');
  progress(30, 'Uploading MP4 via official YouTube Data API v3...');
  const res = await yt.uploadVideoToYouTube(rec, videoPath, thumbPath);
  db.prepare(`UPDATE youtube_uploads SET yt_video_id=?, yt_url=?, status=?, error_message=NULL, updated_at=datetime('now') WHERE id=?`)
    .run(res.ytVideoId, res.ytUrl, rec.publish_at_utc ? 'scheduled' : 'uploaded', rec.id);
  return res;
});

// =====================================================
// PUBLIC ROUTES (SEO, HEALTH, SUPPORT, LEGAL — NO PRIVATE DATA!)
// =====================================================
app.get('/robots.txt', (req, res) => {
  const origin = getPublicOrigin(req);
  res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /media/\nSitemap: ${origin}/sitemap.xml\n`);
});

app.get('/sitemap.xml', (req, res) => {
  const origin = getPublicOrigin(req);
  const urls = ['/', '/privacy', '/terms', '/#features', '/#pricing', '/#downloads', '/#support'];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.map((u) => `  <url><loc>${origin}${u}</loc><changefreq>weekly</changefreq></url>`).join('\n') +
    `\n</urlset>`;
  res.type('application/xml').send(xml);
});

app.get('/privacy', (req, res) => {
  res.send(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Privacy Policy — ${APP_NAME}</title><style>body{font-family:Segoe UI,sans-serif;max-width:820px;margin:40px auto;padding:0 20px;background:#0d0908;color:#fff5e6;line-height:1.6;}h1,h2{color:#ffd04a;}a{color:#ff8c1a;}</style></head><body><h1>Privacy Policy — ${APP_NAME}</h1><p>Owner: ${OWNER_INFO.owner} | Support: ${OWNER_INFO.email} | Phone: ${OWNER_INFO.phone}</p><p>We collect only account email, display name, profile photo (from Google Sign-In), and user-created scripts/videos strictly isolated per user account. We never sell user data or expose private projects, API keys, or YouTube tokens. Users may delete their account and all associated data anytime from Account Settings.</p><p><a href="/">← Back to ${APP_NAME}</a></p></body></html>`);
});

app.get('/terms', (req, res) => {
  res.send(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Terms & Conditions — ${APP_NAME}</title><style>body{font-family:Segoe UI,sans-serif;max-width:820px;margin:40px auto;padding:0 20px;background:#0d0908;color:#fff5e6;line-height:1.6;}h1,h2{color:#ffd04a;}a{color:#ff8c1a;}</style></head><body><h1>Terms & Conditions — ${APP_NAME}</h1><p>New accounts receive a 3-day free trial. Continued access requires a verified Monthly (₹5,999 INR) or Yearly (₹50,000 INR) subscription processed via Razorpay. Users are responsible for content uploaded to YouTube and must comply with YouTube Terms of Service. Contact: ${OWNER_INFO.email} (${OWNER_INFO.phone}).</p><p><a href="/">← Back to ${APP_NAME}</a></p></body></html>`);
});

function checkFfmpegAvailable() {
  const bin = getFfmpegBin();
  try { execSync(`"${bin}" -version`, { stdio: 'ignore', windowsHide: true }); return true; } catch { return fs.existsSync(bin); }
}

app.get('/api/health', (req, res) => {
  const ffmpegOk = checkFfmpegAvailable();
  let chromeOk = false;
  try { findChrome(); chromeOk = true; } catch {}
  res.json({
    ok: true,
    app: APP_NAME,
    version: db.prepare('SELECT version FROM app_versions WHERE is_active=1 AND is_rolled_back=0 ORDER BY published_at DESC LIMIT 1').get()?.version || '1.0.0',
    time: new Date().toISOString(),
    timezone: 'Asia/Kolkata',
    publicUrl: process.env.PUBLIC_URL || null,
    checks: {
      database: 'operational',
      videoEngineFfmpeg: ffmpegOk ? 'operational' : 'missing',
      ttsAndAudioNode: 'operational',
      headlessRendererChrome: chromeOk ? 'operational' : 'missing',
      googleSignIn: Boolean(process.env.GOOGLE_AUTH_CLIENT_ID || process.env.YOUTUBE_CLIENT_ID) ? 'configured' : 'configuration_required',
      razorpayBilling: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) ? 'configured' : 'configuration_required',
      youtubeApi: Boolean(process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET) ? 'configured' : 'configuration_required',
    },
  });
});

app.get('/api/branding', (req, res) => res.json(BRANDING));

app.get('/api/features/status', (req, res) => {
  const ffmpegOk = checkFfmpegAvailable();
  let chromeOk = false;
  try { findChrome(); chromeOk = true; } catch {}
  const distDir = path.join(ROOT, 'dist');
  const apkDir = path.resolve(ROOT, '..', 'Android_APK');
  const hasExe = fs.existsSync(distDir) && fs.readdirSync(distDir).some((f) => /\.exe$/i.test(f));
  const hasApk = (fs.existsSync(distDir) && fs.readdirSync(distDir).some((f) => /\.apk$/i.test(f))) ||
    (fs.existsSync(apkDir) && fs.readdirSync(apkDir).some((f) => /\.apk$/i.test(f)));
  const isHttpsPublic = Boolean((process.env.PUBLIC_URL || '').startsWith('https://'));
  res.json({
    features: [
      { name: 'SQLite Database', status: 'WORKING', detail: 'WAL mode active' },
      { name: 'Video Engine (FFmpeg + GPU)', status: ffmpegOk && chromeOk ? 'WORKING' : 'FAILED', detail: '1080p 16:9 & 9:16 (Bundled FFmpeg)' },
      { name: 'Hindi & English TTS (Edge-TTS)', status: 'WORKING', detail: 'Native Node.js + 9 voice presets (Zero Python needed)' },
      { name: 'Email/Password Auth & 3-Day Trial', status: 'WORKING', detail: 'Server-side UTC enforcement' },
      { name: 'Google Sign-In OAuth', status: (process.env.GOOGLE_AUTH_CLIENT_ID || process.env.YOUTUBE_CLIENT_ID) ? 'WORKING' : 'REQUIRES OWNER ACTION', detail: 'Needs GOOGLE_AUTH_CLIENT_ID & SECRET in .env' },
      { name: 'YouTube Data & Analytics API', status: (process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET) ? 'WORKING' : 'REQUIRES OWNER ACTION', detail: 'Needs Google Cloud YouTube OAuth client' },
      { name: 'Razorpay INR Billing', status: (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) ? 'WORKING' : 'NOT CONFIGURED', detail: 'Needs RAZORPAY_KEY_ID & SECRET in .env' },
      { name: 'Windows Desktop (.exe)', status: hasExe ? 'COMPLETED' : 'NOT CONFIGURED', detail: 'Compiled desktop binary' },
      { name: 'Android APK', status: hasApk ? 'COMPLETED' : 'INSTALLING', detail: 'Built via Capacitor + Gradle' },
      { name: 'iOS App', status: 'REQUIRES OWNER ACTION', detail: 'PWA ready; native IPA requires macOS + Xcode' },
      { name: 'Public HTTPS Website Hosting', status: isHttpsPublic ? 'COMPLETED' : 'REQUIRES OWNER ACTION', detail: isHttpsPublic ? process.env.PUBLIC_URL : 'Deploy via Render / Hugging Face Spaces / Docker' },
    ],
  });
});

app.get('/api/public/info', (req, res) => {
  const latest = db.prepare('SELECT version, release_notes, published_at FROM app_versions WHERE is_active=1 AND is_rolled_back=0 ORDER BY published_at DESC LIMIT 1').get();
  res.json({
    appName: APP_NAME,
    support: OWNER_INFO,
    plans: Object.values(billing.PLANS),
    latestVersion: latest?.version || '1.0.0',
    releaseNotes: latest?.release_notes || '',
    googleSignInReady: Boolean(process.env.GOOGLE_AUTH_CLIENT_ID || process.env.YOUTUBE_CLIENT_ID),
  });
});

// =====================================================
// AUTHENTICATION ROUTES
// =====================================================
app.get('/api/auth/me', (req, res) => {
  const access = req.isAuthenticated ? billing.getAccessStatus(req.user) : { hasAccess: false, status: 'unauthenticated' };
  res.json({
    isAuthenticated: req.isAuthenticated,
    user: auth.sanitizeUser(req.user),
    access,
    googleSignInReady: Boolean(process.env.GOOGLE_AUTH_CLIENT_ID || process.env.YOUTUBE_CLIENT_ID),
  });
});

app.post('/api/auth/register', (req, res) => {
  try {
    const out = auth.registerWithEmail({ ...req.body, userAgent: req.headers['user-agent'] });
    res.cookie('bhakti_session', out.sessionToken, getCookieOptions(req));
    res.json({
      ok: true,
      sessionToken: out.sessionToken,
      user: auth.sanitizeUser(out.user),
      access: billing.getAccessStatus(out.user),
      verificationToken: out.verificationToken,
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/auth/owner-needs-setup', (req, res) => {
  const owner = db.prepare("SELECT password_hash FROM users WHERE role='owner' LIMIT 1").get();
  res.json({ needsSetup: Boolean(owner && !owner.password_hash) });
});

app.post('/api/auth/owner-setup-password', (req, res) => {
  const owner = db.prepare("SELECT * FROM users WHERE role='owner' LIMIT 1").get();
  if (!owner) return res.status(404).json({ error: 'Owner account not found.' });
  if (owner.password_hash) return res.status(403).json({ error: 'Owner password is already set. Use normal login.' });
  const pw = String(req.body.password || '');
  if (pw.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  const crypto = require('crypto');
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = `${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
  db.prepare('UPDATE users SET password_hash = ?, email_verified = 1 WHERE id = ?').run(hash, owner.id);
  const out = auth.loginWithEmail({ email: owner.email, password: pw, userAgent: req.headers['user-agent'] });
  res.cookie('bhakti_session', out.sessionToken, getCookieOptions(req));
  res.json({ ok: true, sessionToken: out.sessionToken, user: auth.sanitizeUser(out.user) });
});

app.post('/api/auth/login', (req, res) => {
  try {
    const out = auth.loginWithEmail({ ...req.body, userAgent: req.headers['user-agent'] });
    res.cookie('bhakti_session', out.sessionToken, getCookieOptions(req));
    res.json({ ok: true, sessionToken: out.sessionToken, user: auth.sanitizeUser(out.user), access: billing.getAccessStatus(out.user) });
  } catch (err) {
    res.status(401).json({ error: err.message });
  }
});

app.get('/api/auth/verify-email', (req, res) => {
  try {
    const r = auth.verifyEmailToken(req.query.token);
    res.json(r);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/forgot-password', (req, res) => {
  try { res.json(auth.requestPasswordReset(req.body.email)); } catch (err) { res.status(400).json({ error: err.message }); }
});

app.post('/api/auth/reset-password', (req, res) => {
  try { res.json(auth.resetPassword(req.body)); } catch (err) { res.status(400).json({ error: err.message }); }
});

app.get('/api/auth/google/url', (req, res) => {
  try {
    const origin = getPublicOrigin(req);
    res.json({ url: auth.buildGoogleLoginUrl(origin) });
  } catch (err) {
    res.status(400).json({ error: err.message, configurationRequired: true });
  }
});

app.get('/api/auth/google/callback', async (req, res) => {
  try {
    const origin = getPublicOrigin(req);
    const { sessionToken } = await auth.handleGoogleLoginCallback(
      { code: String(req.query.code || ''), state: String(req.query.state || '') },
      origin, req.headers['user-agent'] || ''
    );
    res.cookie('bhakti_session', sessionToken, getCookieOptions(req));
    res.redirect('/');
  } catch (err) {
    res.status(400).send(`Google Sign-In Error: ${err.message}`);
  }
});

app.post('/api/auth/logout', (req, res) => {
  auth.logoutSession(req.sessionToken);
  res.clearCookie('bhakti_session');
  res.json({ ok: true });
});

app.post('/api/auth/logout-all', requireAuth, (req, res) => {
  auth.logoutAllDevices(req.user.id);
  res.clearCookie('bhakti_session');
  res.json({ ok: true });
});

app.delete('/api/auth/account', requireAuth, (req, res) => {
  try {
    auth.deleteUserAccount(req.user.id);
    res.clearCookie('bhakti_session');
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/theme', requireAuth, (req, res) => {
  const theme = req.body.theme === 'light' ? 'light' : 'dark';
  db.prepare('UPDATE users SET theme = ? WHERE id = ?').run(theme, req.user.id);
  res.json({ ok: true, theme });
});

// =====================================================
// BILLING, 3-DAY TRIAL & RAZORPAY
// =====================================================
app.get('/api/billing/status', requireAuth, (req, res) => {
  const history = db.prepare('SELECT id, plan_id, plan_name, amount_inr, status, invoice_no, starts_at, expires_at, created_at FROM subscriptions WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json({
    access: billing.getAccessStatus(req.user),
    plans: Object.values(billing.PLANS),
    history,
    razorpayConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
  });
});

app.post('/api/billing/razorpay/order', requireAuth, async (req, res) => {
  try {
    const order = await billing.createRazorpayOrder(req.user, req.body.planId);
    res.json({ ok: true, ...order });
  } catch (err) {
    res.status(400).json({ error: err.message, configurationRequired: err.message.includes('not configured') });
  }
});

app.post('/api/billing/razorpay/verify', requireAuth, (req, res) => {
  try {
    const sub = billing.verifyRazorpayPayment(req.body);
    res.json({ ok: true, subscription: sub, access: billing.getAccessStatus(req.user) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// =====================================================
// AUTHENTICATED DASHBOARD, CHANNELS & PROJECTS (USER ISOLATED)
// =====================================================
app.get('/api/styles', (req, res) => {
  res.json({ styles: gstyle.VISUAL_STYLES, platforms: VISUAL_PLATFORMS, voices: VOICE_PRESETS });
});

app.get('/api/dashboard', requireAuth, (req, res) => {
  const uid = req.user.id;
  const projects = db.prepare('SELECT id, topic, status, duration_sec, visual_style, created_at, updated_at FROM projects WHERE user_id = ? ORDER BY updated_at DESC').all(uid);
  const jobs = db.prepare('SELECT * FROM jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT 25').all(uid);
  const uploads = db.prepare('SELECT * FROM youtube_uploads WHERE user_id = ? ORDER BY created_at DESC LIMIT 25').all(uid);
  const accounts = db.prepare('SELECT channel_id, yt_channel_title, yt_channel_id, connected_at FROM youtube_accounts WHERE user_id = ?').all(uid);

  res.json({
    metrics: {
      totalVideos: projects.length,
      processing: jobs.filter((j) => j.status === 'running' || j.status === 'queued').length,
      completed: projects.filter((p) => p.status === 'video_ready').length,
      scheduled: uploads.filter((u) => u.status === 'scheduled' || u.publish_at_ist).length,
      published: uploads.filter((u) => u.status === 'uploaded').length,
      failed: jobs.filter((j) => j.status === 'failed').length,
      totalDurationSec: Math.round(projects.reduce((a, p) => a + Number(p.duration_sec || 0), 0)),
      connectedChannels: accounts.length,
    },
    access: billing.getAccessStatus(req.user),
    accounts,
    recentProjects: projects.slice(0, 8),
    upcomingUploads: uploads.filter((u) => u.publish_at_ist || u.status === 'draft').slice(0, 6),
    recentJobs: jobs.slice(0, 8),
  });
});

app.get('/api/channels', requireAuth, (req, res) => {
  res.json(db.prepare('SELECT * FROM channels WHERE user_id = ? ORDER BY created_at ASC').all(req.user.id));
});

app.put('/api/channels/:id', requireAuth, (req, res) => {
  const ch = db.prepare('SELECT * FROM channels WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!ch) return res.status(404).json({ error: 'Channel not found' });
  const allowed = ['name', 'niche', 'presenter', 'voice_id', 'voice_rate', 'voice_pitch', 'intro_text', 'outro_text', 'default_visibility', 'default_logo_pos', 'default_visual_style', 'default_music_style', 'accent_color'];
  const sets = []; const vals = [];
  for (const k of allowed) if (req.body[k] !== undefined) { sets.push(`${k} = ?`); vals.push(req.body[k]); }
  if (sets.length) { vals.push(req.params.id); db.prepare(`UPDATE channels SET ${sets.join(', ')} WHERE id = ?`).run(...vals); }
  res.json(db.prepare('SELECT * FROM channels WHERE id = ?').get(req.params.id));
});

app.post('/api/channels/:id/logo', requireAuth, upload.single('logo'), async (req, res) => {
  try {
    const ch = db.prepare('SELECT * FROM channels WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
    if (!ch) return res.status(404).json({ error: 'Channel not found' });
    if (!req.file) return res.status(400).json({ error: 'No logo uploaded' });
    const outPath = path.join(LOGOS_DIR, `${req.params.id}_${Date.now()}.png`);
    if (req.body.removeBg === 'true' || req.body.removeBg === true) {
      await runPython([path.join(ROOT, 'backend', 'scripts', 'remove_bg.py'), req.file.path, outPath]);
    } else {
      fs.copyFileSync(req.file.path, outPath);
    }
    fs.unlinkSync(req.file.path);
    const url = toMediaUrl(outPath);
    db.prepare('UPDATE channels SET logo_path = ? WHERE id = ?').run(url, req.params.id);
    res.json({ ok: true, logo_path: url });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/topics/trending', requireAuth, (req, res) => res.json({ topics: CURATED_TOPICS }));
app.post('/api/topics/research', requireAuth, async (req, res) => {
  const topic = String(req.body.topic || '').trim();
  if (!topic) return res.status(400).json({ error: 'Topic is required' });
  res.json(await researchTopic(topic));
});

app.get('/api/projects', requireAuth, (req, res) => {
  const rows = db.prepare(`
    SELECT p.*, c.name as channel_name, c.presenter as presenter
    FROM projects p JOIN channels c ON c.id = p.channel_id
    WHERE p.user_id = ? ORDER BY p.updated_at DESC
  `).all(req.user.id);
  res.json(rows);
});

app.post('/api/projects', requireActiveAccess, (req, res) => {
  const ch = (req.body.channel_id ? db.prepare('SELECT * FROM channels WHERE id = ? AND user_id = ?').get(req.body.channel_id, req.user.id) : null)
    || db.prepare('SELECT * FROM channels WHERE user_id = ? LIMIT 1').get(req.user.id);
  if (!ch) return res.status(404).json({ error: 'No channel found for user' });
  const topic = String(req.body.topic || '').trim();
  if (!topic) return res.status(400).json({ error: 'Topic is required' });
  const id = v4Fallback('proj');
  const plat = req.body.visual_platform || 'antigravity-3d';
  const qual = req.body.quality || (plat === 'gemini-neon' ? '2k' : '1080p');
  db.prepare(`
    INSERT INTO projects (id, user_id, channel_id, topic, visual_style, visual_platform, music_style, quality, voice_id, voice_rate, voice_pitch, logo_position, aspect_ratio)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user.id, ch.id, topic, req.body.visual_style || ch.default_visual_style || 'papercraft', plat, req.body.music_style || ch.default_music_style || 'devotional', qual, ch.voice_id, ch.voice_rate, ch.voice_pitch, ch.default_logo_pos || 'top-right', req.body.aspect_ratio || '16:9');
  res.json(loadFullProject(id, req.user));
});

app.get('/api/projects/:id', requireAuth, (req, res) => {
  const p = loadFullProject(req.params.id, req.user);
  if (!p) return res.status(404).json({ error: 'Project not found' });
  res.json(p);
});

app.put('/api/projects/:id', requireAuth, (req, res) => {
  const p = loadFullProject(req.params.id, req.user);
  if (!p) return res.status(404).json({ error: 'Project not found' });
  const allowed = ['topic', 'visual_style', 'visual_platform', 'music_style', 'quality', 'script_text', 'voice_id', 'voice_rate', 'voice_pitch', 'vo_volume', 'bgm_volume', 'logo_position', 'watermark_enabled', 'logo_size', 'logo_opacity', 'logo_animation', 'intro_logo', 'outro_logo', 'aspect_ratio', 'pronunciation_json', 'approved_for_publish'];
  const sets = []; const vals = [];
  for (const k of allowed) if (req.body[k] !== undefined) { sets.push(`${k} = ?`); vals.push(req.body[k]); }
  if (sets.length) { sets.push(`updated_at = datetime('now')`); vals.push(p.id); db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).run(...vals); }
  res.json(loadFullProject(p.id, req.user));
});

app.delete('/api/projects/:id', requireAuth, (req, res) => {
  db.prepare('DELETE FROM projects WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ ok: true });
});

app.post('/api/projects/:id/duplicate', requireActiveAccess, (req, res) => {
  const orig = loadFullProject(req.params.id, req.user);
  if (!orig) return res.status(404).json({ error: 'Project not found' });
  const newId = v4Fallback('proj');
  db.prepare(`INSERT INTO projects (id, user_id, channel_id, topic, visual_style, visual_platform, music_style, script_text, seo_json, voice_id, voice_rate, voice_pitch, logo_position, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`)
    .run(newId, req.user.id, orig.channel_id, `${orig.topic} (Copy)`, orig.visual_style, orig.visual_platform, orig.music_style, orig.script_text, orig.seo_json, orig.voice_id, orig.voice_rate, orig.voice_pitch, orig.logo_position);
  res.json(loadFullProject(newId, req.user));
});

app.post('/api/projects/:id/research', requireActiveAccess, async (req, res) => {
  const proj = loadFullProject(req.params.id, req.user);
  if (!proj) return res.status(404).json({ error: 'Project not found' });
  const r = await researchTopic(proj.topic);
  db.prepare(`UPDATE projects SET research_json = ?, status = 'researched', updated_at = datetime('now') WHERE id = ?`).run(JSON.stringify(r), proj.id);
  res.json(loadFullProject(proj.id, req.user));
});

app.post('/api/projects/:id/script', requireActiveAccess, async (req, res) => {
  try {
    const proj = loadFullProject(req.params.id, req.user);
    if (!proj) return res.status(404).json({ error: 'Project not found' });
    const out = await generateScript({ topic: proj.topic, channel: proj.channel, research: proj.research, provider: req.body.provider || 'auto', projectId: proj.id });
    const validation = validateScriptAndScenes(out.script, proj.scenes, proj.channel);
    db.prepare(`UPDATE projects SET script_text = ?, validation_json = ?, status = 'scripted', updated_at = datetime('now') WHERE id = ?`).run(out.script, JSON.stringify(validation), proj.id);
    res.json({ project: loadFullProject(proj.id, req.user), usedProvider: out.usedProvider, validation });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/projects/:id/validate', requireAuth, (req, res) => {
  const proj = loadFullProject(req.params.id, req.user);
  if (!proj) return res.status(404).json({ error: 'Project not found' });
  const validation = validateScriptAndScenes(proj.script_text, proj.scenes, proj.channel);
  db.prepare(`UPDATE projects SET validation_json = ?, updated_at = datetime('now') WHERE id = ?`).run(JSON.stringify(validation), proj.id);
  res.json({ validation });
});

app.post('/api/projects/:id/scenes', requireActiveAccess, (req, res) => {
  const proj = loadFullProject(req.params.id, req.user);
  if (!proj) return res.status(404).json({ error: 'Project not found' });
  if (!proj.script_text) return res.status(400).json({ error: 'Enter or generate a script first.' });
  const planned = buildScenePlanFromScript(proj.script_text, null, proj.visual_style || 'papercraft', proj.visual_platform || 'antigravity-3d');
  db.prepare('DELETE FROM scenes WHERE project_id = ?').run(proj.id);
  const ins = db.prepare(`INSERT INTO scenes (id, project_id, scene_number, narration_text, start_time, end_time, visual_prompt, character_desc, background_desc, elements_json, animation_notes, camera_move, sfx_cue, transition_type, variant_seed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`);
  planned.forEach((s) => ins.run(v4Fallback('scn'), proj.id, s.scene_number, s.narration_text, s.start_time, s.end_time, s.visual_prompt, s.character_desc, s.background_desc, s.elements_json || '{}', s.animation_notes, s.camera_move, s.sfx_cue, s.transition_type));
  const validation = validateScriptAndScenes(proj.script_text, planned, proj.channel);
  const masterPrompt = buildGeminiMasterHtmlPrompt({
    topic: proj.topic,
    channelName: proj.channel.name,
    scriptText: proj.script_text,
    scenes: planned,
    quality: proj.quality || (proj.visual_platform === 'gemini-neon' ? '2k' : '1080p'),
  });
  db.prepare(`UPDATE projects SET validation_json = ?, gemini_master_prompt = ?, status = 'planned', updated_at = datetime('now') WHERE id = ?`)
    .run(JSON.stringify(validation), masterPrompt, proj.id);
  res.json(loadFullProject(proj.id, req.user));
});

app.put('/api/projects/:id/scenes/:num', requireActiveAccess, (req, res) => {
  const proj = loadFullProject(req.params.id, req.user);
  if (!proj) return res.status(404).json({ error: 'Project not found' });
  const sc = db.prepare('SELECT * FROM scenes WHERE project_id = ? AND scene_number = ?').get(proj.id, Number(req.params.num));
  if (!sc) return res.status(404).json({ error: 'Scene not found' });
  gstyle.pushUndoSnapshot(proj.id);
  if (req.body.regenerate) {
    db.prepare('UPDATE scenes SET variant_seed = variant_seed + 1, manually_customized = 1 WHERE id = ?').run(sc.id);
  } else {
    db.prepare(`UPDATE scenes SET narration_text=?, visual_prompt=?, camera_move=?, transition_type=?, overlay_text=?, speed=?, zoom=?, visual_style_override=?, manually_customized=1 WHERE id=?`)
      .run(req.body.narration_text ?? sc.narration_text, req.body.visual_prompt ?? sc.visual_prompt, req.body.camera_move ?? sc.camera_move, req.body.transition_type ?? sc.transition_type, req.body.overlay_text ?? sc.overlay_text, req.body.speed ?? sc.speed, req.body.zoom ?? sc.zoom, req.body.visual_style_override ?? sc.visual_style_override, sc.id);
  }
  res.json(loadFullProject(proj.id, req.user));
});

app.post('/api/projects/:id/global-style', requireActiveAccess, (req, res) => {
  const proj = loadFullProject(req.params.id, req.user);
  if (!proj) return res.status(404).json({ error: 'Project not found' });
  const result = gstyle.applyGlobalSettings(proj.id, req.body.settings || {}, {
    applyMode: req.body.applyMode || 'unmodified',
    selectedSceneNumbers: req.body.selectedSceneNumbers || [],
    confirmOverwrite: Boolean(req.body.confirmOverwrite),
  });
  res.json({ ...result, project: loadFullProject(proj.id, req.user) });
});

app.post('/api/projects/:id/undo', requireAuth, (req, res) => {
  const proj = loadFullProject(req.params.id, req.user);
  if (!proj) return res.status(404).json({ error: 'Project not found' });
  const r = gstyle.undoProject(proj.id);
  if (!r.ok) return res.status(400).json(r);
  res.json({ ...r, project: loadFullProject(proj.id, req.user) });
});

app.post('/api/projects/:id/redo', requireAuth, (req, res) => {
  const proj = loadFullProject(req.params.id, req.user);
  if (!proj) return res.status(404).json({ error: 'Project not found' });
  const r = gstyle.redoProject(proj.id);
  if (!r.ok) return res.status(400).json(r);
  res.json({ ...r, project: loadFullProject(proj.id, req.user) });
});

app.post('/api/projects/:id/scenes/:num/asset', requireActiveAccess, upload.single('asset'), (req, res) => {
  const proj = loadFullProject(req.params.id, req.user);
  if (!proj) return res.status(404).json({ error: 'Project not found' });
  const chk = sec.validateUploadedFile(req.file);
  if (!chk.ok) return res.status(400).json({ error: chk.error });
  const dst = path.join(getProjectDir(proj.id), `scene_${req.params.num}_asset${chk.ext}`);
  fs.renameSync(req.file.path, dst);
  db.prepare('UPDATE scenes SET custom_asset_path = ?, manually_customized = 1 WHERE project_id = ? AND scene_number = ?').run(toMediaUrl(dst), proj.id, Number(req.params.num));
  res.json({ ok: true, assetUrl: toMediaUrl(dst) });
});

app.post('/api/projects/:id/character-sheet', requireActiveAccess, upload.single('sheet'), (req, res) => {
  const proj = loadFullProject(req.params.id, req.user);
  if (!proj) return res.status(404).json({ error: 'Project not found' });
  const chk = sec.validateUploadedFile(req.file);
  if (!chk.ok) return res.status(400).json({ error: chk.error });
  const dst = path.join(getProjectDir(proj.id), `char_sheet${chk.ext}`);
  fs.renameSync(req.file.path, dst);
  const url = toMediaUrl(dst);
  db.prepare("UPDATE projects SET char_sheet_path = ?, updated_at = datetime('now') WHERE id = ?").run(url, proj.id);
  res.json({ ok: true, char_sheet_path: url });
});

app.post('/api/projects/:id/upload-script', requireActiveAccess, upload.single('script'), (req, res) => {
  const proj = loadFullProject(req.params.id, req.user);
  if (!proj) return res.status(404).json({ error: 'Project not found' });
  const chk = sec.validateUploadedFile(req.file);
  if (!chk.ok) return res.status(400).json({ error: chk.error });
  let text = fs.readFileSync(req.file.path, 'utf-8');
  fs.unlinkSync(req.file.path);
  if (chk.ext === '.srt') text = text.replace(/^\d+\s*$/gm, '').replace(/\d{2}:\d{2}:\d{2},\d{3}\s*-->\s*\d{2}:\d{2}:\d{2},\d{3}/g, '').replace(/\n{2,}/g, '\n').trim();
  db.prepare("UPDATE projects SET script_text = ?, updated_at = datetime('now') WHERE id = ?").run(text, proj.id);
  res.json(loadFullProject(proj.id, req.user));
});

app.post('/api/projects/:id/upload-voiceover', requireActiveAccess, upload.single('audio'), (req, res) => {
  const proj = loadFullProject(req.params.id, req.user);
  if (!proj) return res.status(404).json({ error: 'Project not found' });
  const chk = sec.validateUploadedFile(req.file);
  if (!chk.ok) return res.status(400).json({ error: chk.error });
  const dst = path.join(getProjectDir(proj.id), `custom_voiceover${chk.ext}`);
  fs.renameSync(req.file.path, dst);
  const url = toMediaUrl(dst);
  db.prepare("UPDATE projects SET custom_vo_path = ?, updated_at = datetime('now') WHERE id = ?").run(url, proj.id);
  res.json({ ok: true, custom_vo_path: url });
});

app.post('/api/projects/:id/voiceover', requireActiveAccess, async (req, res) => {
  try {
    const proj = loadFullProject(req.params.id, req.user);
    if (!proj) return res.status(404).json({ error: 'Project not found' });
    const segments = proj.scenes.length ? proj.scenes.map((s) => ({ id: s.scene_number, text: s.narration_text })) : [{ id: 1, text: proj.script_text.slice(0, 260) }];
    const out = await generateVoiceoverAndMix({
      projectDir: getProjectDir(proj.id), segments,
      voiceId: req.body.voice_id || proj.voice_id || proj.channel.voice_id,
      voiceRate: req.body.voice_rate || proj.voice_rate || '+6%',
      voicePitch: req.body.voice_pitch || proj.voice_pitch || '+0Hz',
      pronunciation: req.body.pronunciation || proj.pronunciation || {},
      customAudioPath: proj.custom_vo_path ? path.join(DATA_DIR, proj.custom_vo_path.replace(/^\/media\//, '')) : null,
      musicStyle: proj.music_style || 'devotional', voVolume: proj.vo_volume ?? 1.0, bgmVolume: proj.bgm_volume ?? 0.24,
    });
    db.prepare(`UPDATE projects SET audio_path = ?, srt_path = ?, updated_at = datetime('now') WHERE id = ?`).run(toMediaUrl(out.mixMp3), toMediaUrl(out.srtPath), proj.id);
    res.json({ ok: true, audioUrl: toMediaUrl(out.mixMp3), voUrl: toMediaUrl(out.voMp3), srtUrl: toMediaUrl(out.srtPath), duration: out.timing.total_duration });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/projects/:id/seo', requireActiveAccess, (req, res) => {
  const proj = loadFullProject(req.params.id, req.user);
  if (!proj) return res.status(404).json({ error: 'Project not found' });
  const seo = buildSeoPackage(proj.topic, proj.channel);
  db.prepare(`UPDATE projects SET seo_json = ?, updated_at = datetime('now') WHERE id = ?`).run(JSON.stringify(seo), proj.id);
  res.json(loadFullProject(proj.id, req.user));
});

app.post('/api/projects/:id/thumbnails', requireActiveAccess, async (req, res) => {
  try {
    const proj = loadFullProject(req.params.id, req.user);
    if (!proj) return res.status(404).json({ error: 'Project not found' });
    const shortWords = proj.topic.replace(/[?।!]/g, '').split(/\s+/).slice(0, 4).join(' ');
    const variations = req.body.variations || [
      { variant_number: 1, headline_text: shortWords || 'अद्भुत सनातन रहस्य', sub_text: 'जानिए गहरा आध्यात्मिक भाव', logo_position: proj.logo_position || 'top-right' },
      { variant_number: 2, headline_text: 'गहरा आध्यात्मिक सत्य!', sub_text: proj.topic.slice(0, 38), logo_position: 'top-left' },
      { variant_number: 3, headline_text: 'क्या आप जानते हैं?', sub_text: proj.channel.name, logo_position: 'top-right' },
    ];
    const rendered = await renderThumbnails({ projectDir: getProjectDir(proj.id), channelName: proj.channel.name, logoUrl: proj.channel.logo_path, visualStyle: proj.visual_style || 'papercraft', logoPosition: proj.logo_position || 'top-right', variations });
    db.prepare('DELETE FROM thumbnails WHERE project_id = ?').run(proj.id);
    const ins = db.prepare(`INSERT INTO thumbnails (id, project_id, variant_number, headline_text, sub_text, logo_position, image_path_jpg, image_path_png) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const r of rendered) ins.run(v4Fallback('th'), proj.id, r.variant_number, r.headline_text, r.sub_text || '', r.logo_position || 'top-right', toMediaUrl(r.jpgPath), toMediaUrl(r.pngPath));
    res.json(loadFullProject(proj.id, req.user));
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/projects/:id/shorts', requireActiveAccess, (req, res) => {
  const proj = loadFullProject(req.params.id, req.user);
  if (!proj) return res.status(404).json({ error: 'Project not found' });
  if (!proj.script_text) return res.status(400).json({ error: 'Generate script first.' });
  const list = buildShortsFromProject(proj.topic, proj.channel, proj.script_text);
  db.prepare('DELETE FROM shorts WHERE project_id = ?').run(proj.id);
  const ins = db.prepare(`INSERT INTO shorts (id, project_id, short_number, hook_text, narration_text, cta_text, seo_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'planned')`);
  const queued = [];
  for (const s of list) {
    const sid = v4Fallback('sh');
    ins.run(sid, proj.id, s.short_number, s.hook_text, s.narration_text, s.cta_text, JSON.stringify(s.seo));
    if (req.body.render !== false) queued.push(queue.enqueueJob('render_short', { userId: req.user.id, projectId: proj.id, payload: { shortId: sid, draft: Boolean(req.body.draft) } }));
  }
  res.json({ project: loadFullProject(proj.id, req.user), jobs: queued });
});

app.post('/api/projects/:id/render-long', requireActiveAccess, (req, res) => {
  const proj = loadFullProject(req.params.id, req.user);
  if (!proj) return res.status(404).json({ error: 'Project not found' });
  const job = queue.enqueueJob('render_long_video', { userId: req.user.id, projectId: proj.id, payload: { draft: Boolean(req.body.draft), fps: req.body.fps || 30 } });
  res.json({ ok: true, job });
});

app.post('/api/projects/:id/generate-all', requireActiveAccess, async (req, res) => {
  try {
    const proj = loadFullProject(req.params.id, req.user);
    if (!proj) return res.status(404).json({ error: 'Project not found' });
    const research = await researchTopic(proj.topic);
    const out = await generateScript({ topic: proj.topic, channel: proj.channel, research, provider: 'auto', projectId: proj.id });
    const scenes = buildScenePlanFromScript(out.script, null, proj.visual_style || 'papercraft');
    db.prepare('DELETE FROM scenes WHERE project_id = ?').run(proj.id);
    const insS = db.prepare(`INSERT INTO scenes (id, project_id, scene_number, narration_text, start_time, end_time, visual_prompt, character_desc, background_desc, animation_notes, camera_move, sfx_cue, transition_type, variant_seed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`);
    scenes.forEach((s) => insS.run(v4Fallback('scn'), proj.id, s.scene_number, s.narration_text, s.start_time, s.end_time, s.visual_prompt, s.character_desc, s.background_desc, s.animation_notes, s.camera_move, s.sfx_cue, s.transition_type));
    const seo = buildSeoPackage(proj.topic, proj.channel);
    const validation = validateScriptAndScenes(out.script, scenes, proj.channel);
    db.prepare(`UPDATE projects SET research_json=?, script_text=?, seo_json=?, validation_json=?, status='ready_to_render', updated_at=datetime('now') WHERE id=?`)
      .run(JSON.stringify(research), out.script, JSON.stringify(seo), JSON.stringify(validation), proj.id);

    const shortWords = proj.topic.replace(/[?।!]/g, '').split(/\s+/).slice(0, 4).join(' ');
    const renderedThumbs = await renderThumbnails({
      projectDir: getProjectDir(proj.id), channelName: proj.channel.name, logoUrl: proj.channel.logo_path,
      visualStyle: proj.visual_style || 'papercraft', logoPosition: proj.logo_position || 'top-right',
      variations: [
        { variant_number: 1, headline_text: shortWords, sub_text: 'जानिए गहरा आध्यात्मिक भाव', logo_position: 'top-right' },
        { variant_number: 2, headline_text: 'गहरा आध्यात्मिक सत्य!', sub_text: proj.topic.slice(0, 38), logo_position: 'top-left' },
        { variant_number: 3, headline_text: 'क्या आप जानते हैं?', sub_text: proj.channel.name, logo_position: 'top-right' },
      ],
    });
    db.prepare('DELETE FROM thumbnails WHERE project_id = ?').run(proj.id);
    const insT = db.prepare(`INSERT INTO thumbnails (id, project_id, variant_number, headline_text, sub_text, logo_position, image_path_jpg, image_path_png) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const r of renderedThumbs) insT.run(v4Fallback('th'), proj.id, r.variant_number, r.headline_text, r.sub_text, r.logo_position, toMediaUrl(r.jpgPath), toMediaUrl(r.pngPath));

    const shortsList = buildShortsFromProject(proj.topic, proj.channel, out.script);
    db.prepare('DELETE FROM shorts WHERE project_id = ?').run(proj.id);
    const insSh = db.prepare(`INSERT INTO shorts (id, project_id, short_number, hook_text, narration_text, cta_text, seo_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'planned')`);
    for (const s of shortsList) insSh.run(v4Fallback('sh'), proj.id, s.short_number, s.hook_text, s.narration_text, s.cta_text, JSON.stringify(s.seo));

    const job = queue.enqueueJob('render_long_video', { userId: req.user.id, projectId: proj.id, payload: { draft: Boolean(req.body.draft), fps: 30 } });
    res.json({ ok: true, project: loadFullProject(proj.id, req.user), job });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/projects/:id/export-json', requireAuth, (req, res) => {
  const proj = loadFullProject(req.params.id, req.user);
  if (!proj) return res.status(404).json({ error: 'Project not found' });
  res.setHeader('Content-Disposition', `attachment; filename="${proj.id}.studio.json"`);
  res.json(proj);
});

app.post('/api/projects/import-json', requireActiveAccess, (req, res) => {
  const data = req.body;
  if (!data || !data.topic) return res.status(400).json({ error: 'Invalid project JSON' });
  const ch = db.prepare('SELECT id FROM channels WHERE user_id = ? LIMIT 1').get(req.user.id);
  const newId = v4Fallback('proj');
  db.prepare(`INSERT INTO projects (id, user_id, channel_id, topic, visual_style, visual_platform, music_style, script_text, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft')`)
    .run(newId, req.user.id, ch.id, data.topic, data.visual_style || 'papercraft', data.visual_platform || 'antigravity-3d', data.music_style || 'devotional', data.script_text || '');
  res.json(loadFullProject(newId, req.user));
});

app.post('/api/projects/:id/assets3d', requireActiveAccess, async (req, res) => {
  try {
    const p = loadFullProject(req.params.id, req.user);
    if (!p) return res.status(404).json({ error: 'Project not found' });
    await render3dAssets({
      projectDir: getProjectDir(p.id),
      channelName: p.channel.name,
      visualStyle: p.visual_style,
      visualPlatform: p.visual_platform || 'antigravity-3d',
      scenes: p.scenes,
    });
    res.json(loadFullProject(p.id, req.user));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =====================================================
// REAL-TIME SSE JOB STREAM, CANCEL & RETRY
// =====================================================
app.get('/api/jobs/stream', requireAuth, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  queue.addSseClient(res, req.user);
  const initial = db.prepare('SELECT * FROM jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT 10').all(req.user.id)
    .map((j) => ({ ...j, eta_seconds: queue.computeEtaSeconds(j) }));
  res.write(`data: ${JSON.stringify({ type: 'snapshot', jobs: initial })}\n\n`);
});

app.get('/api/jobs', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT 40').all(req.user.id)
    .map((j) => ({ ...j, eta_seconds: queue.computeEtaSeconds(j) }));
  res.json(rows);
});

app.post('/api/jobs/:id/retry', requireAuth, (req, res) => {
  const j = db.prepare('SELECT * FROM jobs WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!j) return res.status(404).json({ error: 'Job not found' });
  res.json(queue.retryJob(j.id));
});

app.post('/api/jobs/:id/cancel', requireAuth, (req, res) => {
  const j = db.prepare('SELECT * FROM jobs WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!j) return res.status(404).json({ error: 'Job not found' });
  res.json(queue.cancelJob(j.id));
});

// =====================================================
// CLIPS, MEDIA LIBRARY, YOUTUBE & RECOMMENDATIONS
// =====================================================
app.get('/api/clips', requireAuth, (req, res) => {
  res.json(db.prepare('SELECT * FROM clip_edits WHERE user_id = ? ORDER BY created_at DESC LIMIT 30').all(req.user.id));
});

app.post('/api/clips/upload', requireActiveAccess, upload.single('clip'), async (req, res) => {
  try {
    const chk = sec.validateUploadedFile(req.file);
    if (!chk.ok) return res.status(400).json({ error: chk.error });
    const id = v4Fallback('clp');
    const dstDir = path.join(DATA_DIR, 'clips', id);
    fs.mkdirSync(dstDir, { recursive: true });
    const dst = path.join(dstDir, `source${chk.ext}`);
    fs.renameSync(req.file.path, dst);
    const meta = await clipEd.probeClip(dst);
    db.prepare(`INSERT INTO clip_edits (id, user_id, original_name, source_path, duration_sec, status) VALUES (?, ?, ?, ?, ?, 'uploaded')`)
      .run(id, req.user.id, req.file.originalname, toMediaUrl(dst), meta.duration);
    db.prepare(`INSERT INTO media_library (id, user_id, kind, original_name, file_path, size_bytes) VALUES (?, ?, 'video', ?, ?, ?)`)
      .run(v4Fallback('med'), req.user.id, req.file.originalname, toMediaUrl(dst), meta.sizeBytes);
    res.json({ ok: true, clip: db.prepare('SELECT * FROM clip_edits WHERE id = ?').get(id), meta });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/clips/:id/detect-scenes', requireActiveAccess, async (req, res) => {
  const c = db.prepare('SELECT * FROM clip_edits WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!c) return res.status(404).json({ error: 'Clip not found' });
  const cuts = await clipEd.detectScenes(path.join(DATA_DIR, c.source_path.replace(/^\/media\//, '')));
  res.json({ ok: true, cuts });
});

app.post('/api/clips/:id/process', requireActiveAccess, async (req, res) => {
  try {
    const c = db.prepare('SELECT * FROM clip_edits WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
    if (!c) return res.status(404).json({ error: 'Clip not found' });
    const srcAbs = path.join(DATA_DIR, c.source_path.replace(/^\/media\//, ''));
    const outAbs = path.join(path.dirname(srcAbs), `processed_${Date.now()}.mp4`);
    db.prepare("UPDATE clip_edits SET status = 'processing' WHERE id = ?").run(c.id);
    const outMeta = await clipEd.processClip(srcAbs, outAbs, req.body || {});
    db.prepare(`UPDATE clip_edits SET output_path = ?, operations_json = ?, status = 'ready', error_message = NULL WHERE id = ?`)
      .run(toMediaUrl(outAbs), JSON.stringify(req.body || {}), c.id);
    res.json({ ok: true, clip: db.prepare('SELECT * FROM clip_edits WHERE id = ?').get(c.id), outMeta });
  } catch (err) {
    db.prepare("UPDATE clip_edits SET status = 'failed', error_message = ? WHERE id = ?").run(err.message, req.params.id);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/media-library', requireAuth, (req, res) => {
  res.json(db.prepare('SELECT * FROM media_library WHERE user_id = ? ORDER BY created_at DESC LIMIT 60').all(req.user.id));
});

app.get('/api/youtube/auth-url', requireAuth, (req, res) => {
  try { res.json({ url: yt.buildAuthUrl(req.query.channel_id || '') }); } catch (err) { res.status(400).json({ error: err.message }); }
});

app.get('/api/youtube/callback', async (req, res) => {
  try {
    const info = await yt.exchangeCodeForTokens(String(req.query.code), String(req.query.state || ''));
    res.send(`<html><body style="font-family:sans-serif;background:#111;color:#ffd04a;padding:40px;text-align:center;"><h2>YouTube Connected: ${info.ytTitle}</h2><p>You can close this window and return to ${APP_NAME}.</p></body></html>`);
  } catch (err) { res.status(400).send(`YouTube OAuth error: ${err.message}`); }
});

app.get('/api/youtube/playlists', requireAuth, async (req, res) => {
  try { res.json({ playlists: await yt.listPlaylists(req.query.channel_id) }); } catch (err) { res.status(400).json({ error: err.message }); }
});

app.get('/api/youtube/analytics', requireAuth, async (req, res) => {
  try { res.json(await yt.getChannelAnalytics(req.query.channel_id, { startDate: req.query.startDate, endDate: req.query.endDate })); }
  catch (err) { res.status(500).json({ connected: false, error: err.message }); }
});

app.get('/api/youtube/uploads', requireAuth, (req, res) => {
  res.json(db.prepare('SELECT * FROM youtube_uploads WHERE user_id = ? ORDER BY created_at DESC LIMIT 40').all(req.user.id));
});

app.post('/api/youtube/upload', requireActiveAccess, (req, res) => {
  try {
    const draft = yt.createUploadDraft({ ...req.body, userId: req.user.id });
    let job = null;
    if (req.body.submitNow) job = queue.enqueueJob('youtube_upload', { userId: req.user.id, projectId: draft.project_id, payload: { uploadId: draft.id } });
    res.json({ ok: true, upload: draft, job });
  } catch (err) { res.status(400).json({ error: err.message }); }
});

app.post('/api/youtube/uploads/:id/retry', requireActiveAccess, (req, res) => {
  const rec = db.prepare('SELECT * FROM youtube_uploads WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!rec) return res.status(404).json({ error: 'Upload not found' });
  const job = queue.enqueueJob('youtube_upload', { userId: req.user.id, projectId: rec.project_id, payload: { uploadId: rec.id } });
  res.json({ ok: true, job });
});

app.get('/api/recommendations', requireAuth, async (req, res) => {
  const channelId = req.query.channel_id || db.prepare('SELECT id FROM channels WHERE user_id = ? LIMIT 1').get(req.user.id)?.id;
  let analytics = null;
  try { if (channelId) analytics = await yt.getChannelAnalytics(channelId); } catch { analytics = null; }
  res.json(recSvc.generateRecommendations({ channelId, userId: req.user.id, analytics }));
});

// =====================================================
// HELP, SUPPORT & SOFTWARE UPDATES
// =====================================================
app.post('/api/support/ticket', (req, res) => {
  const { name, email, phone, category, message } = req.body;
  if (!name || !email || !message) return res.status(400).json({ error: 'Name, email, and message are required.' });
  const id = v4Fallback('tkt');
  db.prepare('INSERT INTO support_tickets (id, user_id, name, email, phone, category, message) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, req.user?.id || null, name, email, phone || '', category || 'General', message);
  res.json({ ok: true, ticketId: id, supportContact: OWNER_INFO });
});

app.get('/api/updates/check', async (req, res) => {
  const current = String(req.query.current || '1.0.0');
  const latest = db.prepare('SELECT * FROM app_versions WHERE is_active=1 AND is_rolled_back=0 ORDER BY published_at DESC, version DESC LIMIT 1').get();
  let latestVersion = latest?.version || '1.0.1';
  let release = latest || null;
  try {
    const ghRel = await fetch('https://anurag-visuals-ai-yt-studio.github.io/Anurag-visuals-AI-Video-Studio/version.json', { signal: AbortSignal.timeout(3500) });
    if (ghRel.ok) {
      const remote = await ghRel.json();
      if (remote.version && remote.version !== current) {
        latestVersion = remote.version;
        release = { ...(release || {}), ...remote };
      }
    }
  } catch {}
  res.json({
    currentVersion: current,
    latestVersion,
    updateAvailable: Boolean(latestVersion && latestVersion !== current),
    release,
  });
});

app.get('/api/downloads', (req, res) => {
  const distDir = path.join(ROOT, 'dist');
  const findBuilt = (rx) => {
    if (!fs.existsSync(distDir)) return null;
    const f = fs.readdirSync(distDir).find((name) => rx.test(name));
    return f ? `/downloads-bin/${f}` : null;
  };
  res.json({
    pwa: { available: true, label: 'Install Web App (Chrome / Edge / Android / iOS Safari)', action: 'pwa' },
    windows: { available: Boolean(findBuilt(/\.exe$/i)), url: findBuilt(/\.exe$/i), note: 'Compiled Windows Desktop Launcher (.exe)' },
    macos: { available: Boolean(findBuilt(/\.dmg$/i)), url: findBuilt(/\.dmg$/i), note: 'Built via macOS runner (.github/workflows/build-all-platforms.yml)' },
    linux: { available: Boolean(findBuilt(/\.AppImage$/i)), url: findBuilt(/\.AppImage$/i), note: 'Built via Ubuntu runner (.github/workflows/build-all-platforms.yml)' },
    android: { available: Boolean(findBuilt(/\.apk$/i)), url: findBuilt(/\.apk$/i), note: 'Capacitor Android APK build (requires Android SDK / GitHub Actions)' },
    ios: { available: false, url: null, note: 'Installable via Safari PWA (Add to Home Screen). Native IPA requires macOS + Xcode + Apple Developer signing.' },
  });
});

app.get('/master', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'master.html'));
});

app.post('/api/projects/:id/open-folder', requireAuth, (req, res) => {
  const p = loadFullProject(req.params.id, req.user);
  if (!p) return res.status(404).json({ error: 'Project not found' });
  const dir = getProjectDir(p.id);
  if (process.platform === 'win32') {
    try { require('child_process').spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' }).unref(); } catch {}
  }
  res.json({ ok: true, folder: dir });
});

app.post('/api/access-requests', requireAuth, (req, res) => {
  const email = String(req.body.email || req.user.email || '').trim().toLowerCase();
  const name = String(req.body.name || req.user.name || 'Friend').trim();
  const reason = String(req.body.reason || 'Requesting Free VIP Access').trim();
  if (!email) return res.status(400).json({ error: 'Email is required' });
  const id = v4Fallback('freq');
  db.prepare(`INSERT INTO free_access_requests (id, user_id, email, name, reason, status) VALUES (?, ?, ?, ?, ?, 'pending')`)
    .run(id, req.user.id, email, name, reason);
  logAudit(req.user.id, 'free_access_requested', email);
  res.json({ ok: true, id, status: 'pending', message: 'Request sent to Master Automation Notifications!' });
});

app.get('/api/access-requests/mine', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT * FROM free_access_requests WHERE user_id = ? OR lower(email) = ? ORDER BY created_at DESC LIMIT 10')
    .all(req.user.id, (req.user.email || '').toLowerCase());
  res.json(rows);
});

app.get('/api/admin/access-requests', requireOwner, (req, res) => {
  res.json(db.prepare('SELECT * FROM free_access_requests ORDER BY created_at DESC LIMIT 50').all());
});

app.post('/api/admin/access-requests/:id/approve', requireOwner, (req, res) => {
  const r = db.prepare('SELECT * FROM free_access_requests WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Request not found' });
  db.prepare("UPDATE free_access_requests SET status = 'approved', admin_note = ?, reviewed_at = datetime('now') WHERE id = ?")
    .run(req.body.note || 'Approved by Owner (Free Forever)', r.id);
  if (r.user_id) db.prepare('UPDATE users SET free_unlocked = 1, lifetime_access = 1 WHERE id = ?').run(r.user_id);
  if (r.email) db.prepare('UPDATE users SET free_unlocked = 1, lifetime_access = 1 WHERE lower(email) = ?').run(r.email.toLowerCase());
  logAudit(req.user.id, 'free_access_approved', r.email);
  res.json({ ok: true });
});

app.post('/api/admin/access-requests/:id/reject', requireOwner, (req, res) => {
  db.prepare("UPDATE free_access_requests SET status = 'rejected', admin_note = ?, reviewed_at = datetime('now') WHERE id = ?")
    .run(req.body.note || 'Declined', req.params.id);
  res.json({ ok: true });
});

app.post('/api/admin/users/:id/grant-free', requireOwner, (req, res) => {
  const val = req.body.free ? 1 : 0;
  db.prepare('UPDATE users SET free_unlocked = ?, lifetime_access = ? WHERE id = ?').run(val, val, req.params.id);
  logAudit(req.user.id, val ? 'free_unlocked' : 'free_revoked', req.params.id);
  res.json({ ok: true });
});

app.post('/api/admin/tickets/:id/resolve', requireOwner, (req, res) => {
  db.prepare("UPDATE support_tickets SET status = 'resolved' WHERE id = ?").run(req.params.id);
  res.json({ ok: true });
});

app.get('/api/admin/errors', requireOwner, (req, res) => {
  const failedJobs = db.prepare('SELECT id, user_id, project_id, job_type, error_message, created_at FROM jobs WHERE status = "failed" ORDER BY created_at DESC LIMIT 30').all();
  const errorLogs = db.prepare('SELECT * FROM audit_logs WHERE level = "error" ORDER BY created_at DESC LIMIT 30').all();
  const tickets = db.prepare('SELECT * FROM support_tickets ORDER BY created_at DESC LIMIT 30').all();
  res.json({ failedJobs, errorLogs, tickets });
});

// =====================================================
// MASTER OWNER ADMIN PANEL (STRICTLY ROLE === 'owner')
// =====================================================
app.get('/api/admin/overview', requireOwner, (req, res) => {
  const users = db.prepare('SELECT id, email, name, picture, role, email_verified, trial_started_at, trial_expires_at, is_suspended, lifetime_access, free_unlocked, created_at, last_login_at FROM users ORDER BY last_login_at DESC, created_at DESC').all();
  const subs = db.prepare('SELECT * FROM subscriptions ORDER BY created_at DESC LIMIT 50').all();
  const jobs = db.prepare('SELECT id, user_id, job_type, status, progress, error_message, created_at FROM jobs ORDER BY created_at DESC LIMIT 30').all();
  const tickets = db.prepare('SELECT * FROM support_tickets ORDER BY created_at DESC LIMIT 30').all();
  const versions = db.prepare('SELECT * FROM app_versions ORDER BY published_at DESC').all();
  const logs = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 40').all();

  const now = Date.now();
  const trialUsers = users.filter((u) => u.role !== 'owner' && u.trial_expires_at && new Date(u.trial_expires_at).getTime() > now).length;
  const expiredTrialUsers = users.filter((u) => u.role !== 'owner' && u.trial_expires_at && new Date(u.trial_expires_at).getTime() <= now).length;
  const activeSubs = subs.filter((s) => s.status === 'active');
  const monthlyRev = activeSubs.filter((s) => s.plan_id === 'monthly').reduce((a, s) => a + s.amount_inr, 0);
  const yearlyRev = activeSubs.filter((s) => s.plan_id === 'yearly').reduce((a, s) => a + s.amount_inr, 0);

  res.json({
    summary: {
      totalUsers: users.length,
      trialUsers,
      expiredTrialUsers,
      paidSubscribers: activeSubs.length,
      monthlyRevenueInr: monthlyRev,
      yearlyRevenueInr: yearlyRev,
      totalVideosRendered: db.prepare("SELECT COUNT(*) as c FROM projects WHERE status='video_ready'").get().c,
      failedJobs: jobs.filter((j) => j.status === 'failed').length,
    },
    providers: getProvidersStatus(),
    users, subs, jobs, tickets, versions, logs,
  });
});

app.post('/api/admin/users/:id/suspend', requireOwner, (req, res) => {
  const susp = req.body.suspended ? 1 : 0;
  db.prepare('UPDATE users SET is_suspended = ? WHERE id = ? AND role != \'owner\'').run(susp, req.params.id);
  if (susp) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/admin/users/:id/grant-lifetime', requireOwner, (req, res) => {
  db.prepare('UPDATE users SET lifetime_access = ? WHERE id = ?').run(req.body.lifetime ? 1 : 0, req.params.id);
  res.json({ ok: true });
});

app.post('/api/admin/updates', requireOwner, (req, res) => {
  const { version, minSupportedVersion, releaseNotes, windowsUrl, androidUrl } = req.body;
  if (!version) return res.status(400).json({ error: 'Version is required' });
  const id = v4Fallback('ver');
  db.prepare('INSERT INTO app_versions (id, version, min_supported_version, release_notes, windows_url, android_url, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)')
    .run(id, version, minSupportedVersion || '1.0.0', releaseNotes || '', windowsUrl || '/downloads-bin/ANURAG_VISUALS_AI_YT_STUDIO.exe', androidUrl || '/downloads-bin/AnuragVisualsAIStudio-release.apk');
  logAudit(req.user.id, 'version_published', version);
  res.json({ ok: true, id });
});

app.post('/api/admin/updates/:id/rollback', requireOwner, (req, res) => {
  db.prepare('UPDATE app_versions SET is_rolled_back = 1, is_active = 0 WHERE id = ?').run(req.params.id);
  logAudit(req.user.id, 'version_rolled_back', req.params.id);
  res.json({ ok: true });
});

app.post('/api/admin/keys', requireOwner, (req, res) => {
  const allowed = ['GEMINI_API_KEY', 'GEMINI_MODEL', 'ANTHROPIC_API_KEY', 'CLAUDE_MODEL', 'GOOGLE_AUTH_CLIENT_ID', 'GOOGLE_AUTH_CLIENT_SECRET', 'YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'];
  const stmt = db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')`);
  let saved = 0;
  for (const k of allowed) {
    if (typeof req.body[k] === 'string' && req.body[k].trim() !== '') { stmt.run(k, req.body[k].trim()); saved++; }
  }
  res.json({ ok: true, saved, providers: getProvidersStatus() });
});

app.post('/api/admin/backup', requireOwner, (req, res) => {
  const dst = backupDatabase();
  res.json({ ok: true, backupFile: path.basename(dst) });
});

app.use((err, req, res, next) => {
  console.error('Unhandled Express error:', err);
  if (req.path.startsWith('/api/')) {
    return res.status(500).json({ error: err.message || 'Internal Server Error' });
  }
  return res.status(500).send(err.message || 'Internal Server Error');
});

const PORT = Number(process.env.PORT) || 4200;
const HOST = process.env.HOST || '0.0.0.0';

function startServer({ port = PORT, host = HOST } = {}) {
  queue.startQueueWorker();
  return new Promise((resolve, reject) => {
    const srv = app.listen(port, host, () => {
      const addr = srv.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      console.log(`${APP_NAME} running at http://127.0.0.1:${actualPort}`);
      resolve({ server: srv, port: actualPort });
    });
    srv.on('error', reject);
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

module.exports = { app, startServer };
