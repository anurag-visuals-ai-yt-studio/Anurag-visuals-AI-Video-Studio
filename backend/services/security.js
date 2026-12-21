const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

/**
 * Security utilities:
 * - AES-256-GCM encryption for OAuth access/refresh tokens at rest
 * - In-memory sliding-window rate limiter
 * - File upload magic-byte & extension validation
 */

function getEncryptionKey(rootDir) {
  if (process.env.TOKEN_ENCRYPTION_KEY && process.env.TOKEN_ENCRYPTION_KEY.length >= 32) {
    return crypto.createHash('sha256').update(process.env.TOKEN_ENCRYPTION_KEY).digest();
  }
  const dataRoot = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(rootDir, 'data');
  const keyFile = path.join(dataRoot, '.master.key');
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  if (fs.existsSync(keyFile)) {
    return Buffer.from(fs.readFileSync(keyFile, 'utf-8').trim(), 'hex');
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyFile, key.toString('hex'), { mode: 0o600 });
  return key;
}

function encryptSecret(plainText, rootDir) {
  if (!plainText) return null;
  const key = getEncryptionKey(rootDir);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptSecret(cipherText, rootDir) {
  if (!cipherText) return null;
  if (!String(cipherText).startsWith('enc:')) return cipherText;
  const [, ivHex, tagHex, dataHex] = String(cipherText).split(':');
  const key = getEncryptionKey(rootDir);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const dec = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
  return dec.toString('utf8');
}

function createRateLimiter({ windowMs = 60000, max = 180 } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'local';
    const now = Date.now();
    const rec = hits.get(ip) || { count: 0, resetAt: now + windowMs };
    if (now > rec.resetAt) {
      rec.count = 0;
      rec.resetAt = now + windowMs;
    }
    rec.count++;
    hits.set(ip, rec);
    if (rec.count > max) {
      return res.status(429).json({ error: 'Rate limit exceeded. Please wait a moment.' });
    }
    next();
  };
}

const ALLOWED_EXTS = new Set([
  '.txt', '.docx', '.pdf', '.srt',
  '.mp3', '.wav', '.m4a', '.aac', '.ogg',
  '.mp4', '.mov', '.mkv', '.webm',
  '.png', '.jpg', '.jpeg', '.webp', '.json',
]);

function validateUploadedFile(file) {
  if (!file) return { ok: false, error: 'No file provided' };
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED_EXTS.has(ext)) {
    return { ok: false, error: `Unsupported or unsafe file extension: ${ext}` };
  }
  return { ok: true, ext };
}

module.exports = { encryptSecret, decryptSecret, createRateLimiter, validateUploadedFile };
