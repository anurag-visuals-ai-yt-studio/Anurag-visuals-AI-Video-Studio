const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const puppeteer = require('puppeteer-core');
const { ROOT } = require('../db/database');

const SCRIPTS_DIR = path.join(ROOT, 'backend', 'scripts').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);

function findChrome() {
  const found = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
  if (!found) throw new Error('Chrome/Edge executable not found. Set CHROME_PATH in .env.');
  return found;
}

function getPythonCmd() {
  if (process.env.PYTHON_BIN) return process.env.PYTHON_BIN;
  if (process.platform === 'win32') return 'python';
  return fs.existsSync('/usr/bin/python3') ? 'python3' : 'python';
}

function runPython(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(getPythonCmd(), args, { cwd: ROOT });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('close', (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr || stdout || `Python exited with code ${code}`));
    });
  });
}

function startLocalMediaServer() {
  const mime = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const u = decodeURIComponent((req.url || '/').split('?')[0]);
      let fp = null;
      if (u === '/render_studio.html') fp = path.join(SCRIPTS_DIR, 'render_studio.html');
      else if (u.startsWith('/media/')) fp = path.join(DATA_DIR, u.slice('/media/'.length));
      if (!fp || !fs.existsSync(fp)) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': mime[path.extname(fp).toLowerCase()] || 'application/octet-stream' });
      fs.createReadStream(fp).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

function saveDataUrl(dataUrl, outPath) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
}

async function generateVoiceoverAndMix({ projectDir, segments, voiceId, voiceRate, voicePitch, pronunciation, customAudioPath, musicStyle, voVolume, bgmVolume, minDuration = 0 }) {
  fs.mkdirSync(projectDir, { recursive: true });
  const cfgPath = path.join(projectDir, 'vo_config.json');
  fs.writeFileSync(cfgPath, JSON.stringify({
    out_dir: projectDir,
    voice_id: voiceId || 'hi-IN-MadhurNeural',
    voice_rate: voiceRate || '+6%',
    voice_pitch: voicePitch || '+0Hz',
    pronunciation: pronunciation || {},
    custom_audio: customAudioPath || null,
    min_duration: minDuration,
    segments,
  }, null, 2), 'utf-8');

  await runPython([path.join(SCRIPTS_DIR, 'voiceover.py'), '--config', cfgPath]);
  const timing = JSON.parse(fs.readFileSync(path.join(projectDir, 'narration_timing.json'), 'utf-8'));

  const starts = timing.segments.map((s) => s.start);
  const voWav = path.join(projectDir, 'voiceover.wav');
  const mixWav = path.join(projectDir, 'final_mix.wav');
  const mixMp3 = path.join(projectDir, 'final_mix.mp3');

  await runPython([
    path.join(SCRIPTS_DIR, 'audio_mix.py'),
    '--vo-wav', voWav,
    '--out-wav', mixWav,
    '--out-mp3', mixMp3,
    '--music-style', musicStyle || 'devotional',
    '--vo-vol', String(voVolume ?? 1.0),
    '--bgm-vol', String(bgmVolume ?? 0.24),
    '--scene-starts', JSON.stringify(starts),
  ]);

  return { timing, mixWav, mixMp3, srtPath: path.join(projectDir, 'subtitles.srt'), voMp3: path.join(projectDir, 'voiceover.mp3') };
}

async function renderMp4Video({ width, height, fps = 30, channelName, logoUrl, visualStyle, visualPlatform = 'antigravity-3d', isShort = false, hookText = '', logoPosition, watermarkEnabled = false, logoSize = 120, logoOpacity = 1.0, logoAnimation = 'none', introLogo = false, outroLogo = false, scenes, timing, audioWavPath, outMp4Path, onProgress = null }) {
  const duration = Number(timing.total_duration) || 10;
  const totalFrames = Math.max(1, Math.ceil(duration * fps));
  const { srv, port } = await startLocalMediaServer();
  let browser = null;

  try {
    browser = await puppeteer.launch({
      executablePath: findChrome(),
      headless: 'new',
      args: [
        '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
        '--use-gl=angle',
        process.platform === 'win32' ? '--use-angle=d3d11' : '--use-angle=swiftshader-webgl',
        '--enable-webgl', '--ignore-gpu-blocklist',
      ],
    });
    const page = await browser.newPage();
    await page.setViewport({ width, height, deviceScaleFactor: 1 });
    await page.goto(`http://127.0.0.1:${port}/render_studio.html`, { waitUntil: 'networkidle0', timeout: 45000 });

    await page.evaluate((cfg) => window.__initStudioRenderer(cfg), {
      width, height, channelName,
      logoUrl: logoUrl ? `http://127.0.0.1:${port}${logoUrl}` : null,
      visualStyle: visualStyle || 'papercraft',
      visualPlatform: visualPlatform || 'antigravity-3d',
      isShort: Boolean(isShort),
      hookText: hookText || '',
      logoPosition: logoPosition || 'top-right',
      watermarkEnabled: Boolean(watermarkEnabled),
      logoSize: Number(logoSize || 120),
      logoOpacity: Number(logoOpacity ?? 1.0),
      logoAnimation: logoAnimation || 'none',
      introLogo: Boolean(introLogo),
      outroLogo: Boolean(outroLogo),
      totalDuration: duration,
      scenes: scenes.map((s) => ({
        ...s,
        custom_asset_url: s.custom_asset_path ? `http://127.0.0.1:${port}${s.custom_asset_path}` : null,
      })),
      timing,
    });

    fs.mkdirSync(path.dirname(outMp4Path), { recursive: true });
    const tmpMp4 = `${outMp4Path}.tmp.mp4`;
    const ffArgs = [
      '-y', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-framerate', String(fps), '-i', '-',
      '-i', audioWavPath,
      '-map', '0:v:0', '-map', '1:a:0',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest',
      tmpMp4,
    ];
    const ff = spawn('ffmpeg', ffArgs, { stdio: ['pipe', 'ignore', 'pipe'] });
    let ffErr = '';
    ff.stderr.on('data', (d) => { ffErr += d.toString(); });
    const ffDone = new Promise((resolve, reject) => {
      ff.on('close', (code) => code === 0 ? resolve() : reject(new Error(`FFmpeg error ${code}: ${ffErr.slice(-500)}`)));
    });

    for (let f = 0; f < totalFrames; f++) {
      const t = f / fps;
      const url = await page.evaluate((time) => window.__renderFrame(time, 0.86), t);
      const buf = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
      if (onProgress && (f % 30 === 0 || f === totalFrames - 1)) {
        onProgress(Math.round(((f + 1) / totalFrames) * 100), `Rendering frame ${f + 1}/${totalFrames}`);
      }
    }
    ff.stdin.end();
    await ffDone;
    fs.renameSync(tmpMp4, outMp4Path);
    return { outMp4Path, duration, totalFrames, sizeMB: Number((fs.statSync(outMp4Path).size / 1048576).toFixed(2)) };
  } finally {
    if (browser) await browser.close();
    srv.close();
  }
}

async function renderThumbnails({ projectDir, channelName, logoUrl, visualStyle, logoPosition, variations }) {
  const { srv, port } = await startLocalMediaServer();
  let browser = null;
  try {
    browser = await puppeteer.launch({
      executablePath: findChrome(),
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
    await page.goto(`http://127.0.0.1:${port}/render_studio.html`, { waitUntil: 'networkidle0', timeout: 30000 });
    await page.evaluate((cfg) => window.__initStudioRenderer(cfg), {
      width: 1280, height: 720, channelName,
      logoUrl: logoUrl ? `http://127.0.0.1:${port}${logoUrl}` : null,
      visualStyle: visualStyle || 'papercraft',
      logoPosition: logoPosition || 'top-right',
      scenes: [],
    });

    const out = [];
    for (const v of variations) {
      const res = await page.evaluate((opts) => window.__renderThumbnail(opts), {
        variant: v.variant_number,
        headline: v.headline_text,
        subText: v.sub_text,
        channelName,
        logoPosition: v.logo_position || logoPosition || 'top-right',
        visualStyle: visualStyle || 'papercraft',
      });
      const jpgPath = path.join(projectDir, `thumb_v${v.variant_number}.jpg`);
      const pngPath = path.join(projectDir, `thumb_v${v.variant_number}.png`);
      saveDataUrl(res.jpg, jpgPath);
      saveDataUrl(res.png, pngPath);
      out.push({ ...v, jpgPath, pngPath });
    }
    return out;
  } finally {
    if (browser) await browser.close();
    srv.close();
  }
}

module.exports = { runPython, generateVoiceoverAndMix, renderMp4Video, renderThumbnails, findChrome };
