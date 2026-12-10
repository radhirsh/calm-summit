// Calm Summit — Electron main process.
// Owns the SmartSpectra SDK (via bindSmartSpectraIpc) and reads the API key from .env.
const { app, BrowserWindow, ipcMain, session } = require('electron');
const fs = require('fs');
const path = require('path');
const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main');

const ROOT = path.join(__dirname, '..');

// Minimal .env loader (KEY=value lines); real environment variables win.
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}
loadEnv(path.join(ROOT, '.env'));

const arg = (name) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}`));
  return a ? (a.split('=')[1] ?? true) : undefined;
};

ipcMain.handle('calm:config', () => ({
  apiKey: process.env.SMARTSPECTRA_API_KEY || '',
  autostart: arg('autostart') || null,   // e.g. --autostart=sim for UI testing
}));

app.whenReady().then(() => {
  // Grant only the camera, and only to our own bundled page.
  const allow = (wc, permission, url) => permission === 'media' && (url || (wc && wc.getURL()) || '').startsWith('file://');
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) =>
    cb(allow(wc, permission, details && details.requestingUrl)));
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) => allow(wc, permission, origin));

  const size = String(arg('size') || '1440x900').split('x').map(Number);
  const win = new BrowserWindow({
    width: size[0], height: size[1],
    backgroundColor: '#0b1020',
    title: 'Calm Summit',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(ROOT, 'dist', 'preload.js'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  bindSmartSpectraIpc(win);
  // Never navigate away or open new windows from the game page.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'));
});

app.on('window-all-closed', () => app.quit());
