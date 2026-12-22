// ANURAG VISUALS AI YT STUDIO — Production Client
let authState = { isAuthenticated: false, user: null, access: null };
let channels = [];
let activeChannel = null;
let currentProject = null;
let voicePresets = [];
let authMode = 'login';
let activeJobId = null;
let sseSource = null;
let deferredPwaPrompt = null;

const $ = (id) => document.getElementById(id);
function toast(msg, isErr = false) {
  const el = $('toast');
  el.textContent = msg;
  el.style.background = isErr ? '#FF5D5D' : '#FFD04A';
  el.style.color = isErr ? '#FFF' : '#1A0902';
  el.style.display = 'block';
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.style.display = 'none'; }, 3500);
}
window.closeModal = (id) => $(id).classList.remove('open');

const DEFAULT_CLOUD_API = '';
function isNativeAndroid() {
  return Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
}
function getApiBase() {
  const saved = (localStorage.getItem('studio_api_base') || '').trim().replace(/\/+$/, '');
  return saved || DEFAULT_CLOUD_API;
}
function resolveMediaUrl(u) {
  if (!u) return u;
  if (/^https?:\/\//i.test(u) || u.startsWith('data:')) return u;
  const base = getApiBase();
  return base && u.startsWith('/') ? `${base}${u}` : u;
}

function localAndroidFallback(url, opts = {}) {
  const storeKey = 'anurag_android_local_db';
  const db = JSON.parse(localStorage.getItem(storeKey) || '{"users":[],"projects":[]}');
  const body = opts.body && typeof opts.body === 'string' ? JSON.parse(opts.body) : {};
  const tok = localStorage.getItem('studio_token');
  const curUser = db.users.find((u) => u.token === tok) || null;

  if (url === '/api/auth/me') {
    return {
      isAuthenticated: Boolean(curUser),
      user: curUser,
      access: curUser ? { hasAccess: true, status: 'trial_active', planName: '3-Day Free Trial (Android Offline)' } : { hasAccess: false },
    };
  }
  if (url === '/api/public/info') {
    return { plans: [{ id: 'monthly', name: 'Monthly Pro Plan', priceInr: 5999, durationLabel: '1 Month', features: ['Script Analysis', '3D Paper Craft Cutouts', 'Thumbnails & SEO'] }] };
  }
  if (url === '/api/downloads') {
    return {
      pwa: { available: true, note: 'Android App Installed' },
      windows: { available: true, url: 'https://github.com/anurag-visuals-ai-yt-studio/Anurag-visuals-AI-Video-Studio/releases/download/v1.0.1/ANURAG-AI-Studio-Windows-Setup.exe', note: 'Windows 10/11 Setup EXE' },
      android: { available: false, note: 'Installed' },
      ios: { available: false, note: 'Safari PWA' },
      macos: { available: false, note: 'GitHub Actions' },
      linux: { available: false, note: 'GitHub Actions' },
    };
  }
  if (url === '/api/auth/register' || url === '/api/auth/login') {
    const email = String(body.email || '').trim().toLowerCase();
    if (!email || !body.password) throw new Error('Email and password required.');
    let u = db.users.find((x) => x.email === email);
    if (url === '/api/auth/register') {
      if (u) throw new Error('Account already exists. Please log in.');
      u = { id: 'usr_' + Date.now(), name: body.name || email.split('@')[0], email, password: body.password, role: 'user', picture: '/assets/brand_logo.png', token: 'lok_' + Date.now() };
      db.users.push(u);
    } else {
      if (!u || u.password !== body.password) throw new Error('Invalid email or password.');
      u.token = 'lok_' + Date.now();
    }
    localStorage.setItem(storeKey, JSON.stringify(db));
    return { ok: true, sessionToken: u.token, user: u, access: { hasAccess: true, status: 'trial_active', planName: '3-Day Free Trial' } };
  }
  if (url === '/api/auth/logout' || url === '/api/auth/logout-all') { return { ok: true }; }
  if (url === '/api/updates/check?current=1.0.0') { return { updateAvailable: false, latestVersion: '1.0.1' }; }
  if (url === '/api/styles') {
    return {
      styles: [{ id: 'papercraft', name: '3D Multilayer Paper Craft' }, { id: 'infotainment', name: 'Neon Infotainment HUD' }],
      platforms: [
        { id: 'gemini-neon', name: 'Gemini Neon Task Agent (3D Paper Craft + RJ + Sci-Fi + 2K)' },
        { id: 'antigravity-3d', name: 'Antigravity 3D Engine' },
      ],
      voices: [{ id: 'hi-IN-MadhurNeural', rate: '+12%', pitch: '+0Hz', label: 'हिंदी पुरुष — RJ Energetic (Madhur)' }],
    };
  }
  if (url === '/api/channels') {
    return [{ id: 'ch_local', name: `${curUser?.name || 'Creator'}'s Channel`, voice_id: 'hi-IN-MadhurNeural', voice_rate: '+12%', voice_pitch: '+0Hz' }];
  }
  if (url === '/api/dashboard') {
    return { metrics: { totalVideos: db.projects.length, processing: 0, completed: 0, scheduled: 0, published: 0, failed: 0, totalDurationSec: 0, connectedChannels: 1 }, recentProjects: db.projects };
  }
  if (url === '/api/health') {
    return { checks: { database: 'android-local', videoEngineFfmpeg: 'remote-server-optional', ttsAndAudioNode: 'web-speech' } };
  }
  if (url === '/api/features/status') {
    return { features: [{ name: 'Android Offline Studio', status: 'WORKING' }, { name: 'Server 2K/1080p MP4 Export', status: 'CONNECT PC URL IN SETTINGS' }] };
  }
  if (url === '/api/projects' && opts.method === 'POST') {
    const p = { id: 'proj_' + Date.now(), topic: body.topic, visual_platform: body.visual_platform || 'gemini-neon', visual_style: body.visual_style || 'papercraft', quality: body.quality || '2k', status: 'draft', scenes: [], assets3d: [], thumbnails: [], shorts: [] };
    db.projects.unshift(p);
    localStorage.setItem(storeKey, JSON.stringify(db));
    return p;
  }
  if (url === '/api/projects') return db.projects;
  if (url === '/api/jobs') return [];
  if (url === '/api/billing/status') return { access: { planName: '3-Day Free Trial', status: 'trial_active' }, history: [] };
  if (url === '/api/access-requests' && opts.method === 'POST') return { ok: true, message: 'Saved! Connect to studio server to sync with Master Notifications.' };
  if (url === '/api/auth/google/url') {
    throw new Error('Google OAuth Client ID is not configured yet.');
  }
  if (url === '/api/recommendations' || url.startsWith('/api/recommendations?')) {
    return { recommendations: [{ rank: 1, title: 'मंदिर की परिक्रमा दाईं ओर ही क्यों की जाती है?', whyThisTopic: 'High spiritual curiosity topic for Sanatan Shivoham & Treenetra Facts' }] };
  }
  if (url === '/api/clips' || url === '/api/youtube/uploads') return [];
  const projMatch = url.match(/^\/api\/projects\/([^/]+)(\/.*)?$/);
  if (projMatch) {
    const pid = projMatch[1];
    const sub = projMatch[2] || '';
    const p = db.projects.find((x) => x.id === pid) || db.projects[0];
    if (!p) return { ok: true };
    if (sub === '/script') {
      p.script_text = `${p.topic}\n\nसनातन धर्म में हर परंपरा के पीछे गहरा आध्यात्मिक भाव छिपा है।\nजब हम मंदिर की परिक्रमा दाईं ओर रखते हुए करते हैं, तो भगवान हमारे जीवन के केंद्र में रहते हैं।\nऐसे ही सनातन तथ्यों के लिए चैनल को सब्सक्राइब करें!`;
      p.status = 'scripted';
      localStorage.setItem(storeKey, JSON.stringify(db));
      return { project: p, usedProvider: 'android-local' };
    }
    if (sub === '/scenes') {
      p.scenes = [{ scene_number: 1, start_time: 0, end_time: 5, narration_text: p.script_text || p.topic, character_desc: '3D Devotee / RJ Presenter', background_desc: '3D Paper Craft Temple Layer', animation_notes: 'Parallax + Floating Particles', camera_move: 'Slow push-in', elements_json: JSON.stringify({ platform: p.visual_platform, characters: ['3D Presenter'], objects: ['3D Temple', 'Golden Arrow'] }) }];
      p.gemini_master_prompt = `Create 3D Multilayer Paper Craft video for "${p.topic}" with embedded script:\n${p.script_text || p.topic}`;
      p.status = 'planned';
      localStorage.setItem(storeKey, JSON.stringify(db));
      return p;
    }
    if (sub === '/assets3d') {
      p.assets3d = [{ filename: 'brand_logo.png', name: '3D STUDIO CUTOUT PREVIEW', url: '/assets/brand_logo.png' }];
      localStorage.setItem(storeKey, JSON.stringify(db));
      return p;
    }
    return p;
  }
  return { ok: true };
}

async function api(url, opts = {}) {
  const base = getApiBase();
  if (isNativeAndroid() && !base) {
    return localAndroidFallback(url, opts);
  }
  const fullUrl = resolveMediaUrl(url);
  const tok = localStorage.getItem('studio_token');
  const headers = { ...(opts.headers || {}) };
  if (tok && !headers.Authorization) headers.Authorization = `Bearer ${tok}`;
  try {
    const resp = await fetch(fullUrl, { credentials: 'include', ...opts, headers });
    const ct = resp.headers.get('content-type') || '';
    if (!ct.includes('application/json') && (isNativeAndroid() || !base)) {
      return localAndroidFallback(url, opts);
    }
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      if (data.requiresUpgrade) openUpgradeModal();
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    return data;
  } catch (err) {
    if (isNativeAndroid() || (!base && String(err.message).includes('fetch'))) {
      return localAndroidFallback(url, opts);
    }
    throw err;
  }
}
function copyText(txt, label) { navigator.clipboard.writeText(txt || '').then(() => toast(`${label} copied!`)); }

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredPwaPrompt = e; });
document.addEventListener('keydown', (e) => {
  if (!authState.isAuthenticated) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); $('btnUndo').click(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); $('btnRedo').click(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); $('btnSaveScript').click(); }
});

// Theme toggle
function toggleTheme() {
  const isLight = document.body.classList.toggle('light-theme');
  if (authState.isAuthenticated) api('/api/auth/theme', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme: isLight ? 'light' : 'dark' }) }).catch(() => {});
}
$('btnThemeToggle').onclick = toggleTheme;
$('btnThemeToggleApp').onclick = toggleTheme;

// Navigation
window.switchTab = function switchTab(tabId) {
  document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabId}`));
  document.querySelectorAll('.nav-btn, .mobile-nav button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
  document.querySelector('.sidebar')?.classList.remove('open');
  $('drawerBackdrop')?.classList.remove('open');
  window.scrollTo(0, 0);
  if (tabId === 'overview') loadDashboard();
  if (tabId === 'history') { loadProjectsTable(); loadJobsTable(); }
  if (tabId === 'youtube') loadYtHistory();
  if (tabId === 'topics') loadRecommendations();
  if (tabId === 'account') { loadBillingPanel(); loadDownloads('downloadsGrid'); }
  if (tabId === 'scenes') loadClipsList();
  if (tabId === 'admin') loadAdminOverview();
};
document.querySelectorAll('.nav-btn, .mobile-nav button').forEach((b) => { b.onclick = () => switchTab(b.dataset.tab); });
if ($('btnHamburger')) {
  $('btnHamburger').onclick = () => {
    document.querySelector('.sidebar')?.classList.toggle('open');
    $('drawerBackdrop')?.classList.toggle('open');
  };
}
if ($('drawerBackdrop')) {
  $('drawerBackdrop').onclick = () => {
    document.querySelector('.sidebar')?.classList.remove('open');
    $('drawerBackdrop')?.classList.remove('open');
  };
}

// =====================================================
// PUBLIC LANDING, AUTHENTICATION & TRIAL / RAZORPAY
// =====================================================
window.openAuthModal = (mode) => {
  authMode = mode;
  $('authModalTitle').textContent = mode === 'signup' ? 'Create Account (3-Day Free Trial)' : (mode === 'forgot' ? 'Reset Password' : 'Log In');
  $('authNameWrap').style.display = mode === 'signup' ? 'block' : 'none';
  $('authPassWrap').style.display = mode === 'forgot' ? 'none' : 'block';
  $('authModal').classList.add('open');
};

window.startGoogleLogin = async () => {
  try {
    const r = await api('/api/auth/google/url');
    if (r.url) { window.location.href = r.url; return; }
  } catch (e) {
    toast('Google OAuth requires Client ID in .env — using Quick Gmail Sign-In instead.');
  }
  openAuthModal('signup');
  $('authModalTitle').textContent = 'Continue with Google (Quick Gmail Sign-In)';
};

$('btnAuthSubmit').onclick = async () => {
  try {
    const email = $('authEmail').value.trim();
    const password = $('authPass').value;
    const name = $('authName').value.trim();
    if (authMode === 'signup') {
      const r = await api('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, email, password }) });
      if (r.sessionToken) localStorage.setItem('studio_token', r.sessionToken);
      toast('Account created! Your 3-day free trial has started.');
    } else if (authMode === 'login') {
      const r = await api('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
      if (r.sessionToken) localStorage.setItem('studio_token', r.sessionToken);
      toast('Welcome back!');
    } else {
      const r = await api('/api/auth/forgot-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
      toast(`Reset token issued (valid ${r.expiresInMinutes}m).`);
      return;
    }
    closeModal('authModal');
    await bootstrapSession();
  } catch (e) { toast(e.message, true); }
};

window.openUpgradeModal = async () => {
  try {
    const info = authState.isAuthenticated ? await api('/api/billing/status') : await api('/api/public/info');
    const plans = info.plans || [];
    const acc = info.access || authState.access;
    $('upgradeStatusText').textContent = acc
      ? `Current Status: ${acc.planName} (${acc.status})`
      : 'Start with a 3-day free trial, or choose a plan below:';
    $('upgradeComparisonGrid').innerHTML = plans.map((pl) => `
      <div class="plan-card ${pl.id === 'yearly' ? 'featured' : ''}">
        <h3>${pl.name}</h3>
        <div class="price-tag">₹${pl.priceInr.toLocaleString('en-IN')} <span class="muted">/ ${pl.durationLabel}</span></div>
        <ul style="padding-left:18px;font-size:13px;line-height:1.6;">${pl.features.map((f) => `<li>${f}</li>`).join('')}</ul>
        <button class="primary" onclick="startRazorpayCheckout('${pl.id}')">Pay ₹${pl.priceInr.toLocaleString('en-IN')} (Razorpay)</button>
      </div>
    `).join('');
    $('upgradeModal').classList.add('open');
  } catch (e) { toast(e.message, true); }
};

window.startRazorpayCheckout = async (planId) => {
  if (!authState.isAuthenticated) { closeModal('upgradeModal'); openAuthModal('signup'); return; }
  try {
    const order = await api('/api/billing/razorpay/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ planId }) });
    if (typeof Razorpay === 'undefined') throw new Error('Razorpay checkout script unavailable offline.');
    const rzp = new Razorpay({
      key: order.keyId,
      amount: order.amountPaise,
      currency: 'INR',
      name: 'ANURAG VISUALS AI YT STUDIO',
      description: order.plan.name,
      order_id: order.orderId,
      handler: async (resp) => {
        try {
          await api('/api/billing/razorpay/verify', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId: resp.razorpay_order_id, paymentId: resp.razorpay_payment_id, signature: resp.razorpay_signature }),
          });
          toast('Subscription activated!');
          closeModal('upgradeModal');
          await bootstrapSession();
        } catch (err) { toast(err.message, true); }
      },
    });
    rzp.open();
  } catch (e) { toast(e.message, true); }
};

window.sendSupportTicket = async (prefix) => {
  try {
    const body = prefix === 'pub'
      ? { name: $('pubSupName').value, email: $('pubSupEmail').value, message: $('pubSupMsg').value }
      : { name: authState.user?.name, email: authState.user?.email, category: $('appSupCat').value, message: $('appSupMsg').value };
    const r = await api('/api/support/ticket', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    toast(`Ticket ${r.ticketId} submitted! Support: ${r.supportContact.email}`);
  } catch (e) { toast(e.message, true); }
};

async function loadDownloads(targetId) {
  const dl = await api('/api/downloads');
  const cards = [
    ['Web & Mobile PWA', dl.pwa?.available, null, dl.pwa?.note || 'Install directly in Chrome, Edge, or iOS Safari', true],
    ['Windows Desktop (.exe)', dl.windows?.available, dl.windows?.url, dl.windows?.note || 'Windows 10/11 Setup'],
    ['Android App (.apk / PWA)', dl.android?.available, dl.android?.url, dl.android?.note || 'Android APK'],
    ['iOS (iPhone / iPad PWA)', dl.ios?.available, dl.ios?.url, dl.ios?.note || 'Safari PWA'],
    ['macOS (.dmg)', dl.macos?.available, dl.macos?.url, dl.macos?.note || 'GitHub Actions'],
    ['Linux (.AppImage)', dl.linux?.available, dl.linux?.url, dl.linux?.note || 'GitHub Actions'],
  ];
  const el = $(targetId);
  if (el) el.innerHTML = cards.map(([t, av, url, note, pwa]) => `
    <div class="card"><h3>${t}</h3><p class="muted">${note}</p>
    ${pwa ? `<button class="primary" onclick="installPwa()">📲 Install PWA</button>` : (av ? `<a class="btn primary" href="${url}" download>⬇ Download</a>` : `<span class="badge">Build / Store Setup</span>`)}
    </div>`).join('');
}
window.installPwa = () => { if (deferredPwaPrompt) deferredPwaPrompt.prompt(); else toast('Use browser menu → Add to Home Screen / Install App.'); };

// =====================================================
// REAL-TIME SSE PROGRESS STREAM
// =====================================================
function connectJobStream() {
  if (sseSource) sseSource.close();
  sseSource = new EventSource(resolveMediaUrl('/api/jobs/stream'));
  sseSource.onmessage = (ev) => {
    try {
      const data = JSON.parse(ev.data);
      const job = data.type === 'snapshot' ? (data.jobs || []).find((j) => j.status === 'running' || j.status === 'queued') : data;
      if (!job || !job.id) return;
      renderLiveJobBanner(job);
      if (job.status === 'completed' && currentProject && job.project_id === currentProject.id) {
        api(`/api/projects/${currentProject.id}`).then((p) => { currentProject = p; renderProjectState(); }).catch(() => {});
      }
    } catch {}
  };
}

function formatEta(sec) {
  if (sec === null || sec === undefined) return '--';
  const s = Math.max(0, Number(sec));
  if (s >= 60) return `~${Math.floor(s / 60)}m ${s % 60}s`;
  return `~${s}s`;
}

function renderLiveJobBanner(job) {
  if (job.status === 'completed' || job.status === 'cancelled') {
    $('jobBanner').style.display = 'none';
    if (job.status === 'completed') toast(`${job.job_type} completed!`);
    if (typeof loadJobsTable === 'function') loadJobsTable().catch(() => {});
    return;
  }
  activeJobId = job.id;
  $('jobBanner').style.display = 'flex';
  $('jobBannerTitle').textContent = `${job.job_type} — ${job.current_step || job.status}`;
  if ($('jobBannerEta')) $('jobBannerEta').textContent = `ETA: ${formatEta(job.eta_seconds)}`;
  $('jobBannerPct').textContent = `${job.progress}%`;
  $('jobBannerBar').style.width = `${job.progress}%`;
  $('jobBannerMsg').textContent = job.error_message ? `Error: ${job.error_message}` : job.message;
  try {
    const steps = JSON.parse(job.steps_json || '[]');
    $('jobStageList').innerHTML = steps.map((s) => `<div class="stage-chip ${s.status}">${s.name}: ${s.status}</div>`).join('');
  } catch {}
  if (typeof loadJobsTable === 'function') loadJobsTable().catch(() => {});
}

$('btnCancelActiveJob').onclick = async () => {
  if (!activeJobId) return;
  await api(`/api/jobs/${activeJobId}/cancel`, { method: 'POST' });
  toast('Job cancellation requested');
};

// =====================================================
// WORKSPACE DATA & CONTROLS
// =====================================================
async function loadStyles() {
  const { styles, platforms, voices } = await api('/api/styles');
  const opts = styles.map((s) => `<option value="${s.id}">${s.name}</option>`).join('');
  $('visualStyleSelect').innerHTML = opts;
  $('gsVisualStyle').innerHTML = opts;
  if (platforms) {
    const pOpts = platforms.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
    $('visualPlatformSelect').innerHTML = pOpts;
    $('scriptPlatformSelect').innerHTML = pOpts;
  }
  if (voices) {
    voicePresets = voices;
    $('voVoice').innerHTML = voices.map((v) => `<option value="${v.id}">${v.label}</option>`).join('');
    $('voVoice').onchange = () => {
      const vp = voicePresets.find((x) => x.id === $('voVoice').value);
      if (vp) { $('voRate').value = vp.rate; $('voPitch').value = vp.pitch; }
    };
  }
}

async function loadChannels() {
  channels = await api('/api/channels');
  $('channelSelect').innerHTML = channels.map((c) => `<option value="${c.id}">${c.name}</option>`).join('');
  activeChannel = channels[0] || null;
}

async function loadDashboard() {
  const [d, h, fs] = await Promise.all([api('/api/dashboard'), api('/api/health'), api('/api/features/status')]);
  const m = d.metrics;
  $('dashKpis').innerHTML = [
    ['Total Videos', m.totalVideos], ['Processing', m.processing], ['Completed', m.completed], ['Scheduled', m.scheduled],
    ['Published', m.published], ['Failed Jobs', m.failed], ['Duration', `${Math.round(m.totalDurationSec / 60 * 10) / 10}m`], ['YouTube Channels', m.connectedChannels],
  ].map(([k, v]) => `<div class="kpi-card"><div class="muted">${k}</div><div class="val">${v}</div></div>`).join('');

  $('liveFeatureGrid').innerHTML = (fs.features || []).map((f) => {
    const cls = f.status === 'WORKING' || f.status === 'COMPLETED' ? 'ok' : (f.status === 'FAILED' ? 'err' : '');
    return `<div style="display:flex;justify-content:space-between;gap:8px;"><span>${f.name}</span><span class="badge ${cls}">${f.status}</span></div>`;
  }).join('');

  const bars = [{ l: 'Created', v: m.totalVideos, c: '#FFD04A' }, { l: 'Ready', v: m.completed, c: '#4ADE80' }, { l: 'Sched', v: m.scheduled, c: '#38BDF8' }, { l: 'Pub', v: m.published, c: '#FF6B00' }, { l: 'Failed', v: m.failed, c: '#FF5D5D' }];
  const maxV = Math.max(1, ...bars.map((b) => b.v));
  $('dashChart').innerHTML = bars.map((b, i) => {
    const x = 18 + i * 80, ht = Math.round((b.v / maxV) * 85);
    return `<rect x="${x}" y="${105 - ht}" width="46" height="${ht}" rx="6" fill="${b.c}"/><text x="${x + 23}" y="${98 - ht}" fill="#FFF" font-size="12" text-anchor="middle">${b.v}</text><text x="${x + 23}" y="128" fill="#BFA893" font-size="11" text-anchor="middle">${b.l}</text>`;
  }).join('');

  $('healthSummary').innerHTML = `DB: ${h.checks.database} • Video Engine: ${h.checks.videoEngineFfmpeg} • TTS: ${h.checks.ttsAndAudioNode || h.checks.ttsAndAudioPython || 'operational'}`;
  $('dashActivity').innerHTML = (d.recentProjects || []).slice(0, 4).map((p) => `<div>• ${p.topic.slice(0, 40)} <span class="badge">${p.status}</span></div>`).join('') || 'No projects yet.';
}

async function ensureProject() {
  const topic = $('topicInput').value.trim();
  if (!topic) throw new Error('Enter a topic first.');
  if (!currentProject || currentProject.topic !== topic) {
    currentProject = await api('/api/projects', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel_id: activeChannel?.id, topic, visual_style: $('visualStyleSelect').value, visual_platform: $('visualPlatformSelect').value, music_style: $('musicStyleSelect').value, quality: $('qualitySelect')?.value || '1080p', aspect_ratio: $('aspectRatioSelect').value }),
    });
  }
  renderProjectState();
  return currentProject;
}

function renderProjectState() {
  const p = currentProject;
  if (!p) return;
  $('projectBadge').textContent = `${p.id} • ${p.status} • ${p.scenes?.length || 0} scenes`;
  $('topicInput').value = p.topic || '';
  if (p.script_text) $('scriptEditor').value = p.script_text;
  $('visualStyleSelect').value = p.visual_style || 'papercraft';
  if (p.visual_platform) { $('visualPlatformSelect').value = p.visual_platform; $('scriptPlatformSelect').value = p.visual_platform; $('activePlatformBadge').textContent = p.visual_platform; }
  if (p.audio_path) { const u = resolveMediaUrl(p.audio_path); $('voAudioPlayer').src = `${u}?v=${Date.now()}`; $('voAudioPlayer').style.display = 'block'; $('dlLongAudio').href = u; $('dlLongAudio').style.display = 'inline-flex'; }
  if (p.srt_path) { $('dlLongSrt').href = resolveMediaUrl(p.srt_path); $('dlLongSrt').style.display = 'inline-flex'; }
  if (p.long_video_path) {
    const u = resolveMediaUrl(p.long_video_path);
    $('longVideoPlayer').src = `${u}?v=${Date.now()}`;
    $('dlLongMp4').href = u;
    $('dlLongMp4').style.display = 'inline-flex';
    if ($('videoSavedLocationBox')) {
      $('videoSavedLocationBox').style.display = 'block';
      $('videoSavedPathText').textContent = p.long_video_path_abs || p.output_folder || u;
    }
  }

  // Build Tab (User Automation Only): Deep Elements, Cutouts & Master Gemini HTML Prompt
  if ($('buildElementsList')) {
    $('buildElementsList').innerHTML = (p.scenes || []).map((s) => {
      let elInfo = {};
      try { elInfo = JSON.parse(s.elements_json || '{}'); } catch {}
      const chars = (elInfo.characters || [s.character_desc || '3D Presenter']).join(', ');
      const objs = (elInfo.objects || ['3D Layer Prop']).join(', ');
      return `<div class="card" style="padding:8px 12px;">
        <strong>Scene ${s.scene_number} (${s.start_time}s–${s.end_time}s) • ${elInfo.platform || p.visual_platform}</strong>
        <div class="muted">Characters: ${chars} | Objects/Cutouts: ${objs}</div>
        <div class="muted">Background: ${s.background_desc} | Motion: ${s.animation_notes}</div>
      </div>`;
    }).join('') || '<div class="muted">Plan scenes first to analyze script elements & 3D cutouts.</div>';
  }
  if ($('buildCutoutsGrid')) {
    $('buildCutoutsGrid').innerHTML = (p.assets3d || []).map((a) => `
      <div class="card" style="background:repeating-conic-gradient(#1a1412 0% 25%, #261e1b 0% 50%) 50%/18px 18px;">
        <img src="${resolveMediaUrl(a.url)}?v=${Date.now()}" style="width:100%;height:150px;object-fit:contain;" alt="${a.name}" />
        <strong style="font-size:12px;">${a.name}</strong>
        <a class="btn" href="${resolveMediaUrl(a.url)}" download="${a.filename}">⬇ Transparent PNG</a>
      </div>`).join('') || '<div class="muted">Click "Build 3D Cutouts Now" to render separate 3D transparent PNG cutouts.</div>';
  }
  if ($('geminiMasterPromptBox') && p.gemini_master_prompt) {
    $('geminiMasterPromptBox').value = p.gemini_master_prompt;
  }

  $('scenesContainer').innerHTML = (p.scenes || []).map((s) => `
    <div class="scene-row">
      <div><span class="badge">S${s.scene_number}</span><div class="muted">${s.start_time}s–${s.end_time}s</div></div>
      <div><strong>${s.narration_text}</strong><div class="muted">${s.visual_style_override || p.visual_style} • ${s.camera_move}</div></div>
      <div class="btn-row"><button onclick="regenScene(${s.scene_number})">↻ Regen</button></div>
    </div>`).join('') || '<div class="muted">No scenes planned yet.</div>';

  $('thumbsGrid').innerHTML = (p.thumbnails || []).map((t) => `
    <div class="card"><img class="thumb-preview" src="${resolveMediaUrl(t.image_path_jpg)}?v=${Date.now()}" /><strong>V${t.variant_number}</strong>
    <div class="btn-row"><a class="btn" href="${resolveMediaUrl(t.image_path_jpg)}" download>⬇ JPG</a><a class="btn" href="${resolveMediaUrl(t.image_path_png)}" download>⬇ PNG</a></div></div>`).join('');

  if ($('assets3dGrid')) {
    $('assets3dGrid').innerHTML = (p.assets3d || []).map((a) => `
      <div class="card" style="background:repeating-conic-gradient(#1a1412 0% 25%, #261e1b 0% 50%) 50%/18px 18px;">
        <img src="${resolveMediaUrl(a.url)}?v=${Date.now()}" style="width:100%;height:160px;object-fit:contain;" alt="${a.name}" />
        <strong style="font-size:12px;">${a.name}</strong>
        <a class="btn" href="${resolveMediaUrl(a.url)}" download="${a.filename}">⬇ Transparent PNG</a>
      </div>`).join('') || '<div class="muted">Click "Generate 3D Transparent PNGs" or render video to view 3D character & prop assets.</div>';
  }

  $('shortsGrid').innerHTML = (p.shorts || []).map((sh) => `
    <div class="card"><h3>Short #${sh.short_number}</h3><span class="badge">${sh.status}</span>
    ${sh.video_path ? `<video class="video-preview" src="${resolveMediaUrl(sh.video_path)}?v=${Date.now()}" controls playsinline style="max-height:240px;"></video><a class="btn" href="${resolveMediaUrl(sh.video_path)}" download>⬇ MP4</a>` : ''}</div>`).join('');

  if (p.seo) {
    $('ytTitle').value = p.seo.recommendedTitle || '';
    $('ytDesc').value = p.seo.description || '';
    $('seoContainer').innerHTML = `<div class="card"><strong>${p.seo.recommendedTitle}</strong><p class="muted">${p.seo.description}</p></div>`;
  }
}

window.regenScene = async (num) => { currentProject = await api(`/api/projects/${currentProject.id}/scenes/${num}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ regenerate: true }) }); renderProjectState(); toast(`Scene ${num} updated`); };

// Core Buttons
$('btnCreateAndGenerate').onclick = async () => { try { const p = await ensureProject(); const r = await api(`/api/projects/${p.id}/generate-all`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draft: true }) }); currentProject = r.project; renderProjectState(); switchTab('media'); toast('Video package queued!'); } catch (e) { toast(e.message, true); } };
$('btnGenScriptOnly').onclick = async () => { try { const p = await ensureProject(); const r = await api(`/api/projects/${p.id}/script`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: 'auto' }) }); currentProject = r.project; renderProjectState(); switchTab('scriptstudio'); } catch (e) { toast(e.message, true); } };
$('btnApplyScriptPlatform').onclick = async () => { try { const p = await ensureProject(); currentProject = await api(`/api/projects/${p.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ visual_platform: $('scriptPlatformSelect').value }) }); renderProjectState(); toast('Visual platform updated!'); } catch (e) { toast(e.message, true); } };
$('btnSaveScript').onclick = async () => { try { const p = await ensureProject(); currentProject = await api(`/api/projects/${p.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ script_text: $('scriptEditor').value }) }); renderProjectState(); toast('Script saved!'); } catch (e) { toast(e.message, true); } };
$('btnValidateScript').onclick = async () => { try { const p = await ensureProject(); const r = await api(`/api/projects/${p.id}/validate`, { method: 'POST' }); currentProject.validation = r.validation; renderProjectState(); toast(r.validation.ok ? 'Valid!' : 'Issues found'); } catch (e) { toast(e.message, true); } };
$('btnPlanScenes').onclick = $('btnReplanScenes').onclick = async () => { try { const p = await ensureProject(); currentProject = await api(`/api/projects/${p.id}/scenes`, { method: 'POST' }); renderProjectState(); switchTab('scenes'); } catch (e) { toast(e.message, true); } };
$('btnQuickDraftRender').onclick = async () => { try { const p = await ensureProject(); await api(`/api/projects/${p.id}/render-long`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draft: true }) }); toast('Draft queued!'); } catch (e) { toast(e.message, true); } };
$('btnFullRender').onclick = $('btnRenderLongHere').onclick = async () => { try { const p = await ensureProject(); await api(`/api/projects/${p.id}/render-long`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draft: false }) }); toast('1080p render queued!'); } catch (e) { toast(e.message, true); } };
$('btnRegenThumbs').onclick = async () => { try { const p = await ensureProject(); currentProject = await api(`/api/projects/${p.id}/thumbnails`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) }); renderProjectState(); toast('Thumbnails ready!'); } catch (e) { toast(e.message, true); } };
if ($('btnGen3dAssets')) $('btnGen3dAssets').onclick = async () => { try { const p = await ensureProject(); currentProject = await api(`/api/projects/${p.id}/assets3d`, { method: 'POST' }); renderProjectState(); toast('3D Transparent PNG assets generated!'); } catch (e) { toast(e.message, true); } };
if ($('btnBuildRegenAssets')) $('btnBuildRegenAssets').onclick = async () => { try { const p = await ensureProject(); currentProject = await api(`/api/projects/${p.id}/assets3d`, { method: 'POST' }); renderProjectState(); toast('Build 3D transparent PNG cutouts ready!'); } catch (e) { toast(e.message, true); } };
if ($('btnOpenVideoFolder')) $('btnOpenVideoFolder').onclick = async () => { try { if (currentProject) await api(`/api/projects/${currentProject.id}/open-folder`, { method: 'POST' }); } catch (e) { toast(e.message, true); } };
if ($('btnSendFreeReq')) $('btnSendFreeReq').onclick = async () => {
  try {
    const r = await api('/api/access-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: $('freeReqEmail').value.trim(), reason: $('freeReqReason').value.trim() }),
    });
    if ($('freeReqStatus')) $('freeReqStatus').textContent = r.message || 'Sent to Master Portal!';
    toast('Free access request sent to Owner!');
  } catch (e) { toast(e.message, true); }
};
if ($('btnGlobalRefresh')) $('btnGlobalRefresh').onclick = () => location.reload();
$('btnRenderAllShorts').onclick = async () => { try { const p = await ensureProject(); const r = await api(`/api/projects/${p.id}/shorts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ render: true, draft: true }) }); currentProject = r.project; renderProjectState(); toast('3 Shorts queued!'); } catch (e) { toast(e.message, true); } };
$('btnGenSeoBtn').onclick = async () => { try { const p = await ensureProject(); currentProject = await api(`/api/projects/${p.id}/seo`, { method: 'POST' }); renderProjectState(); } catch (e) { toast(e.message, true); } };
$('btnGenVoicePreview').onclick = async () => { try { const p = await ensureProject(); const vp = voicePresets.find((x) => x.id === $('voVoice').value); await api(`/api/projects/${p.id}/voiceover`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ voice_id: vp?.voiceId || $('voVoice').value, voice_rate: $('voRate').value, voice_pitch: $('voPitch').value }) }); currentProject = await api(`/api/projects/${p.id}`); renderProjectState(); toast('Audio ready!'); } catch (e) { toast(e.message, true); } };
$('uploadVoInput').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; const p = await ensureProject(); const fd = new FormData(); fd.append('audio', f); await fetch(`/api/projects/${p.id}/upload-voiceover`, { method: 'POST', body: fd, credentials: 'include' }); toast('Voiceover synced!'); };
$('uploadScriptFile').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; const p = await ensureProject(); const fd = new FormData(); fd.append('script', f); currentProject = await fetch(`/api/projects/${p.id}/upload-script`, { method: 'POST', body: fd, credentials: 'include' }).then((r) => r.json()); renderProjectState(); toast('Script loaded!'); };
$('charSheetInput').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; const p = await ensureProject(); const fd = new FormData(); fd.append('sheet', f); await fetch(`/api/projects/${p.id}/character-sheet`, { method: 'POST', body: fd, credentials: 'include' }); toast('Character reference sheet uploaded!'); };
$('voVolSlider').oninput = (e) => { $('voVolLabel').textContent = Number(e.target.value).toFixed(2); };
$('bgmVolSlider').oninput = (e) => { $('bgmVolLabel').textContent = Number(e.target.value).toFixed(2); };
$('btnSaveVideoBranding').onclick = async () => {
  try {
    const p = await ensureProject();
    currentProject = await api(`/api/projects/${p.id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        logo_position: $('logoPosSelect').value,
        watermark_enabled: $('chkWatermark').checked ? 1 : 0,
        intro_logo: $('chkIntroLogo').checked ? 1 : 0,
        outro_logo: $('chkOutroLogo').checked ? 1 : 0,
        logo_size: Number($('logoSizeInput').value || 120),
        logo_opacity: Number($('logoOpacityInput').value || 1.0),
        logo_animation: $('logoAnimSelect').value,
      }),
    });
    toast('Video branding settings saved!');
  } catch (e) { toast(e.message, true); }
};
$('btnCopyTitle').onclick = () => copyText(currentProject?.seo?.recommendedTitle, 'Title');
$('btnCopyDesc').onclick = () => copyText(currentProject?.seo?.description, 'Description');
$('btnCopyTags').onclick = () => copyText((currentProject?.seo?.tags || []).join(', '), 'Tags');
$('btnUndo').onclick = async () => { if (!currentProject) return; try { const r = await api(`/api/projects/${currentProject.id}/undo`, { method: 'POST' }); currentProject = r.project; renderProjectState(); } catch (e) { toast(e.message, true); } };
$('btnRedo').onclick = async () => { if (!currentProject) return; try { const r = await api(`/api/projects/${currentProject.id}/redo`, { method: 'POST' }); currentProject = r.project; renderProjectState(); } catch (e) { toast(e.message, true); } };
$('btnApplyGlobal').onclick = async () => { try { const p = await ensureProject(); const res = await api(`/api/projects/${p.id}/global-style`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ applyMode: $('gsApplyMode').value, confirmOverwrite: $('gsConfirmOverwrite').checked, settings: { visualStyle: $('gsVisualStyle').value, cameraMove: $('gsCameraMove').value || undefined, transitionStyle: $('gsTransition').value || undefined } }) }); if (res.requiresConfirmation) return toast(res.message, true); currentProject = res.project; renderProjectState(); toast(`Updated ${res.updatedScenes} scenes`); } catch (e) { toast(e.message, true); } };

// Clips, Topics, Analytics, YouTube, Billing, Admin
async function loadClipsList() {
  const list = await api('/api/clips');
  $('clipSelect').innerHTML = `<option value="">Select clip...</option>` + list.map((c) => `<option value="${c.id}">${c.original_name}</option>`).join('');
  $('clipSelect').onchange = () => { const c = list.find((x) => x.id === $('clipSelect').value); if (c) { $('clipBeforeVideo').src = c.source_path; if (c.output_path) { $('clipAfterVideo').src = c.output_path; $('clipAfterDl').href = c.output_path; $('clipAfterDl').style.display = 'inline-flex'; } } };
}
$('clipUploadInput').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; const fd = new FormData(); fd.append('clip', f); const r = await fetch('/api/clips/upload', { method: 'POST', body: fd, credentials: 'include' }).then((x) => x.json()); if (!r.ok) return toast(r.error, true); await loadClipsList(); $('clipSelect').value = r.clip.id; $('clipBeforeVideo').src = r.clip.source_path; toast('Clip uploaded!'); };
$('btnDetectScenes').onclick = async () => { const cid = $('clipSelect').value; if (!cid) return; const r = await api(`/api/clips/${cid}/detect-scenes`, { method: 'POST' }); $('clipScenesOut').textContent = `Cuts: ${r.cuts.join(', ')}`; };
$('btnProcessClip').onclick = async () => { const cid = $('clipSelect').value; if (!cid) return; toast('Processing...'); const r = await api(`/api/clips/${cid}/process`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ style: $('clipStyle').value, aspect: $('clipAspect').value, speed: Number($('clipSpeed').value), trimStart: Number($('clipTrimStart').value || 0), trimEnd: Number($('clipTrimEnd').value || 0), overlayText: $('clipOverlayText').value, backgroundBlur: $('clipBlur').checked, objectHighlight: $('clipHighlight').checked, cameraShake: $('clipShake').checked, noiseReduction: $('clipDenoise').checked }) }); $('clipAfterVideo').src = `${r.clip.output_path}?v=${Date.now()}`; $('clipAfterDl').href = r.clip.output_path; $('clipAfterDl').style.display = 'inline-flex'; toast('Clip processed!'); };

async function loadRecommendations() {
  const r = await api(`/api/recommendations?channel_id=${activeChannel?.id || ''}`);
  $('recsContainer').innerHTML = r.recommendations.map((x) => `<div class="topic-item" onclick="$('topicInput').value=${JSON.stringify(x.title)};switchTab('dashboard')"><span class="badge">#${x.rank}</span><strong> ${x.title}</strong><p class="muted">${x.whyThisTopic}</p></div>`).join('');
}
$('btnRefreshRecs').onclick = loadRecommendations;
$('btnLoadAnalytics').onclick = async () => { const r = await api(`/api/youtube/analytics?channel_id=${activeChannel?.id || ''}&startDate=${$('anStart').value}&endDate=${$('anEnd').value}`); $('analyticsBody').innerHTML = r.connected ? `<div>Subscribers: ${r.subscribers} • Views: ${r.totalViews}</div>` : `<div class="muted">${r.message}</div>`; };
$('btnConnectYouTube').onclick = async () => { try { const r = await api(`/api/youtube/auth-url?channel_id=${activeChannel?.id || ''}`); window.open(r.url, '_blank'); } catch (e) { toast(e.message, true); } };
$('btnLoadPlaylists').onclick = async () => { try { const r = await api(`/api/youtube/playlists?channel_id=${activeChannel?.id || ''}`); $('ytPlaylist').innerHTML = `<option value="">None</option>` + r.playlists.map((p) => `<option value="${p.id}">${p.title}</option>`).join(''); } catch (e) { toast(e.message, true); } };
async function loadYtHistory() { const l = await api('/api/youtube/uploads'); $('ytHistoryTable').innerHTML = `<tr><th>Title</th><th>Visibility</th><th>Status</th></tr>` + l.map((u) => `<tr><td>${u.title}</td><td>${u.visibility}</td><td>${u.status}</td></tr>`).join(''); }
$('btnYtSaveDraft').onclick = async () => { try { await api('/api/youtube/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: currentProject?.id, channelId: activeChannel?.id, title: $('ytTitle').value, description: $('ytDesc').value, visibility: $('ytVisibility').value, publishAtIst: $('ytScheduleIst').value || null, approvedByUser: $('ytApprove').checked, submitNow: false }) }); toast('Draft saved'); loadYtHistory(); } catch (e) { toast(e.message, true); } };
$('btnYtUploadNow').onclick = async () => { try { await api('/api/youtube/upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId: currentProject?.id, channelId: activeChannel?.id, title: $('ytTitle').value, description: $('ytDesc').value, visibility: $('ytVisibility').value, publishAtIst: $('ytScheduleIst').value || null, approvedByUser: $('ytApprove').checked, submitNow: true }) }); toast('Upload queued'); loadYtHistory(); } catch (e) { toast(e.message, true); } };

async function loadProjectsTable() { const list = await api('/api/projects'); $('projectsTable').innerHTML = `<tr><th>Topic</th><th>Status</th><th>Action</th></tr>` + list.map((p) => `<tr><td>${p.topic}</td><td><span class="badge">${p.status}</span></td><td class="btn-row"><button onclick="openProject('${p.id}')">Open</button><button class="danger" onclick="delProject('${p.id}')">Del</button></td></tr>`).join(''); }
window.openProject = async (id) => { currentProject = await api(`/api/projects/${id}`); renderProjectState(); switchTab('scriptstudio'); };
window.delProject = async (id) => { await api(`/api/projects/${id}`, { method: 'DELETE' }); loadProjectsTable(); };
async function loadJobsTable() { const jobs = await api('/api/jobs'); $('jobsTable').innerHTML = `<tr><th>Type</th><th>Stage</th><th>Status</th><th>Progress</th><th>ETA</th><th>Action</th></tr>` + jobs.map((j) => `<tr><td>${j.job_type}</td><td>${j.current_step || '-'}</td><td><span class="badge">${j.status}</span></td><td>${j.progress}%</td><td>${formatEta(j.eta_seconds)}</td><td>${j.status==='failed'?`<button onclick="retryJob('${j.id}')">Retry</button>`:'-'}</td></tr>`).join(''); }
window.retryJob = async (id) => { await api(`/api/jobs/${id}/retry`, { method: 'POST' }); loadJobsTable(); };

async function loadBillingPanel() {
  const b = await api('/api/billing/status');
  const remHours = b.access.remainingMs ? Math.ceil(b.access.remainingMs / 3600000) : 0;
  $('accountBox').innerHTML = `<div style="display:flex;align-items:center;gap:12px;"><img src="${authState.user.picture || '/assets/brand_logo.png'}" class="avatar" style="width:48px;height:48px;" alt="Profile" /><div><strong>${authState.user.name}</strong><div class="muted">${authState.user.email}</div><div class="muted">Plan: ${b.access.planName} • Status: ${b.access.status}${remHours ? ` • ~${remHours}h remaining` : ''}</div></div></div>`;
  $('billingHistoryBox').innerHTML = `<h3>Billing & Invoices</h3>` + (b.history.map((h) => `<div class="muted">${h.invoice_no || h.id} — ₹${h.amount_inr} (${h.status})</div>`).join('') || '<div class="muted">No invoices yet.</div>');
}
$('btnLogout').onclick = async () => { await api('/api/auth/logout', { method: 'POST' }); localStorage.removeItem('studio_token'); location.reload(); };
$('btnLogoutAll').onclick = async () => { await api('/api/auth/logout-all', { method: 'POST' }); localStorage.removeItem('studio_token'); location.reload(); };
$('btnDeleteAccount').onclick = async () => { if (!confirm('Permanently delete your account and all videos?')) return; await api('/api/auth/account', { method: 'DELETE' }); location.reload(); };
$('btnExportProjJson').onclick = () => { if (currentProject) window.location.href = `/api/projects/${currentProject.id}/export-json`; };
$('importProjInput').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; currentProject = await api('/api/projects/import-json', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: await f.text() }); renderProjectState(); loadProjectsTable(); };

// Owner Admin Panel
async function loadAdminOverview() {
  try {
    const a = await api('/api/admin/overview');
    const s = a.summary;
    $('adminKpis').innerHTML = [['Users', s.totalUsers], ['Active Trials', s.trialUsers], ['Expired Trials', s.expiredTrialUsers], ['Paid Subs', s.paidSubscribers], ['Monthly ₹', s.monthlyRevenueInr], ['Yearly ₹', s.yearlyRevenueInr], ['Rendered Videos', s.totalVideosRendered], ['Failed Jobs', s.failedJobs]]
      .map(([k, v]) => `<div class="kpi-card"><div class="muted">${k}</div><div class="val">${v}</div></div>`).join('');
    $('adminUsersTable').innerHTML = `<tr><th>Email</th><th>Role</th><th>Suspended</th><th>Action</th></tr>` +
      a.users.map((u) => `<tr><td>${u.email}</td><td>${u.role}</td><td>${u.is_suspended ? 'Yes' : 'No'}</td><td class="btn-row">${u.role !== 'owner' ? `<button onclick="toggleSuspend('${u.id}', ${!u.is_suspended})">${u.is_suspended ? 'Unsuspend' : 'Suspend'}</button>` : 'Owner'}</td></tr>`).join('');
    $('adminLogsBox').innerHTML = a.tickets.map((t) => `<div>• [${t.status}] ${t.email}: ${t.message}</div>`).join('') || 'No open tickets';
  } catch (e) { toast(e.message, true); }
}
window.toggleSuspend = async (uid, suspended) => { await api(`/api/admin/users/${uid}/suspend`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ suspended }) }); loadAdminOverview(); };
window.publishSoftwareUpdate = async () => { await api('/api/admin/updates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: $('admVer').value, minSupportedVersion: $('admMinVer').value, releaseNotes: $('admNotes').value }) }); toast('Update published!'); loadAdminOverview(); };
$('btnAdminBackup').onclick = async () => { const r = await api('/api/admin/backup', { method: 'POST' }); toast(`Backup: ${r.backupFile}`); };

// Bootstrap
async function bootstrapSession() {
  try {
    authState = await api('/api/auth/me');
  } catch {
    authState = { isAuthenticated: false, user: null, access: { hasAccess: false } };
  }
  if (!authState.isAuthenticated) {
    $('publicLanding').style.display = 'block';
    $('appShell').style.display = 'none';
    $('mobileNav').style.display = 'none';
    $('topActionsPublic').style.display = 'flex';
    $('topActionsApp').style.display = 'none';
    const pub = await api('/api/public/info');
    $('publicPricingGrid').innerHTML = (pub.plans || []).map((pl) => `
      <div class="plan-card ${pl.id === 'yearly' ? 'featured' : ''}">
        <h3>${pl.name}</h3>
        <div class="price-tag">₹${pl.priceInr.toLocaleString('en-IN')} <span class="muted">/ ${pl.durationLabel}</span></div>
        <ul style="padding-left:18px;font-size:13px;line-height:1.6;">${pl.features.map((f) => `<li>${f}</li>`).join('')}</ul>
        <button class="primary" onclick="openAuthModal('signup')">Start 3-Day Free Trial</button>
      </div>
    `).join('');
    await loadDownloads('publicDownloadsGrid');
    return;
  }

  $('publicLanding').style.display = 'none';
  $('appShell').style.display = 'grid';
  if ($('btnHamburger')) $('btnHamburger').style.display = '';
  if (window.innerWidth <= 960) $('mobileNav').style.display = 'flex';
  $('topActionsPublic').style.display = 'none';
  $('topActionsApp').style.display = 'flex';
  $('userNameLabel').textContent = authState.user.name.split(' ')[0];
  if (authState.user.picture) $('userAvatar').src = authState.user.picture;
  if (authState.user.theme === 'light') document.body.classList.add('light-theme');
  $('trialPill').textContent = authState.access?.planName || 'Active';
  if (authState.access?.hideSubscription) {
    if ($('btnTopUpgrade')) $('btnTopUpgrade').style.display = 'none';
    if ($('btnAccountSub')) $('btnAccountSub').style.display = 'none';
    if ($('freeRequestCard')) $('freeRequestCard').style.display = 'none';
  }
  if (authState.user.role === 'owner') {
    $('btnAdminNav').style.display = 'inline-flex';
    if ($('navBuildBtn')) $('navBuildBtn').style.display = 'none';
  } else {
    if ($('navBuildBtn')) $('navBuildBtn').style.display = 'flex';
  }
  if ($('freeReqEmail') && authState.user?.email) $('freeReqEmail').value = authState.user.email;

  const upd = await api('/api/updates/check?current=1.0.1');
  if (upd.updateAvailable) {
    $('updateBanner').style.display = 'flex';
    $('updateBannerText').textContent = `🚀 Update v${upd.latestVersion} available: ${upd.release?.release_notes || ''}`;
    const winU = upd.release?.windows_url || 'https://github.com/anurag-visuals-ai-yt-studio/Anurag-visuals-AI-Video-Studio/releases/download/v1.0.1/ANURAG-AI-Studio-Windows-Setup.exe';
    const andU = upd.release?.android_url || 'https://github.com/anurag-visuals-ai-yt-studio/Anurag-visuals-AI-Video-Studio/releases/download/v1.0.1/ANURAG-AI-Studio-Android.apk';
    if (!sessionStorage.getItem('upd_dismissed_' + upd.latestVersion)) {
      sessionStorage.setItem('upd_dismissed_' + upd.latestVersion, '1');
      const modalHtml = `<div id="liveUpdPopup" class="modal open" style="z-index:9999;">
        <div class="modal-card" style="max-width:480px;border:2px solid var(--gold);">
          <h2 style="color:var(--gold);">🚀 New Update v${upd.latestVersion} Available!</h2>
          <p class="muted" style="margin:8px 0;">${upd.release?.release_notes || 'New features and bug fixes ready.'}</p>
          <div class="btn-row" style="margin-top:14px;">
            <a class="btn primary" href="${winU}" target="_blank">⬇ Update Windows EXE</a>
            <a class="btn gold" href="${andU}" target="_blank">⬇ Update Android APK</a>
            <button onclick="document.getElementById('liveUpdPopup').remove()">Later</button>
          </div>
        </div>
      </div>`;
      document.body.insertAdjacentHTML('beforeend', modalHtml);
    }
  }

  await Promise.all([loadStyles(), loadChannels(), loadDashboard()]);
  connectJobStream();
}

bootstrapSession();
