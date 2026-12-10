// Headless check of the SDK's native camera capture: prints fps, readiness and pulse every 5 s.
// Usage: node scripts/camera-check.mjs
import fs from 'node:fs';
import { SmartSpectraSDK, CameraSelection, breathingMetrics, cardioMetrics, decodeMetrics, ValidationCode } from '@smartspectra/node-sdk';
const key = fs.readFileSync('.env', 'utf8').match(/SMARTSPECTRA_API_KEY=(.*)/)[1].trim();
const VC = Object.fromEntries(Object.entries(ValidationCode).map(([k, v]) => [v, k]));
const sdk = new SmartSpectraSDK({ apiKey: key, requestedMetrics: [...breathingMetrics, ...cardioMetrics], enableTelemetry: false });
let frames = 0, metrics = 0, lastVal = '', pulse = null;
sdk.on('frameSentThrough', () => frames++);
let vo = 0, voInfo = '';
sdk.on('videoOutput', (buf, w, h, stride, fmt) => { vo++; voInfo = `${w}x${h} stride=${stride} fmt=${fmt} bytes=${buf.length}`; });
sdk.on('validationStatus', (c) => { lastVal = VC[c]; });
sdk.on('metrics', (buf) => { metrics++; const m = decodeMetrics(buf); const p = m.cardio?.pulseRate?.at(-1); if (p?.value) pulse = p.value; });
sdk.on('error', (code, msg) => console.log('error', code, msg));
const cams = SmartSpectraSDK.availableCameras();
sdk.useCamera(CameraSelection.byId(cams[0].id));
sdk.start();
let prev = 0;
for (let i = 1; i <= 2; i++) {
  await new Promise((r) => setTimeout(r, 5000));
  console.log(`t+${i * 5}s fps=${((frames - prev) / 5).toFixed(1)} validation=${lastVal} metrics=${metrics} pulse=${pulse} videoOutput=${vo} ${voInfo}`);
  prev = frames;
}
await sdk.stopAsync().catch((e) => console.log('stop', e.message));
await sdk.destroy();
