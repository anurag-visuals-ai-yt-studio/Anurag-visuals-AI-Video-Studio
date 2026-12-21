const { db } = require('../db/database');
const { v4Fallback, safeJsonParse } = require('./util');

/**
 * Persistent SQLite-backed Background Job Queue + Real-Time SSE Stream
 * - Tracks exact multi-stage pipeline steps (Script Analysis -> Final Export)
 * - Supports Cancel & Retry
 * - Broadcasts live updates over Server-Sent Events (SSE)
 */

const handlers = new Map();
const sseClients = new Set(); // { res, userId }
let isRunning = false;
let timer = null;

function computeEtaSeconds(job) {
  if (!job) return null;
  if (job.status === 'completed' || job.status === 'cancelled' || job.status === 'failed') return 0;
  const pct = Number(job.progress || 0);
  if (pct <= 2) return job.job_type === 'render_long_video' ? 45 : 22;
  const createdMs = Date.parse((job.created_at || '').replace(' ', 'T') + 'Z');
  const elapsedSec = Number.isFinite(createdMs) ? Math.max(1, (Date.now() - createdMs) / 1000) : 10;
  return Math.max(1, Math.round(elapsedSec * ((100 - pct) / pct)));
}

function broadcastJob(job) {
  if (!job) return;
  const enriched = { ...job, eta_seconds: computeEtaSeconds(job) };
  const payload = `data: ${JSON.stringify(enriched)}\n\n`;
  for (const client of sseClients) {
    if (!client.userId || client.userId === job.user_id || client.role === 'owner') {
      try { client.res.write(payload); } catch { sseClients.delete(client); }
    }
  }
}

function addSseClient(res, user) {
  const client = { res, userId: user?.id, role: user?.role };
  sseClients.add(client);
  res.on('close', () => sseClients.delete(client));
}

function registerHandler(jobType, fn) {
  handlers.set(jobType, fn);
}

function defaultPipelineSteps(jobType) {
  if (jobType === 'render_long_video' || jobType === 'render_short') {
    return [
      { name: 'Script Analysis', status: 'waiting' },
      { name: 'Character Detection', status: 'waiting' },
      { name: 'Scene Planning', status: 'waiting' },
      { name: 'Visual Generation', status: 'waiting' },
      { name: 'Voiceover Synchronization', status: 'waiting' },
      { name: 'Sound Effects', status: 'waiting' },
      { name: 'Video Rendering', status: 'waiting' },
      { name: 'Final Export', status: 'waiting' },
    ];
  }
  return [{ name: jobType, status: 'waiting' }];
}

function enqueueJob(jobType, { userId = 'owner-anurag', projectId = null, payload = {}, runAfter = null } = {}) {
  const id = v4Fallback('job');
  const steps = defaultPipelineSteps(jobType);
  db.prepare(`
    INSERT INTO jobs (id, user_id, project_id, job_type, status, progress, current_step, steps_json, message, payload_json, run_after)
    VALUES (?, ?, ?, ?, 'queued', 0, 'Queued', ?, 'Queued', ?, ?)
  `).run(id, userId, projectId, jobType, JSON.stringify(steps), JSON.stringify(payload), runAfter);
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  broadcastJob(job);
  setImmediate(processNext);
  return job;
}

function updateJob(id, fields = {}) {
  const sets = [];
  const vals = [];
  for (const [k, v] of Object.entries(fields)) {
    sets.push(`${k} = ?`);
    vals.push(v);
  }
  sets.push(`updated_at = datetime('now')`);
  vals.push(id);
  db.prepare(`UPDATE jobs SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  broadcastJob(job);
  return job;
}

function cancelJob(id) {
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  if (!job) return null;
  if (job.status === 'queued') {
    return updateJob(id, { status: 'cancelled', cancelled: 1, message: 'Cancelled by user' });
  }
  if (job.status === 'running') {
    return updateJob(id, { cancelled: 1, message: 'Cancelling...' });
  }
  return job;
}

function retryJob(id) {
  const job = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  if (!job) return null;
  const steps = defaultPipelineSteps(job.job_type);
  updateJob(id, { status: 'queued', progress: 0, cancelled: 0, current_step: 'Queued', steps_json: JSON.stringify(steps), message: 'Retrying...', error_message: null });
  setImmediate(processNext);
  return db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
}

async function processNext() {
  if (isRunning) return;
  const nowIso = new Date().toISOString();
  const job = db.prepare(`
    SELECT * FROM jobs
    WHERE status = 'queued' AND cancelled = 0 AND (run_after IS NULL OR run_after <= ?)
    ORDER BY created_at ASC LIMIT 1
  `).get(nowIso);
  if (!job) return;

  const handler = handlers.get(job.job_type);
  if (!handler) {
    updateJob(job.id, { status: 'failed', error_message: `No handler registered for ${job.job_type}` });
    return;
  }

  isRunning = true;
  const attempts = (job.attempts || 0) + 1;
  const startedAt = Date.now();
  updateJob(job.id, { status: 'running', attempts, progress: 5, current_step: 'Starting', message: 'Starting...' });

  const setStepProgress = (pct, message, activeStepName = null) => {
    const fresh = db.prepare('SELECT cancelled, steps_json FROM jobs WHERE id = ?').get(job.id);
    if (fresh?.cancelled) throw new Error('JOB_CANCELLED');
    const steps = safeJsonParse(fresh?.steps_json, []);
    if (activeStepName && steps.length) {
      let seenActive = false;
      for (const s of steps) {
        if (s.name === activeStepName) {
          s.status = 'running';
          seenActive = true;
        } else if (!seenActive) {
          s.status = 'completed';
        } else {
          s.status = 'waiting';
        }
      }
    }
    let etaMsg = message;
    if (pct >= 18 && pct < 98) {
      const elapsedSec = (Date.now() - startedAt) / 1000;
      const remSec = Math.round((elapsedSec / pct) * (100 - pct));
      if (remSec > 2) etaMsg = `${message} (~${remSec}s remaining)`;
    }
    updateJob(job.id, {
      progress: pct,
      current_step: activeStepName || message,
      steps_json: JSON.stringify(steps),
      message: etaMsg,
    });
  };

  try {
    const result = await handler(safeJsonParse(job.payload_json, {}), {
      job,
      progress: setStepProgress,
    });
    const finalSteps = safeJsonParse(db.prepare('SELECT steps_json FROM jobs WHERE id = ?').get(job.id)?.steps_json, []);
    for (const s of finalSteps) s.status = 'completed';
    updateJob(job.id, {
      status: 'completed',
      progress: 100,
      current_step: 'Final Export',
      steps_json: JSON.stringify(finalSteps),
      message: 'Completed',
      result_json: JSON.stringify(result || {}),
      error_message: null,
    });
  } catch (err) {
    if (err.message === 'JOB_CANCELLED') {
      updateJob(job.id, { status: 'cancelled', message: 'Cancelled by user', error_message: null });
    } else {
      updateJob(job.id, { status: 'failed', message: 'Failed', error_message: err.message || String(err) });
    }
  } finally {
    isRunning = false;
    setImmediate(processNext);
  }
}

function startQueueWorker() {
  db.prepare(`UPDATE jobs SET status = 'queued', message = 'Resumed after restart' WHERE status = 'running'`).run();
  if (!timer) timer = setInterval(processNext, 3000);
  setImmediate(processNext);
}

module.exports = { registerHandler, enqueueJob, cancelJob, retryJob, updateJob, startQueueWorker, addSseClient, computeEtaSeconds };
