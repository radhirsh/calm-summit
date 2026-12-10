// Calm Summit — vitals service (Electron main process).
// Runs the SmartSpectra SDK with its *native* camera capture: on Windows laptops this
// delivers a steady 30 fps, where browser capture of the same webcam gave 15 fps,
// below what the SDK needs. Metrics, readiness and a small preview are forwarded
// to the page over IPC. Nothing is written to disk.
const { ipcMain } = require('electron');
const {
  SmartSpectraSDK, CameraSelection, breathingMetrics, cardioMetrics, faceMetrics,
} = require('@smartspectra/node-sdk');

const PREVIEW_W = 320, PREVIEW_H = 180, PREVIEW_EVERY_MS = 80; // ~12 fps preview

let sdk = null;
let target = null;           // webContents receiving events
let frames = 0, fpsT0 = 0, lastPreview = 0;

const send = (type, payload) => {
  if (target && !target.isDestroyed()) target.send('vitals:event', { type, ...payload });
};

// nearest-neighbour downscale of an RGB frame into an RGBA preview
function preview(buf, w, h, stride) {
  const out = new Uint8ClampedArray(PREVIEW_W * PREVIEW_H * 4);
  for (let y = 0; y < PREVIEW_H; y++) {
    const sy = Math.floor((y * h) / PREVIEW_H) * stride;
    for (let x = 0; x < PREVIEW_W; x++) {
      const si = sy + Math.floor((x * w) / PREVIEW_W) * 3, di = (y * PREVIEW_W + x) * 4;
      out[di] = buf[si]; out[di + 1] = buf[si + 1]; out[di + 2] = buf[si + 2]; out[di + 3] = 255;
    }
  }
  return out;
}

async function stop() {
  if (!sdk) return;
  const s = sdk; sdk = null;
  try { await s.stopAsync(); } catch { /* not running */ }
  try { await s.destroy(); } catch { /* already gone */ }
}

async function start(webContents) {
  await stop();
  const apiKey = process.env.SMARTSPECTRA_API_KEY || '';
  if (!apiKey) throw new Error('SMARTSPECTRA_API_KEY is not set in .env');
  const cams = SmartSpectraSDK.availableCameras();
  if (!cams.length) throw new Error('No camera found');

  target = webContents;
  sdk = new SmartSpectraSDK({
    apiKey,
    requestedMetrics: [...breathingMetrics, ...cardioMetrics, ...faceMetrics],
    enableTelemetry: false,   // opt out of SDK telemetry (see Consent & Data section)
  });
  frames = 0; fpsT0 = Date.now();
  sdk.on('processingStatus', (status) => send('status', { status }));
  sdk.on('validationStatus', (code, _ts, hint) => send('validation', { code, hint }));
  sdk.on('error', (code, message, retryable) => send('error', { code, message, retryable }));
  sdk.on('metrics', (buf) => send('metrics', { buf: new Uint8Array(buf) }));
  sdk.on('frameSentThrough', () => {
    frames++;
    const now = Date.now();
    if (now - fpsT0 >= 1000) { send('fps', { fps: Math.round((1000 * frames) / (now - fpsT0)) }); frames = 0; fpsT0 = now; }
  });
  sdk.on('videoOutput', (buf, w, h, stride, pixelFormat) => {
    const now = Date.now();
    if (now - lastPreview < PREVIEW_EVERY_MS || pixelFormat !== 0 /* kRGB */) return;
    lastPreview = now;
    send('preview', { w: PREVIEW_W, h: PREVIEW_H, rgba: preview(buf, w, h, stride) });
  });
  sdk.useCamera(CameraSelection.byId(cams[0].id), { width: 1280, height: 720, fps: 30 });
  sdk.start();
  return { camera: cams[0].name };
}

function register(getWindow) {
  ipcMain.handle('vitals:start', (e) => start(e.sender));
  ipcMain.handle('vitals:stop', () => stop());
  void getWindow;
}

module.exports = { register, stop };
