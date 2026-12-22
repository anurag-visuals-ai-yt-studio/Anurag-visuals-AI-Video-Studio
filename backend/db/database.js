const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '../..');
const DB_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const DB_PATH = path.join(DB_DIR, 'studio.db');

fs.mkdirSync(DB_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

// Node 24 node:sqlite strictly rejects `undefined` parameters; normalize to `null`
const origPrepare = db.prepare.bind(db);
db.prepare = function safePrepare(sql) {
  const stmt = origPrepare(sql);
  for (const m of ['run', 'get', 'all']) {
    const orig = stmt[m].bind(stmt);
    stmt[m] = (...args) => orig(...args.map((v) => (v === undefined ? null : v)));
  }
  return stmt;
};

function addColumnIfMissing(table, colDef) {
  const colName = colDef.split(/\s+/)[0];
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(colName)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${colDef};`);
  }
}

function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      google_sub TEXT UNIQUE,
      email TEXT UNIQUE,
      password_hash TEXT,
      name TEXT NOT NULL,
      picture TEXT,
      role TEXT DEFAULT 'user',
      theme TEXT DEFAULT 'dark',
      email_verified INTEGER DEFAULT 0,
      verification_token TEXT,
      reset_token TEXT,
      reset_expires_at INTEGER,
      trial_started_at TEXT,
      trial_expires_at TEXT,
      is_suspended INTEGER DEFAULT 0,
      lifetime_access INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      last_login_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_agent TEXT,
      expires_at INTEGER NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      plan_name TEXT NOT NULL,
      amount_inr INTEGER NOT NULL,
      currency TEXT DEFAULT 'INR',
      status TEXT DEFAULT 'created',
      razorpay_order_id TEXT,
      razorpay_payment_id TEXT,
      razorpay_signature TEXT,
      invoice_no TEXT,
      starts_at TEXT,
      expires_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS app_versions (
      id TEXT PRIMARY KEY,
      version TEXT NOT NULL,
      min_supported_version TEXT DEFAULT '1.0.0',
      release_notes TEXT,
      windows_url TEXT,
      android_url TEXT,
      ios_notes TEXT,
      is_active INTEGER DEFAULT 1,
      is_rolled_back INTEGER DEFAULT 0,
      published_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT,
      category TEXT DEFAULT 'General',
      message TEXT NOT NULL,
      status TEXT DEFAULT 'open',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT,
      level TEXT DEFAULT 'info',
      action TEXT NOT NULL,
      details TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      niche TEXT NOT NULL,
      presenter TEXT NOT NULL,
      logo_path TEXT,
      voice_id TEXT DEFAULT 'hi-IN-MadhurNeural',
      voice_rate TEXT DEFAULT '+6%',
      voice_pitch TEXT DEFAULT '+0Hz',
      intro_text TEXT DEFAULT '',
      outro_text TEXT DEFAULT '',
      default_visibility TEXT DEFAULT 'private',
      default_logo_pos TEXT DEFAULT 'top-right',
      default_visual_style TEXT DEFAULT 'papercraft',
      default_music_style TEXT DEFAULT 'devotional',
      accent_color TEXT DEFAULT '#FFD04A',
      youtube_channel_id TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      topic TEXT NOT NULL,
      visual_style TEXT DEFAULT 'papercraft',
      visual_platform TEXT DEFAULT 'antigravity-3d',
      music_style TEXT DEFAULT 'devotional',
      global_settings_json TEXT,
      undo_stack_json TEXT DEFAULT '[]',
      redo_stack_json TEXT DEFAULT '[]',
      status TEXT DEFAULT 'draft',
      research_json TEXT,
      script_text TEXT,
      validation_json TEXT,
      seo_json TEXT,
      audio_path TEXT,
      custom_vo_path TEXT,
      char_sheet_path TEXT,
      vo_volume REAL DEFAULT 1.0,
      bgm_volume REAL DEFAULT 0.24,
      sfx_volume REAL DEFAULT 0.45,
      voice_id TEXT,
      voice_rate TEXT,
      voice_pitch TEXT,
      voice_emotion TEXT DEFAULT 'devotional',
      pronunciation_json TEXT,
      logo_position TEXT DEFAULT 'top-right',
      aspect_ratio TEXT DEFAULT '16:9',
      long_video_path TEXT,
      srt_path TEXT,
      duration_sec REAL DEFAULT 0,
      approved_for_publish INTEGER DEFAULT 0,
      error_message TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (channel_id) REFERENCES channels(id)
    );

    CREATE TABLE IF NOT EXISTS project_versions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      label TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS scenes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      scene_number INTEGER NOT NULL,
      narration_text TEXT NOT NULL,
      start_time REAL NOT NULL,
      end_time REAL NOT NULL,
      visual_prompt TEXT,
      character_desc TEXT,
      background_desc TEXT,
      animation_notes TEXT,
      camera_move TEXT,
      sfx_cue TEXT,
      transition_type TEXT,
      custom_asset_path TEXT,
      custom_video_path TEXT,
      overlay_text TEXT DEFAULT '',
      trim_start REAL DEFAULT 0,
      trim_end REAL DEFAULT 0,
      speed REAL DEFAULT 1.0,
      zoom REAL DEFAULT 1.0,
      visual_style_override TEXT,
      manually_customized INTEGER DEFAULT 0,
      variant_seed INTEGER DEFAULT 0,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS clip_edits (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      original_name TEXT NOT NULL,
      source_path TEXT NOT NULL,
      output_path TEXT,
      operations_json TEXT,
      duration_sec REAL DEFAULT 0,
      status TEXT DEFAULT 'uploaded',
      error_message TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS media_library (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      original_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      size_bytes INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS shorts (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      short_number INTEGER NOT NULL,
      hook_text TEXT NOT NULL,
      narration_text TEXT NOT NULL,
      cta_text TEXT NOT NULL,
      video_path TEXT,
      cover_path TEXT,
      srt_path TEXT,
      audio_path TEXT,
      seo_json TEXT,
      status TEXT DEFAULT 'pending',
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS thumbnails (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      variant_number INTEGER NOT NULL,
      headline_text TEXT NOT NULL,
      sub_text TEXT DEFAULT '',
      logo_position TEXT DEFAULT 'top-right',
      aspect TEXT DEFAULT '16:9',
      font_family TEXT DEFAULT 'Nirmala UI',
      image_path_jpg TEXT,
      image_path_png TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_id TEXT,
      job_type TEXT NOT NULL,
      status TEXT DEFAULT 'queued',
      progress INTEGER DEFAULT 0,
      current_step TEXT DEFAULT 'Queued',
      steps_json TEXT DEFAULT '[]',
      message TEXT DEFAULT 'Queued',
      payload_json TEXT,
      result_json TEXT,
      error_message TEXT,
      attempts INTEGER DEFAULT 0,
      max_attempts INTEGER DEFAULT 3,
      cancelled INTEGER DEFAULT 0,
      run_after TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS youtube_accounts (
      channel_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      yt_channel_title TEXT,
      yt_channel_id TEXT,
      access_token TEXT,
      refresh_token TEXT,
      expires_at INTEGER,
      scope TEXT,
      connected_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS youtube_uploads (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_id TEXT,
      short_id TEXT,
      channel_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT,
      tags_json TEXT,
      category_id TEXT DEFAULT '22',
      playlist_id TEXT,
      made_for_kids INTEGER DEFAULT 0,
      visibility TEXT DEFAULT 'private',
      publish_at_ist TEXT,
      publish_at_utc TEXT,
      timezone TEXT DEFAULT 'Asia/Kolkata',
      repeat_rule TEXT DEFAULT 'none',
      yt_video_id TEXT,
      yt_url TEXT,
      status TEXT DEFAULT 'draft',
      error_message TEXT,
      approved_by_user INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS api_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT,
      provider TEXT NOT NULL,
      model TEXT,
      action TEXT NOT NULL,
      input_tokens INTEGER DEFAULT 0,
      output_tokens INTEGER DEFAULT 0,
      estimated_cost_usd REAL DEFAULT 0.0,
      is_free INTEGER DEFAULT 1,
      project_id TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS free_access_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      email TEXT NOT NULL,
      name TEXT NOT NULL,
      reason TEXT DEFAULT '',
      status TEXT DEFAULT 'pending',
      admin_note TEXT,
      reviewed_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);

  // Safe migrations on existing DB
  addColumnIfMissing('users', 'password_hash TEXT');
  addColumnIfMissing('users', "role TEXT DEFAULT 'user'");
  addColumnIfMissing('users', 'email_verified INTEGER DEFAULT 0');
  addColumnIfMissing('users', 'verification_token TEXT');
  addColumnIfMissing('users', 'reset_token TEXT');
  addColumnIfMissing('users', 'reset_expires_at INTEGER');
  addColumnIfMissing('users', 'trial_started_at TEXT');
  addColumnIfMissing('users', 'trial_expires_at TEXT');
  addColumnIfMissing('users', 'is_suspended INTEGER DEFAULT 0');
  addColumnIfMissing('users', 'lifetime_access INTEGER DEFAULT 0');
  addColumnIfMissing('users', 'free_unlocked INTEGER DEFAULT 0');

  addColumnIfMissing('channels', "user_id TEXT DEFAULT 'owner-anurag'");
  addColumnIfMissing('projects', "user_id TEXT DEFAULT 'owner-anurag'");
  addColumnIfMissing('jobs', "user_id TEXT DEFAULT 'owner-anurag'");
  addColumnIfMissing('clip_edits', "user_id TEXT DEFAULT 'owner-anurag'");
  addColumnIfMissing('media_library', "user_id TEXT DEFAULT 'owner-anurag'");
  addColumnIfMissing('youtube_accounts', "user_id TEXT DEFAULT 'owner-anurag'");
  addColumnIfMissing('youtube_uploads', "user_id TEXT DEFAULT 'owner-anurag'");

  addColumnIfMissing('projects', 'char_sheet_path TEXT');
  addColumnIfMissing('projects', "aspect_ratio TEXT DEFAULT '16:9'");
  addColumnIfMissing('projects', 'watermark_enabled INTEGER DEFAULT 0');
  addColumnIfMissing('projects', 'logo_size INTEGER DEFAULT 120');
  addColumnIfMissing('projects', 'logo_opacity REAL DEFAULT 1.0');
  addColumnIfMissing('projects', "logo_animation TEXT DEFAULT 'none'");
  addColumnIfMissing('projects', 'intro_logo INTEGER DEFAULT 0');
  addColumnIfMissing('projects', 'outro_logo INTEGER DEFAULT 0');
  addColumnIfMissing('projects', "quality TEXT DEFAULT '1080p'");
  addColumnIfMissing('projects', 'gemini_master_prompt TEXT');
  addColumnIfMissing('scenes', 'elements_json TEXT');
  addColumnIfMissing('jobs', "current_step TEXT DEFAULT 'Queued'");
  addColumnIfMissing('jobs', "steps_json TEXT DEFAULT '[]'");
  addColumnIfMissing('jobs', 'cancelled INTEGER DEFAULT 0');

  // Seed Owner/Admin account (Owner: Anurag Thakkar — NEVER exposed to normal users)
  const ownerEmail = process.env.OWNER_EMAIL || 'anuragthakkar4@gmail.com';
  db.prepare(`
    INSERT INTO users (id, email, name, picture, role, email_verified, lifetime_access, theme)
    VALUES ('owner-anurag', ?, 'Anurag Thakkar', '/assets/brand_logo.png', 'owner', 1, 1, 'dark')
    ON CONFLICT(id) DO UPDATE SET role='owner', lifetime_access=1, email_verified=1
  `).run(ownerEmail);

  // Move any legacy 'local-owner' channels/projects to 'owner-anurag' so normal users NEVER see owner channels!
  db.prepare("UPDATE channels SET user_id = 'owner-anurag' WHERE user_id = 'local-owner'").run();
  db.prepare("UPDATE projects SET user_id = 'owner-anurag' WHERE user_id = 'local-owner'").run();
  db.prepare("UPDATE jobs SET user_id = 'owner-anurag' WHERE user_id = 'local-owner'").run();
  db.prepare("UPDATE clip_edits SET user_id = 'owner-anurag' WHERE user_id = 'local-owner'").run();
  db.prepare("UPDATE media_library SET user_id = 'owner-anurag' WHERE user_id = 'local-owner'").run();
  db.prepare("UPDATE youtube_accounts SET user_id = 'owner-anurag' WHERE user_id = 'local-owner'").run();
  db.prepare("UPDATE youtube_uploads SET user_id = 'owner-anurag' WHERE user_id = 'local-owner'").run();

  // Seed initial software release v1.0.0
  db.prepare(`
    INSERT INTO app_versions (id, version, min_supported_version, release_notes, windows_url, android_url, ios_notes, is_active)
    VALUES ('ver_1_0_0', '1.0.0', '1.0.0', 'Initial Commercial Release — ANURAG VISUALS AI YT STUDIO', '/downloads-bin/ANURAG_VISUALS_AI_YT_STUDIO.exe', '/downloads-bin/AnuragVisualsAIStudio-release.apk', 'Install via Safari -> Share -> Add to Home Screen (PWA)', 1)
    ON CONFLICT(id) DO NOTHING
  `).run();
  db.prepare(`
    UPDATE app_versions
    SET windows_url = '/downloads-bin/ANURAG_VISUALS_AI_YT_STUDIO.exe',
        android_url = '/downloads-bin/AnuragVisualsAIStudio-release.apk'
    WHERE id = 'ver_1_0_0' AND (windows_url LIKE '%Bhakti%' OR android_url IS NULL)
  `).run();
  db.prepare(`
    INSERT INTO app_versions (id, version, min_supported_version, release_notes, windows_url, android_url, ios_notes, is_active)
    VALUES (
      'ver_1_0_1', '1.0.1', '1.0.0',
      'v1.0.1: Gemini Neon 3D Paper Craft 2K + Master Prompt, Build Tab, Separate /master Portal, Free Access Requests & Android No-Cloudflare Fix',
      'https://github.com/anurag-visuals-ai-yt-studio/Anurag-visuals-AI-Video-Studio/releases/download/v1.0.1/ANURAG-AI-Studio-Windows-Setup.exe',
      'https://github.com/anurag-visuals-ai-yt-studio/Anurag-visuals-AI-Video-Studio/releases/download/v1.0.1/ANURAG-AI-Studio-Android.apk',
      'Reload Safari PWA for v1.0.1',
      1
    )
    ON CONFLICT(id) DO UPDATE SET
      windows_url = excluded.windows_url,
      android_url = excluded.android_url,
      release_notes = excluded.release_notes,
      is_active = 1
  `).run();
}

function logAudit(userId, action, details = '', level = 'info') {
  try {
    db.prepare('INSERT INTO audit_logs (user_id, level, action, details) VALUES (?, ?, ?, ?)')
      .run(userId || null, level, action, String(details || '').slice(0, 1000));
  } catch { /* ignore */ }
}

function backupDatabase() {
  const backupDir = path.join(DB_DIR, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dst = path.join(backupDir, `studio_${stamp}.db`);
  fs.copyFileSync(DB_PATH, dst);
  return dst;
}

initDb();

module.exports = { db, DB_PATH, ROOT, backupDatabase, logAudit };
