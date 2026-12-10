// Calm Summit — Electron main process.
// Runs the SmartSpectra SDK (src/vitals.cjs) and reads the API key from .env.
const { app, BrowserWindow, ipcMain, session } = require('electron');
const fs = require('fs');
const path = require('path');
const vitals = require('./vitals.cjs');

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
  // The page never needs browser permissions: the camera is opened natively by the SDK
  // in this process (src/vitals.cjs). Deny everything.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  vitals.register();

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
  win.on('close', () => { vitals.stop(); });
  // Never navigate away or open new windows from the game page.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'));
});

// Stop the SDK (and release the camera) before Electron tears down Node,
// otherwise its native callbacks can fire into a dying event loop.
let quitting = false;
app.on('before-quit', (e) => {
  if (quitting) return;
  e.preventDefault(); quitting = true;
  vitals.stop().finally(() => app.quit());
});
app.on('window-all-closed', () => app.quit());
