// Signal sources for Calm Summit.
//   LiveSignals — SmartSpectra SDK (Electron renderer entry): webcam → on-device vitals.
//   SimSignals  — keyboard-driven stand-in for development/testing; always labelled SIMULATED.
// Both expose the same `state` shape, which the game reads every frame.

import {
  SmartSpectraSDK, breathingMetrics, cardioMetrics, faceMetrics, ValidationCode, ProcessingStatus,
} from '@smartspectra/node-sdk/renderer';
import { decodeMetrics } from '@smartspectra/node-sdk/messages';

const HAPPY = 5;            // presage.smartspectra.ExpressionType.HAPPY
const TRACE_KEEP_S = 40;

const HINTS = {
  kNoFaceFound: 'Look at the camera — I can’t see a face',
  kMultipleFacesFound: 'One climber at a time, please',
  kFaceNotCentered: 'Centre your face in the frame',
  kFaceSizeOutOfRange: 'Adjust your distance from the camera',
  kTooDark: 'Too dark — add some light in front of you',
  kTooBright: 'Too bright — avoid strong light behind you',
  kChestNotVisible: 'Sit back a little so your shoulders show',
  kCameraTuning: 'Camera is adjusting…',
  kFrameRateTooLow: 'Camera frame rate is too low',
  kExcessiveMotion: 'Hold still for a moment',
  kFaceTooClose: 'Move back a little',
  kFaceTooFar: 'Move a little closer',
  kFaceTooHigh: 'Move down a little',
  kFaceTooLow: 'Move up a little',
  kFaceNotForward: 'Face the camera',
};
const CODE_NAME = Object.fromEntries(Object.entries(ValidationCode).map(([k, v]) => [v, k]));
const STATUS_NAME = Object.fromEntries(Object.entries(ProcessingStatus).map(([k, v]) => [v, k.slice(1)]));

const toNum = (x) => (x && typeof x === 'object' && typeof x.toNumber === 'function' ? x.toNumber() : Number(x));
const last = (arr) => (arr && arr.length ? arr[arr.length - 1] : null);

function blankState(simulated) {
  return {
    simulated,
    status: 'Starting',
    ready: false,               // face visible and well lit (validation OK)
    hint: 'Starting camera…',
    pulse: null, pulseConf: 0,  // bpm, 12 s average
    breathAvg: null, breathConf: 0, // breaths/min, 30 s average from the SDK
    rmssd: null, rmssdConf: 0,  // ms, 60 s window
    happy: 0,                   // 0–1 smile probability
    blink: false,
    trace: [],                  // chest-breathing waveform [{t (s), v}]
    metricsCount: 0,
    error: null,
  };
}

function pushTrace(state, t, v) {
  const tr = state.trace;
  if (tr.length && t <= tr[tr.length - 1].t) return;
  tr.push({ t, v });
  while (tr.length && tr[0].t < t - TRACE_KEEP_S) tr.shift();
}

export class LiveSignals {
  constructor() { this.state = blankState(false); this.sdk = null; }

  async start({ apiKey, onStream }) {
    const s = this.state;
    const sdk = (this.sdk = new SmartSpectraSDK({
      apiKey,
      requestedMetrics: [...breathingMetrics, ...cardioMetrics, ...faceMetrics],
      enableTelemetry: false,   // opt out of SDK telemetry (see Consent & Data section)
    }));

    sdk.on('streamAvailable', (stream) => { if (onStream) onStream(stream); });
    sdk.on('processingStatus', (st) => { s.status = STATUS_NAME[st] || String(st); });
    sdk.on('validationStatus', (code) => {
      const name = CODE_NAME[code];
      s.ready = code === ValidationCode.kOk;
      s.hint = s.ready ? '' : HINTS[name] || name || 'Adjusting…';
    });
    sdk.on('error', (code, message, retryable) => { s.error = { code, message, retryable }; });
    sdk.on('metrics', (buf) => {
      let m;
      try { m = decodeMetrics(buf); } catch { return; }
      s.metricsCount++;

      const p = last(m.cardio && m.cardio.pulseRate);
      if (p && p.value > 0) { s.pulse = p.value; s.pulseConf = p.confidence || 0; }
      const b = last(m.breathing && m.breathing.rate);
      if (b && b.value > 0 && b.confidence > 0) { s.breathAvg = b.value; s.breathConf = b.confidence; }
      const h = last(m.cardio && m.cardio.hrv);
      if (h && h.rmssd > 0 && h.confidence > 0) { s.rmssd = h.rmssd; s.rmssdConf = h.confidence; }

      for (const e of (m.breathing && m.breathing.upperTrace) || []) {
        const t = toNum(e.timestamp) / 1e6;   // SDK timestamps are microseconds
        if (Number.isFinite(t) && Number.isFinite(e.value)) pushTrace(s, t, e.value);
      }
      const ex = last(m.face && m.face.expression);
      if (ex && ex.scores) {
        const happy = ex.scores.find((sc) => sc.type === HAPPY);
        s.happy = happy ? happy.confidence / 100 : 0;
      }
      const bl = last(m.face && m.face.blinking);
      if (bl) s.blink = !!bl.detected;
    });

    await sdk.start();
  }

  async stop() {
    if (!this.sdk) return;
    const sdk = this.sdk; this.sdk = null;
    try { await sdk.stop(); } catch { /* already stopped */ }
    sdk.destroy();
  }
}

// ── Simulator ────────────────────────────────────────────────────────────────
// Hold SPACE to breathe in, release to breathe out. Hold S to smile.
// The simulated pulse rises when you "breathe" fast, like a stressed player.
export class SimSignals {
  constructor() {
    this.state = blankState(true);
    this.keys = { space: false, s: false };
    this.lung = 0; this.t0 = performance.now(); this.timer = null;
    this.pulse = 76; this.lastUp = null; this.periods = [];
  }

  async start() {
    const s = this.state;
    s.status = 'Running'; s.ready = true; s.hint = '';
    this.onKey = (e) => {
      const down = e.type === 'keydown';
      if (e.code === 'Space') { this.keys.space = down; e.preventDefault(); }
      if (e.code === 'KeyS') this.keys.s = down;
    };
    addEventListener('keydown', this.onKey);
    addEventListener('keyup', this.onKey);
    let wasIn = false;
    this.timer = setInterval(() => {
      const t = (performance.now() - this.t0) / 1000;
      const inhaling = this.keys.space;
      this.lung += (inhaling ? 1 - this.lung : -this.lung) * 0.08;
      pushTrace(s, t, this.lung + 0.02 * Math.sin(t * 7));
      if (inhaling && !wasIn) {
        if (this.lastUp != null) this.periods.push(t - this.lastUp);
        if (this.periods.length > 4) this.periods.shift();
        this.lastUp = t;
      }
      wasIn = inhaling;
      const rate = this.periods.length ? 60 / (this.periods.reduce((a, b) => a + b) / this.periods.length) : 12;
      const target = 72 + Math.max(0, rate - 6) * 1.4;
      this.pulse += (target - this.pulse) * 0.01 + (Math.random() - 0.5) * 0.15;
      s.pulse = this.pulse; s.pulseConf = 90;
      if (t > 30) { s.breathAvg = rate; s.breathConf = 80; }
      if (t > 60) { s.rmssd = 55 - Math.max(0, rate - 6) * 2.5; s.rmssdConf = 70; }
      s.happy += ((this.keys.s ? 0.95 : 0.02) - s.happy) * 0.25;
      s.metricsCount++;
    }, 1000 / 30);
  }

  async stop() {
    clearInterval(this.timer);
    removeEventListener('keydown', this.onKey);
    removeEventListener('keyup', this.onKey);
  }
}
