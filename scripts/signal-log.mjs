// Logs what the SmartSpectra SDK actually delivers, every 5 s, using native camera capture.
// Usage: node scripts/signal-log.mjs [seconds=120]
// Prints counts and the latest value/confidence/stable flag for pulse, breathing, HRV and smile.
import fs from 'node:fs';
import {
  SmartSpectraSDK, CameraSelection, breathingMetrics, cardioMetrics, faceMetrics, decodeMetrics, ValidationCode,
} from '@smartspectra/node-sdk';

const seconds = Number(process.argv[2] || 120);
const key = (process.env.SMARTSPECTRA_API_KEY || (fs.readFileSync('.env', 'utf8').match(/SMARTSPECTRA_API_KEY=(.*)/) || [])[1] || '').trim();
const VC = Object.fromEntries(Object.entries(ValidationCode).map(([k, v]) => [v, k.slice(1)]));
const num = (x) => (x && typeof x === 'object' && x.toNumber ? x.toNumber() : Number(x));

const sdk = new SmartSpectraSDK({ apiKey: key, requestedMetrics: [...breathingMetrics, ...cardioMetrics, ...faceMetrics], enableTelemetry: false });
const w = { frames: 0, msgs: 0, pulseN: 0, breathN: 0, hrvN: 0, traceN: 0, val: {} };
let pulse = null, breath = null, hrv = null, happy = null, pulseVals = new Set();
sdk.on('frameSentThrough', () => w.frames++);
sdk.on('validationStatus', (c) => { const n = VC[c] || c; w.val[n] = (w.val[n] || 0) + 1; });
sdk.on('error', (c, m) => console.log('ERROR', c, m));
sdk.on('metrics', (buf) => {
  w.msgs++;
  const m = decodeMetrics(buf);
  for (const p of m.cardio?.pulseRate || []) { w.pulseN++; pulse = p; pulseVals.add(p.value.toFixed(1)); }
  for (const b of m.breathing?.rate || []) { w.breathN++; breath = b; }
  for (const h of m.cardio?.hrv || []) { w.hrvN++; hrv = h; }
  w.traceN += (m.breathing?.upperTrace || []).length;
  const ex = m.face?.expression?.at(-1);
  if (ex) happy = (ex.scores || []).find((s) => s.type === 5)?.confidence ?? 0;
});
sdk.useCamera(CameraSelection.byId(SmartSpectraSDK.availableCameras()[0].id), { width: 1280, height: 720, fps: 30 });
sdk.start();

const fmt = (x) => (x ? `${x.value?.toFixed(1)} conf=${x.confidence?.toFixed?.(0)} stable=${x.stable} ts=${(num(x.timestamp) / 1e6).toFixed(1)}s` : '–');
for (let t = 5; t <= seconds; t += 5) {
  await new Promise((r) => setTimeout(r, 5000));
  const val = Object.entries(w.val).map(([k, v]) => `${k}:${v}`).join(',');
  console.log(`t+${t}s fps=${(w.frames / 5).toFixed(0)} msgs=${w.msgs} | pulse n=${w.pulseN} ${fmt(pulse)} distinct=${pulseVals.size} | breath n=${w.breathN} ${fmt(breath)} | hrv n=${w.hrvN} ${hrv ? `rmssd=${hrv.rmssd?.toFixed(0)} conf=${hrv.confidence?.toFixed(0)}` : '–'} | trace +${w.traceN} | smile=${happy} | ${val}`);
  Object.assign(w, { frames: 0, msgs: 0, pulseN: 0, breathN: 0, hrvN: 0, traceN: 0, val: {} });
}
await sdk.stopAsync().catch(() => {});
await sdk.destroy();
