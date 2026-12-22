const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn, execSync } = require('child_process');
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
  process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);

function findChrome() {
  const found = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
  if (!found) throw new Error('Chrome/Edge executable not found. Set CHROME_PATH in .env.');
  return found;
}

let cachedFfmpeg = null;
function getFfmpegBin() {
  if (cachedFfmpeg) return cachedFfmpeg;
  if (process.env.FFMPEG_PATH && fs.existsSync(process.env.FFMPEG_PATH)) {
    cachedFfmpeg = process.env.FFMPEG_PATH;
    return cachedFfmpeg;
  }
  try {
    execSync('ffmpeg -version', { stdio: 'ignore', windowsHide: true });
    cachedFfmpeg = 'ffmpeg';
    return cachedFfmpeg;
  } catch {}
  try {
    const bundled = require('ffmpeg-static');
    if (bundled) {
      const unpacked = bundled.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
      if (fs.existsSync(unpacked)) { cachedFfmpeg = unpacked; return cachedFfmpeg; }
      if (fs.existsSync(bundled)) { cachedFfmpeg = bundled; return cachedFfmpeg; }
    }
  } catch {}
  return 'ffmpeg';
}

function getPythonCmd() {
  if (process.env.PYTHON_BIN) return process.env.PYTHON_BIN;
  if (process.platform === 'win32') return 'python';
  return fs.existsSync('/usr/bin/python3') ? 'python3' : 'python';
}

function hasPythonAudioEnv() {
  try {
    execSync(`${getPythonCmd()} -c "import edge_tts, numpy, PIL"`, { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

function runPython(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(getPythonCmd(), args, { cwd: ROOT, windowsHide: true });
    let stdout = '';
    let stderr = '';
    proc.on('error', (err) => reject(err));
    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('close', (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(stderr || stdout || `Python exited with code ${code}`));
    });
  });
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const bin = getFfmpegBin();
    const proc = spawn(bin, args, { windowsHide: true });
    let stderr = '';
    proc.on('error', (err) => reject(new Error(`FFmpeg launch failed (${bin}): ${err.message}`)));
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('close', (code) => {
      if (code === 0) resolve(stderr);
      else reject(new Error(`FFmpeg exited ${code}: ${stderr.slice(-500)}`));
    });
  });
}

async function getAudioDurationSec(filePath) {
  try {
    const bin = getFfmpegBin();
    const stderr = await new Promise((resolve) => {
      const p = spawn(bin, ['-i', filePath], { windowsHide: true });
      let s = '';
      p.on('error', () => resolve(''));
      p.stderr.on('data', (d) => { s += d.toString(); });
      p.on('close', () => resolve(s));
    });
    const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
    if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  } catch {}
  return 3.5;
}

function fmtSrtTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(Math.floor(s % 60)).padStart(2, '0');
  const ms = String(Math.round((s % 1) * 1000)).padStart(3, '0').slice(0, 3);
  return `${hh}:${mm}:${ss},${ms}`;
}

function writeSilentWav(outPath, durationSec = 3.0, sampleRate = 24000) {
  const numSamples = Math.max(sampleRate, Math.floor(durationSec * sampleRate));
  const buf = Buffer.alloc(44 + numSamples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + numSamples * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(numSamples * 2, 40);
  fs.writeFileSync(outPath, buf);
}

async function synthSegmentNode({ text, outMp3, voiceId, voiceRate, voicePitch }) {
  const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
  const tts = new MsEdgeTTS();
  await tts.setMetadata(voiceId || 'hi-IN-MadhurNeural', OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  const { audioStream } = tts.toStream(String(text || '...'), {
    rate: voiceRate || '+6%',
    pitch: voicePitch || '+0Hz',
  });
  await new Promise((resolve, reject) => {
    const ws = fs.createWriteStream(outMp3);
    audioStream.on('data', (chunk) => ws.write(chunk));
    audioStream.on('end', () => { ws.end(); resolve(); });
    audioStream.on('error', (err) => { ws.close(); reject(err); });
    ws.on('error', reject);
  });
}

async function synthSegmentOfflineFallback(text, outWav) {
  if (process.platform === 'win32') {
    try {
      const safeTxt = String(text || '...').replace(/'/g, "''").slice(0, 800);
      const ps = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${outWav.replace(/'/g, "''")}'); $s.Speak('${safeTxt}'); $s.Dispose()`;
      await new Promise((resolve, reject) => {
        const p = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true });
        p.on('error', reject);
        p.on('close', (c) => (c === 0 && fs.existsSync(outWav) ? resolve() : reject(new Error('SAPI failed'))));
      });
      return;
    } catch {}
  }
  const est = Math.max(2.5, Math.min(12, String(text || '').split(/\s+/).length * 0.42));
  writeSilentWav(outWav, est);
}

/**
 * Pure Node.js + FFmpeg Voiceover & Audio Mix Engine
 * Works on any Windows 10/11 laptop with ZERO Python installation!
 */
async function generateVoiceoverAndMixNode({ projectDir, segments, voiceId, voiceRate, voicePitch, pronunciation, customAudioPath, musicStyle, voVolume, bgmVolume, minDuration = 0 }) {
  fs.mkdirSync(projectDir, { recursive: true });
  const segDir = path.join(projectDir, 'vo_segs');
  fs.mkdirSync(segDir, { recursive: true });

  const voWav = path.join(projectDir, 'voiceover.wav');
  const voMp3 = path.join(projectDir, 'voiceover.mp3');
  const mixWav = path.join(projectDir, 'final_mix.wav');
  const mixMp3 = path.join(projectDir, 'final_mix.mp3');
  const srtPath = path.join(projectDir, 'subtitles.srt');

  const timingSegs = [];
  let cursor = 0;

  if (customAudioPath && fs.existsSync(customAudioPath)) {
    await runFfmpeg(['-y', '-i', customAudioPath, '-ar', '48000', '-ac', '2', voWav]);
    await runFfmpeg(['-y', '-i', voWav, '-b:a', '192k', voMp3]);
    const totalDur = Math.max(minDuration || 0, await getAudioDurationSec(voWav));
    const per = totalDur / Math.max(1, segments.length);
    for (let i = 0; i < segments.length; i++) {
      timingSegs.push({
        scene_number: segments[i].scene_number || i + 1,
        text: segments[i].text,
        start: Number((i * per).toFixed(3)),
        end: Number(((i + 1) * per).toFixed(3)),
        duration: Number(per.toFixed(3)),
      });
    }
    cursor = totalDur;
  } else {
    const concatList = [];
    for (let i = 0; i < segments.length; i++) {
      let txt = String(segments[i].text || '').trim() || '...';
      for (const [k, v] of Object.entries(pronunciation || {})) {
        if (k && v) txt = txt.split(k).join(v);
      }
      const segMp3 = path.join(segDir, `seg_${i}.mp3`);
      const segWav = path.join(segDir, `seg_${i}.wav`);
      try {
        await synthSegmentNode({ text: txt, outMp3: segMp3, voiceId, voiceRate, voicePitch });
        await runFfmpeg(['-y', '-i', segMp3, '-ar', '48000', '-ac', '2', segWav]);
      } catch {
        const rawWav = path.join(segDir, `seg_${i}_raw.wav`);
        await synthSegmentOfflineFallback(txt, rawWav);
        await runFfmpeg(['-y', '-i', rawWav, '-ar', '48000', '-ac', '2', segWav]);
      }
      const dur = Math.max(1.2, await getAudioDurationSec(segWav));
      timingSegs.push({
        scene_number: segments[i].scene_number || i + 1,
        text: segments[i].text,
        start: Number(cursor.toFixed(3)),
        end: Number((cursor + dur).toFixed(3)),
        duration: Number(dur.toFixed(3)),
      });
      cursor += dur;
      concatList.push(`file '${segWav.replace(/'/g, "'\\''")}'`);
    }
    const listFile = path.join(segDir, 'concat.txt');
    fs.writeFileSync(listFile, concatList.join('\n'), 'utf8');
    await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-ar', '48000', '-ac', '2', voWav]);
    await runFfmpeg(['-y', '-i', voWav, '-b:a', '192k', voMp3]);
  }

  const totalDur = Math.max(minDuration || 0, cursor, 4);
  const srtLines = timingSegs.map((s, idx) => `${idx + 1}\n${fmtSrtTime(s.start)} --> ${fmtSrtTime(s.end)}\n${s.text}\n`);
  fs.writeFileSync(srtPath, srtLines.join('\n'), 'utf8');

  const timing = { total_duration: Number(totalDur.toFixed(3)), segments: timingSegs };
  fs.writeFileSync(path.join(projectDir, 'narration_timing.json'), JSON.stringify(timing, null, 2), 'utf8');

  // Pure FFmpeg ambient background music pad + voiceover mix (zero Python!)
  const freqMap = { 'sci-fi': 174.6, devotional: 136.1, meditative: 128.0, epic: 146.8, cinematic: 110.0, suspense: 98.0, documentary: 123.5, emotional: 130.8 };
  const baseHz = freqMap[musicStyle] || 136.1;
  const vVol = Number(voVolume ?? 1.0);
  const bVol = Number(bgmVolume ?? 0.24) * 0.35;
  await runFfmpeg([
    '-y',
    '-i', voWav,
    '-f', 'lavfi', '-i', `sine=frequency=${baseHz}:duration=${totalDur.toFixed(2)}`,
    '-f', 'lavfi', '-i', `sine=frequency=${(baseHz * 1.5).toFixed(1)}:duration=${totalDur.toFixed(2)}`,
    '-filter_complex', `[0:a]volume=${vVol},apad=whole_dur=${totalDur.toFixed(2)}[vo];[1:a][2:a]amix=inputs=2:duration=shortest,lowpass=f=650,volume=${bVol.toFixed(3)}[bgm];[vo][bgm]amix=inputs=2:duration=first:dropout_transition=2[out]`,
    '-map', '[out]', '-ar', '48000', '-ac', '2', mixWav,
  ]);
  await runFfmpeg(['-y', '-i', mixWav, '-b:a', '192k', mixMp3]);
  try { fs.rmSync(segDir, { recursive: true, force: true }); } catch {}

  return { timing, mixWav, mixMp3, srtPath, voMp3 };
}

function startLocalMediaServer() {
  const mime = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const u = decodeURIComponent((req.url || '/').split('?')[0]);
      let fp = null;
      if (u === '/render_studio.html') fp = path.join(SCRIPTS_DIR, 'render_studio.html');
      else if (u.startsWith('/assets/') || u.startsWith('/icons/')) fp = path.join(ROOT, 'public', u.slice(1));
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

async function generateVoiceoverAndMix(opts) {
  if (hasPythonAudioEnv()) {
    try {
      const { projectDir, segments, voiceId, voiceRate, voicePitch, pronunciation, customAudioPath, musicStyle, voVolume, bgmVolume, minDuration = 0 } = opts;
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
    } catch {
      // Seamless fallback to pure Node.js engine if Python fails for any reason
    }
  }
  return generateVoiceoverAndMixNode(opts);
}

async function render3dAssets({ projectDir, channelName, visualStyle, visualPlatform, scenes }) {
  const assetsDir = path.join(projectDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  const { srv, port } = await startLocalMediaServer();
  let browser = null;
  try {
    browser = await puppeteer.launch({
      executablePath: findChrome(),
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 512, height: 512, deviceScaleFactor: 1 });
    await page.goto(`http://127.0.0.1:${port}/render_studio.html`, { waitUntil: 'networkidle0', timeout: 30000 });
    const items = await page.evaluate((cfg) => window.__render3dTransparentAssets(cfg), {
      channelName, visualStyle: visualStyle || 'papercraft', visualPlatform: visualPlatform || 'antigravity-3d', scenes: scenes || [],
    });
    const saved = [];
    for (const item of items) {
      const fp = path.join(assetsDir, item.filename);
      saveDataUrl(item.png, fp);
      saved.push({ id: item.id, name: item.name, category: item.category, path: fp });
    }
    return saved;
  } finally {
    if (browser) await browser.close();
    srv.close();
  }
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
      logoUrl: logoUrl ? (logoUrl.startsWith('/') ? `http://127.0.0.1:${port}${logoUrl}` : logoUrl) : null,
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
    const ff = spawn(getFfmpegBin(), ffArgs, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    let ffErr = '';
    ff.stderr.on('data', (d) => { ffErr += d.toString(); });
    const ffDone = new Promise((resolve, reject) => {
      ff.on('error', (err) => reject(new Error(`FFmpeg launch error: ${err.message}`)));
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
    try { if (fs.existsSync(tmpMp4)) fs.rmSync(tmpMp4, { force: true }); } catch {}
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
      logoUrl: logoUrl ? (logoUrl.startsWith('/') ? `http://127.0.0.1:${port}${logoUrl}` : logoUrl) : null,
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

module.exports = { getFfmpegBin, runPython, generateVoiceoverAndMix, render3dAssets, renderMp4Video, renderThumbnails, findChrome };
