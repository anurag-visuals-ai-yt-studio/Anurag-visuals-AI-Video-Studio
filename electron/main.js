const { app, BrowserWindow, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execSync } = require('child_process');

app.setName('Anurag Visuals AI YT Studio');

process.on('uncaughtException', (err) => {
  try {
    const logDir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, 'crash.log'), `[${new Date().toISOString()}] uncaughtException: ${err.stack || err.message}\n`);
  } catch {}
});
process.on('unhandledRejection', (reason) => {
  try {
    const logDir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(path.join(logDir, 'crash.log'), `[${new Date().toISOString()}] unhandledRejection: ${reason?.stack || reason}\n`);
  } catch {}
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let serverInstance = null;

function ensureUserWorkspace() {
  const userDataDir = app.getPath('userData');
  const dataDir = path.join(userDataDir, 'data');
  const logsDir = path.join(userDataDir, 'logs');
  for (const sub of ['', 'projects', 'uploads', 'logos', 'audio', 'backups']) {
    fs.mkdirSync(path.join(dataDir, sub), { recursive: true });
  }
  fs.mkdirSync(logsDir, { recursive: true });

  const envPath = path.join(userDataDir, '.env');
  if (!fs.existsSync(envPath)) {
    const key = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(
      envPath,
      [
        'NODE_ENV=production',
        'OWNER_EMAIL=anuragthakkar4@gmail.com',
        `TOKEN_ENCRYPTION_KEY=${key}`,
        `DATA_DIR=${dataDir}`,
      ].join('\n') + '\n',
      'utf8'
    );
  }
  require('dotenv').config({ path: envPath });
  process.env.DATA_DIR = dataDir;
  process.env.HOST = '127.0.0.1';
  return { userDataDir, dataDir, logsDir };
}

function checkRuntimeDependencies(dataDir, logsDir) {
  const logFile = path.join(logsDir, 'startup.log');
  const cpus = os.cpus()?.length || 1;
  const ramGB = Number((os.totalmem() / 1073741824).toFixed(1));
  let freeGB = 0;
  try {
    const st = fs.statfsSync(dataDir);
    freeGB = Number(((st.bavail * st.bsize) / 1073741824).toFixed(1));
  } catch {}

  let ffmpegOk = false;
  try { execSync('ffmpeg -version', { stdio: 'ignore', windowsHide: true }); ffmpegOk = true; } catch {}
  if (!ffmpegOk) {
    try {
      const bundled = require('ffmpeg-static');
      if (bundled && (fs.existsSync(bundled) || fs.existsSync(bundled.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep)))) {
        ffmpegOk = true;
      }
    } catch {}
  }
  const ttsOk = true; // Native Node.js msedge-tts + Windows SAPI fallback built-in

  const report = [
    `[${new Date().toISOString()}] Startup check`,
    `CPU: ${cpus} cores | RAM: ${ramGB} GB | Free Disk: ${freeGB} GB`,
    `FFmpeg: ${ffmpegOk ? 'OK (system/bundled)' : 'MISSING'} | TTS Engine: OK (Native Node Edge-TTS)`,
  ].join('\n') + '\n';
  try { fs.appendFileSync(logFile, report, 'utf8'); } catch {}

  return { cpus, ramGB, freeGB, ffmpegOk, ttsOk };
}

async function createWindow() {
  const { dataDir, logsDir } = ensureUserWorkspace();
  const deps = checkRuntimeDependencies(dataDir, logsDir);
  const { startServer } = require(path.join(__dirname, '..', 'backend', 'server.js'));

  let boundPort = 4200;
  try {
    const res = await startServer({ port: 4200, host: '127.0.0.1' });
    serverInstance = res.server;
    boundPort = res.port;
  } catch {
    const res = await startServer({ port: 0, host: '127.0.0.1' });
    serverInstance = res.server;
    boundPort = res.port;
  }

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    title: 'Anurag Visuals AI YT Studio',
    icon: path.join(__dirname, '..', 'public', 'icons', 'app_icon.ico'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    const missing = [];
    if (!deps.ffmpegOk) missing.push('FFmpeg (required for MP4 video rendering)');
    if (missing.length > 0 && !process.env.SKIP_DEP_DIALOG) {
      dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: 'Optional Video Engine Dependencies',
        message: 'Anurag Visuals AI YT Studio started, but some local rendering tools were not found on this PC:',
        detail: `${missing.map((m) => `• ${m}`).join('\n')}\n\nUI, Script Studio, Accounts & Cloud features work normally.`,
      }).catch(() => {});
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(`http://127.0.0.1:${boundPort}`)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  mainWindow.on('closed', () => { mainWindow = null; });
  await mainWindow.loadURL(`http://127.0.0.1:${boundPort}`);
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(createWindow).catch((err) => {
  dialog.showErrorBox('Anurag Visuals AI YT Studio — Startup Error', err.stack || err.message);
  app.quit();
});

app.on('will-quit', () => {
  if (serverInstance) {
    try { serverInstance.close(); } catch {}
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
