const crypto = require('crypto');
const { db, logAudit } = require('../db/database');
const { getSetting } = require('./ai_providers');
const { v4Fallback } = require('./util');

/**
 * Authentication & User Account Isolation Service
 * - Google OAuth 2.0 + PKCE (normal users NEVER enter OAuth Client ID!)
 * - Email/Password registration + scrypt hashing + duplicate prevention
 * - Email verification token + Forgot/Reset password
 * - Strictly separate from YouTube channel authorization
 * - 3-Day Free Trial starts on account registration (server-side UTC timestamps)
 * - Zero unauthenticated fallback!
 */

const pkceStore = new Map(); // state -> { codeVerifier, createdAt }

function hashToken(tok) {
  return crypto.createHash('sha256').update(String(tok)).digest('hex');
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function createDefaultUserChannel(userId, userName) {
  const existing = db.prepare('SELECT id FROM channels WHERE user_id = ? LIMIT 1').get(userId);
  if (existing) return existing.id;
  const chId = v4Fallback('ch');
  db.prepare(`
    INSERT INTO channels (
      id, user_id, name, niche, presenter, logo_path, voice_id, voice_rate, voice_pitch,
      intro_text, outro_text, default_visibility, default_logo_pos, default_visual_style, default_music_style
    ) VALUES (?, ?, ?, 'Educational & Storytelling', ?, '/assets/brand_logo.png', 'hi-IN-MadhurNeural', '+6%', '+0Hz', ?, ?, 'private', 'top-right', 'papercraft', 'devotional')
  `).run(
    chId,
    userId,
    `${userName.split(' ')[0]}'s Channel`,
    userName.split(' ')[0],
    `नमस्कार दोस्तों, स्वागत है आपका हमारे चैनल में।`,
    `अगर यह वीडियो पसंद आया हो तो Like, Share और Subscribe अवश्य करें।`
  );
  return chId;
}

function issueSession(userId, userAgent = '') {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + 30 * 24 * 3600 * 1000;
  db.prepare('INSERT INTO sessions (token_hash, user_id, user_agent, expires_at) VALUES (?, ?, ?, ?)')
    .run(hashToken(token), userId, String(userAgent || '').slice(0, 200), expiresAt);
  return { token, expiresAt };
}

function makeAvatarDataUri(name) {
  const initials = String(name || 'AV').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || 'AV';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FF6B00"/><stop offset="100%" stop-color="#FFD04A"/></linearGradient></defs><rect width="128" height="128" rx="64" fill="#1b120e"/><circle cx="64" cy="64" r="58" fill="none" stroke="url(#g)" stroke-width="6"/><text x="64" y="76" font-family="Segoe UI,Arial,sans-serif" font-size="46" font-weight="700" fill="#FFF5E6" text-anchor="middle">${initials}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function registerWithEmail({ email, password, name, userAgent = '' }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  if (!password || String(password).length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }
  if (!cleanName) throw new Error('Please enter your full name.');

  const dup = db.prepare('SELECT id FROM users WHERE lower(email) = ?').get(cleanEmail);
  if (dup) throw new Error('An account with this email already exists. Please log in instead.');

  const uid = v4Fallback('usr');
  const verTok = crypto.randomBytes(20).toString('hex');
  const now = new Date();
  const trialExp = new Date(now.getTime() + 3 * 24 * 3600 * 1000); // Exact 3-day server-side trial

  const ownerEmail = (process.env.OWNER_EMAIL || 'anuragthakkar4@gmail.com').toLowerCase();
  const isOwner = cleanEmail === ownerEmail;
  const avatarUri = makeAvatarDataUri(cleanName);

  db.prepare(`
    INSERT INTO users (
      id, email, password_hash, name, picture, role, email_verified, verification_token,
      trial_started_at, trial_expires_at, lifetime_access
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    uid, cleanEmail, hashPassword(password), cleanName, avatarUri,
    isOwner ? 'owner' : 'user', isOwner ? 1 : 0, verTok,
    now.toISOString(), trialExp.toISOString(), isOwner ? 1 : 0
  );

  createDefaultUserChannel(uid, cleanName);
  const sess = issueSession(uid, userAgent);
  logAudit(uid, 'user_registered', cleanEmail);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
  return { user, sessionToken: sess.token, verificationToken: verTok };
}

function loginWithEmail({ email, password, userAgent = '' }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(cleanEmail);
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw new Error('Invalid email or password.');
  }
  if (user.is_suspended) {
    throw new Error('This account has been suspended by the administrator. Contact anuragthakkar4@gmail.com.');
  }
  db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(user.id);
  const sess = issueSession(user.id, userAgent);
  logAudit(user.id, 'user_login_email', cleanEmail);
  return { user, sessionToken: sess.token };
}

function verifyEmailToken(token) {
  const u = db.prepare('SELECT * FROM users WHERE verification_token = ?').get(String(token || ''));
  if (!u) throw new Error('Invalid or expired verification link.');
  db.prepare('UPDATE users SET email_verified = 1, verification_token = NULL WHERE id = ?').run(u.id);
  logAudit(u.id, 'email_verified', u.email);
  return { ok: true, email: u.email };
}

function requestPasswordReset(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const u = db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(cleanEmail);
  if (!u) throw new Error('No account found with that email.');
  const tok = crypto.randomBytes(16).toString('hex');
  const exp = Date.now() + 30 * 60 * 1000;
  db.prepare('UPDATE users SET reset_token = ?, reset_expires_at = ? WHERE id = ?').run(tok, exp, u.id);
  logAudit(u.id, 'password_reset_requested', cleanEmail);
  return { ok: true, resetToken: tok, expiresInMinutes: 30 };
}

function resetPassword({ token, newPassword }) {
  if (!newPassword || String(newPassword).length < 6) throw new Error('Password must be at least 6 characters.');
  const u = db.prepare('SELECT * FROM users WHERE reset_token = ? AND reset_expires_at > ?').get(String(token || ''), Date.now());
  if (!u) throw new Error('Reset token is invalid or expired.');
  db.prepare('UPDATE users SET password_hash = ?, reset_token = NULL, reset_expires_at = NULL WHERE id = ?')
    .run(hashPassword(newPassword), u.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  logAudit(u.id, 'password_reset_completed', u.email);
  return { ok: true };
}

function buildGoogleLoginUrl(origin = 'http://127.0.0.1:4200') {
  const clientId = getSetting('GOOGLE_AUTH_CLIENT_ID') || getSetting('YOUTUBE_CLIENT_ID');
  if (!clientId) {
    throw new Error('Google Sign-In is not configured on the server yet (missing GOOGLE_AUTH_CLIENT_ID in backend .env). Please use Email/Password sign-up or ask the administrator to configure Google OAuth.');
  }
  const state = crypto.randomBytes(16).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  pkceStore.set(state, { codeVerifier, createdAt: Date.now() });

  const redirectUri = getSetting('GOOGLE_AUTH_REDIRECT_URI', `${origin}/api/auth/google/callback`);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

async function handleGoogleLoginCallback({ code, state }, origin = 'http://127.0.0.1:4200', userAgent = '') {
  const clientId = getSetting('GOOGLE_AUTH_CLIENT_ID') || getSetting('YOUTUBE_CLIENT_ID');
  const clientSecret = getSetting('GOOGLE_AUTH_CLIENT_SECRET') || getSetting('YOUTUBE_CLIENT_SECRET');
  const redirectUri = getSetting('GOOGLE_AUTH_REDIRECT_URI', `${origin}/api/auth/google/callback`);
  const pkce = pkceStore.get(String(state || ''));
  pkceStore.delete(String(state || ''));

  const bodyParams = {
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  };
  if (pkce?.codeVerifier) bodyParams.code_verifier = pkce.codeVerifier;

  const tokResp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(bodyParams),
  });
  const tok = await tokResp.json();
  if (!tokResp.ok) throw new Error(tok.error_description || tok.error || 'Google authentication failed');

  const uResp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${tok.access_token}` },
  });
  const profile = await uResp.json();
  if (!uResp.ok || !profile.sub) throw new Error('Failed to verify Google user profile');

  const cleanEmail = String(profile.email || '').toLowerCase();
  const ownerEmail = (process.env.OWNER_EMAIL || 'anuragthakkar4@gmail.com').toLowerCase();
  const isOwner = cleanEmail === ownerEmail;

  let user = db.prepare('SELECT * FROM users WHERE google_sub = ? OR (email IS NOT NULL AND lower(email) = ?)').get(profile.sub, cleanEmail);
  if (!user) {
    const uid = isOwner ? 'owner-anurag' : v4Fallback('usr');
    const now = new Date();
    const trialExp = new Date(now.getTime() + 3 * 24 * 3600 * 1000);
    db.prepare(`
      INSERT INTO users (
        id, google_sub, email, name, picture, role, email_verified,
        trial_started_at, trial_expires_at, lifetime_access
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(uid, profile.sub, cleanEmail, profile.name || 'Google User', profile.picture || '/icons/icon-192.png', isOwner ? 'owner' : 'user', now.toISOString(), trialExp.toISOString(), isOwner ? 1 : 0);
    createDefaultUserChannel(uid, profile.name || 'Creator');
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
  } else {
    if (user.is_suspended) throw new Error('Account suspended. Contact anuragthakkar4@gmail.com.');
    db.prepare(`UPDATE users SET google_sub=?, email=?, name=?, picture=?, email_verified=1, last_login_at=datetime('now') WHERE id=?`)
      .run(profile.sub, cleanEmail || user.email, profile.name || user.name, profile.picture || user.picture, user.id);
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  }

  const sess = issueSession(user.id, userAgent);
  logAudit(user.id, 'user_login_google', cleanEmail);
  return { user, sessionToken: sess.token, expiresAt: sess.expiresAt };
}

function getUserFromRequest(req) {
  const authHeader = req.headers.authorization || '';
  const cookieHeader = req.headers.cookie || '';
  let rawToken = null;
  if (authHeader.startsWith('Bearer ')) rawToken = authHeader.slice(7).trim();
  if (!rawToken) {
    const m = cookieHeader.match(/(?:^|;\s*)bhakti_session=([^;]+)/);
    if (m) rawToken = decodeURIComponent(m[1]);
  }
  if (rawToken) {
    const sess = db.prepare('SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?').get(hashToken(rawToken), Date.now());
    if (sess) {
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(sess.user_id);
      if (user && !user.is_suspended) {
        return { user, isAuthenticated: true, sessionToken: rawToken };
      }
    }
  }
  return { user: null, isAuthenticated: false, sessionToken: null };
}

function logoutSession(rawToken) {
  if (!rawToken) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(rawToken));
}

function logoutAllDevices(userId) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

function deleteUserAccount(userId) {
  const u = db.prepare('SELECT role FROM users WHERE id = ?').get(userId);
  if (u?.role === 'owner') throw new Error('Owner account cannot be self-deleted.');
  db.prepare('DELETE FROM projects WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM channels WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM clip_edits WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM media_library WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM youtube_accounts WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM youtube_uploads WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);
}

function sanitizeUser(u) {
  if (!u) return null;
  const { password_hash, verification_token, reset_token, reset_expires_at, ...safe } = u;
  return safe;
}

module.exports = {
  registerWithEmail,
  loginWithEmail,
  verifyEmailToken,
  requestPasswordReset,
  resetPassword,
  buildGoogleLoginUrl,
  handleGoogleLoginCallback,
  getUserFromRequest,
  logoutSession,
  logoutAllDevices,
  deleteUserAccount,
  sanitizeUser,
  issueSession,
};
