const { app, BrowserWindow } = require('electron');
const path = require('path');

let mainWindow = null;

function createWindow() {
  // Start embedded backend server on localhost:4200
  process.env.PORT = process.env.PORT || '4200';
  process.env.HOST = '127.0.0.1';
  require(path.join(__dirname, '..', 'backend', 'server.js'));

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    title: 'ANURAG VISUALS – AI Video Automation Studio',
    icon: path.join(__dirname, '..', 'public', 'icons', 'icon-512.png'),
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  });
  mainWindow.loadURL('http://127.0.0.1:4200');
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
