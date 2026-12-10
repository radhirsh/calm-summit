// Calm Summit — game controller: consent → calibration → climb → summary.
import { SmartSpectraErrorCode } from '@smartspectra/node-sdk/renderer';
import {
  CAMPS, SUMMIT_M, pacer, breathRateFromTrace, medianPulse, calmScore, newGame, stepGame, summarize, clamp,
} from '../game/logic.js';
import { LiveSignals, SimSignals } from './signals.js';
import { drawScene, drawPacer, drawSparks } from './scene.js';

const $ = (id) => document.getElementById(id);
const show = (el, on = true) => el.classList.toggle('hidden', !on);
const fmt = (x, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : '–');
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const ERR_NAME = Object.fromEntries(Object.entries(SmartSpectraErrorCode).map(([k, v]) => [v, k]));

const BASELINE_SAMPLES = 15;   // seconds of fresh pulse readings averaged into the resting baseline
const cfg = { apiKey: '' };

// ── canvases ────────────────────────────────────────────────────────────────
const scene = $('scene'), sctx = scene.getContext('2d');
const pacerCv = $('pacer'), pctx = pacerCv.getContext('2d');
function fit() {
  const dpr = devicePixelRatio || 1;
  scene.width = innerWidth * dpr; scene.height = innerHeight * dpr;
  sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  pacerCv.width = 300 * dpr; pacerCv.height = 262 * dpr;
  pctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener('resize', fit);
fit();

// idle backdrop behind the menus
let idleT = 0;
const sceneWidth = () => innerWidth - (isPlaying() ? 376 : 0);
(function idle(ts) {
  if (!isPlaying()) {
    idleT = ts / 1000;
    drawScene(sctx, innerWidth, innerHeight, { altitude: 2600, fog: 0.15, wind: 0.1, time: idleT, climbRate: 0 });
  }
  requestAnimationFrame(idle);
})(0);

// altitude bar camp ticks
$('alt-camps').innerHTML = CAMPS.slice(1, -1).map((c) => `<span style="left:${(100 * c.alt) / SUMMIT_M}%"></span>`).join('');

// ── sound: soft chime on camps, wind noise that follows your pulse ───────────
const audio = { ctx: null, wind: null };
function audioInit() {
  if (audio.ctx) return;
  const ac = (audio.ctx = new AudioContext());
  const len = ac.sampleRate * 2, buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
  const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
  const gain = ac.createGain(); gain.gain.value = 0;
  src.connect(lp).connect(gain).connect(ac.destination); src.start();
  audio.wind = gain;
}
function chime(big = false) {
  if (!audio.ctx) return;
  const ac = audio.ctx, now = ac.currentTime;
  (big ? [523, 659, 784, 1047] : [659, 988]).forEach((f, i) => {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0, now + i * 0.12);
    g.gain.linearRampToValueAtTime(0.12, now + i * 0.12 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.12 + 1.6);
    o.connect(g).connect(ac.destination); o.start(now + i * 0.12); o.stop(now + i * 0.12 + 1.7);
  });
}

function toast(text, ms = 2600) {
  const t = $('toast');
  t.textContent = text; t.classList.add('show');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.remove('show'), ms);
}

// ── session state ───────────────────────────────────────────────────────────
let signals = null, mode = 'live', phase = 'consent';
let baselinePulse = null, baselineRmssd = null;
let game = null, history = [], raf = 0;
function isPlaying() { return phase === 'play'; }

function setPhase(p) {
  phase = p;
  show($('screen-consent'), p === 'consent');
  show($('screen-calibrate'), p === 'calibrate');
  show($('screen-summary'), p === 'summary');
  for (const id of ['hud-top', 'hud-side', 'pacer']) show($(id), p === 'play');
}

// camera preview: small RGBA frames from the main process, drawn into both preview canvases
function showPreview(frame) {
  for (const id of ['cal-cam', 'cam']) {
    const cv = $(id), c = cv.getContext('2d');
    if (!frame) { c.clearRect(0, 0, cv.width, cv.height); continue; }
    if (cv.width !== frame.w) { cv.width = frame.w; cv.height = frame.h; }
    c.putImageData(new ImageData(frame.rgba, frame.w, frame.h), 0, 0);
    if (id === 'cal-cam') drawFramingGuide(c, cv.width, cv.height, signals && signals.state.ready);
  }
}

// head-and-shoulders outline: where to sit so the SDK sees both face and chest
function drawFramingGuide(c, w, h, ok) {
  c.save();
  c.strokeStyle = ok ? 'rgba(94,234,212,0.95)' : 'rgba(255,255,255,0.75)';
  c.lineWidth = 2; c.setLineDash([6, 5]);
  c.beginPath(); c.ellipse(w / 2, h * 0.4, w * 0.11, h * 0.24, 0, 0, Math.PI * 2); c.stroke();
  c.beginPath();
  c.moveTo(w * 0.2, h); c.quadraticCurveTo(w * 0.24, h * 0.72, w * 0.42, h * 0.68);
  c.moveTo(w * 0.8, h); c.quadraticCurveTo(w * 0.76, h * 0.72, w * 0.58, h * 0.68);
  c.stroke();
  c.restore();
}

function signalProblem(s) {
  if (s.error) {
    const name = ERR_NAME[s.error.code] || s.error.code;
    if (s.error.code === SmartSpectraErrorCode.kAuthenticationFailed) return 'The API key was rejected — check SMARTSPECTRA_API_KEY in .env';
    if (s.error.code === SmartSpectraErrorCode.kCreditExhausted) return 'Your Presage credits are used up for now';
    return `SDK error ${name}: ${s.error.message}`;
  }
  return s.hint;
}

// ── consent screen ──────────────────────────────────────────────────────────
$('agree').addEventListener('change', () => { $('btn-live').disabled = !($('agree').checked && cfg.apiKey); });
$('btn-live').addEventListener('click', () => begin('live'));
$('btn-sim').addEventListener('click', () => begin('sim'));
$('btn-cancel').addEventListener('click', () => quit('consent'));
$('btn-home').addEventListener('click', () => setPhase('consent'));
$('btn-again').addEventListener('click', () => begin(mode));
$('btn-end').addEventListener('click', () => finish());
addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (phase === 'play') finish(); else if (phase === 'calibrate') quit('consent'); } });

async function begin(m) {
  mode = m;
  audioInit();
  baselinePulse = null; baselineRmssd = null;
  signals = m === 'live' ? new LiveSignals() : new SimSignals();
  show($('sim-badge'), m === 'sim'); show($('live-badge'), m === 'live'); show($('sim-help'), m === 'sim'); show($('cal-off'), m === 'sim');
  setPhase('calibrate');
  $('cal-text').textContent = m === 'live'
    ? 'Sit comfortably, face the camera, and breathe normally.'
    : 'Simulated mode: tap Space slowly to "breathe". No camera is used.';
  try {
    await signals.start({ onPreview: showPreview });
  } catch (err) {
    $('cal-hint').textContent = `Could not start the camera pipeline: ${err.message || err}`;
    return;
  }
  calibrate();
}

// Calibration waits only for a clear view and a breathing signal (usually 10–15 s).
// The resting pulse can take longer to appear, so it is measured during the first part of the climb.
const READY_SECONDS = 6, TRACE_SECONDS = 8;
const traceSpan = (tr) => (tr.length > 1 ? tr[tr.length - 1].t - tr[0].t : 0);

function calibrate() {
  const s = signals.state;
  const t0 = performance.now();
  let readyFor = 0, prev = t0;
  show($('btn-skip'), false);
  $('btn-skip').onclick = () => { clearInterval(timer); startClimb(); };
  const timer = setInterval(() => {
    if (phase !== 'calibrate') { clearInterval(timer); return; }
    const now = performance.now(), dt = (now - prev) / 1000; prev = now;
    const el = (now - t0) / 1000;
    if (s.ready) readyFor += dt;
    const span = Math.min(traceSpan(s.trace), TRACE_SECONDS);
    $('cal-hint').textContent = signalProblem(s) || '';
    if (el > 30) show($('btn-skip'), true);
    $('cal-fill').style.width = `${100 * (0.5 * Math.min(1, readyFor / READY_SECONDS) + 0.5 * (span / TRACE_SECONDS))}%`;
    if (mode === 'live') {
      $('cal-text').textContent = !s.ready && readyFor === 0
        ? 'Sit back so your head and shoulders fit the outline, with light in front of you.'
        : span < TRACE_SECONDS ? 'Good, hold still. Reading your breathing…' : 'Almost there…';
    }
    if (readyFor >= READY_SECONDS && span >= TRACE_SECONDS) { clearInterval(timer); startClimb(); }
  }, 250);
}

// ── the climb ───────────────────────────────────────────────────────────────
function startClimb() {
  game = newGame(); history = [];
  setPhase('play');
  toast('Breathe with the circle');
  const baseSamples = [];   // resting pulse, measured in the first part of the climb
  const pulseReadings = []; // fresh readings, 1 per second, for the median
  const s = signals.state;
  let prev = performance.now(), t = 0, lastHist = -1, lastHud = 0, lastBreath = 0;
  let breathNow = null, calmS = null, happyS = 0, summitAt = null, lastBase = 0;

  cancelAnimationFrame(raf);
  const frame = (ts) => {
    if (phase !== 'play') return;
    const dt = Math.min(0.1, (ts - prev) / 1000); prev = ts; t += dt;

    if (t - lastBreath > 0.5) {
      lastBreath = t;
      const r = breathRateFromTrace(s.trace);
      breathNow = r ? r.rate : null;
    }
    if (baselineRmssd == null && Number.isFinite(s.rmssd)) baselineRmssd = s.rmssd;
    // a pulse reading counts only while it keeps updating
    const pulseFresh = Number.isFinite(s.pulse) && performance.now() - s.pulseAt < 8000;
    if (pulseFresh && (!pulseReadings.length || t - pulseReadings[pulseReadings.length - 1].t >= 1)) {
      pulseReadings.push({ t, v: s.pulse });
      while (pulseReadings.length > 30) pulseReadings.shift();
    }
    const pulse = pulseFresh ? medianPulse(pulseReadings, t) : null;
    if (baselinePulse == null && pulseFresh && s.ready && t - lastBase >= 1) {
      lastBase = t; baseSamples.push(pulse);
      if (baseSamples.length >= BASELINE_SAMPLES) {
        baselinePulse = baseSamples.reduce((a, b) => a + b) / baseSamples.length;
        toast(`❤️ Resting pulse set: ${Math.round(baselinePulse)} bpm`);
      }
    }

    const present = s.ready && !s.error;
    const breath = breathNow ?? s.breathAvg;
    const raw = present ? calmScore({ breathRate: breath, pulse, baselinePulse, rmssd: s.rmssd, baselineRmssd }) : null;
    calmS = raw == null ? null : calmS == null ? raw : calmS + (raw - calmS) * Math.min(1, dt / 1.5);
    happyS += ((present ? s.happy : 0) - happyS) * Math.min(1, dt / 0.4);
    const pulseDelta = Number.isFinite(pulse) && Number.isFinite(baselinePulse) ? pulse - baselinePulse : null;

    for (const e of stepGame(game, { calm: calmS, happy: happyS > 0.5 ? happyS : 0, pulseDelta }, dt)) {
      if (e.type === 'camp' && e.name !== 'Summit') { toast(`⛺ ${e.name} reached · ${e.alt.toLocaleString()} m`); chime(); }
      if (e.type === 'summit') { toast('🏔️ Summit! You climbed it with your breath.', 4000); chime(true); summitAt = t; }
    }
    if (summitAt != null && t - summitAt > 4.5) { finish(); return; }

    if (Math.floor(t) !== lastHist) {
      lastHist = Math.floor(t);
      history.push({ t: lastHist, alt: game.altitude, calm: calmS == null ? null : calmS, pulse, breath, rmssd: s.rmssd });
    }

    const w = sceneWidth(), h = innerHeight;
    sctx.save();
    drawScene(sctx, innerWidth, h, { layoutW: w, altitude: game.altitude, fog: game.fog, wind: game.wind, time: t, climbRate: game.climbRate, done: game.done });
    sctx.restore();
    drawPacer(pctx, 300, 262, { pace: pacer(t), trace: s.trace, now: t, breathNow: breath, simulated: s.simulated });
    if (audio.wind) audio.wind.gain.value = 0.015 + 0.09 * game.wind;

    if (ts - lastHud > 100) { lastHud = ts; hud(s, breath, calmS, pulseDelta, pulseFresh, baseSamples.length, pulse); }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
}

function hud(s, breath, calm, pulseDelta, pulseFresh, baseN, pulse) {
  $('alt-num').textContent = Math.round(game.altitude).toLocaleString();
  $('alt-fill').style.width = `${(100 * game.altitude) / SUMMIT_M}%`;
  $('cam-hint').textContent = signalProblem(s) || '';
  $('calm-num').textContent = calm == null ? '–' : Math.round(calm);
  $('calm-fill').style.width = `${calm ?? 0}%`;
  $('climb-state').textContent = game.waiting
    ? (s.ready ? 'Reading your breathing…' : 'The climber waits until it can see you')
    : game.wind > 0.4 ? `Gusty — pulse ${fmt(pulseDelta)} above baseline. Slow your breath.`
      : game.fog > 0.5 ? 'Thick fog — a smile will clear it'
        : `Climbing ${fmt(game.climbRate, 0)} m/s`;
  $('v-pulse').textContent = fmt(pulse ?? s.pulse);
  $('v-pulse').style.opacity = pulseFresh ? 1 : 0.45;
  $('s-pulse').textContent = !Number.isFinite(s.pulse) ? 'reading… (~20–60 s)'
    : !pulseFresh ? 'waiting for a fresh reading'
      : Number.isFinite(baselinePulse) ? `bpm · baseline ${Math.round(baselinePulse)}`
        : `measuring resting pulse ${baseN}/${BASELINE_SAMPLES}`;
  $('v-breath').textContent = fmt(breath, 1);
  $('v-hrv').textContent = fmt(s.rmssd);
  $('s-hrv').textContent = Number.isFinite(s.rmssd) ? 'RMSSD ms · 60 s' : 'needs ~60 s of data';
  $('v-smile').textContent = `${Math.round(100 * clamp(s.happy))}%`;
}

async function finish() {
  if (phase !== 'play') return;
  cancelAnimationFrame(raf);
  if (audio.wind) audio.wind.gain.value = 0;
  const sum = summarize(history, game);
  await quit('summary');
  renderSummary(sum);
}

async function quit(next) {
  setPhase(next);
  if (signals) { const s = signals; signals = null; await s.stop(); }
  showPreview(null);
}

function renderSummary(s) {
  $('sum-eyebrow').textContent = mode === 'sim' ? 'Expedition report · simulated signals' : 'Expedition report';
  $('sum-title').textContent = s.summit ? `🏔️ Summit reached in ${mmss(s.seconds)}` : `You reached ${s.altitude.toLocaleString()} m`;
  const arrow = (a, b, d = 0, unit = '') => (Number.isFinite(a) && Number.isFinite(b) ? `${a.toFixed(d)} → ${b.toFixed(d)}${unit}` : '–');
  const stat = (k, v, sub = '') => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`;
  $('sum-stats').innerHTML = [
    stat('Altitude', `${s.altitude.toLocaleString()} m`, `of ${SUMMIT_M.toLocaleString()} m`),
    stat('Time', mmss(s.seconds), s.summit ? 'to the summit' : 'on the mountain'),
    stat('Calm time', s.calmPct == null ? '–' : `${s.calmPct}%`, `avg calm ${s.avgCalm ?? '–'}`),
    stat('Fog cleared', `${s.fogCleared}%`, 'by smiling'),
    stat('Pulse', arrow(s.pulse.start, s.pulse.end), 'bpm · first vs last 30 s'),
    stat('Breathing', arrow(s.breath.start, s.breath.end, 1), '/min · first vs last 30 s'),
    stat('HRV (RMSSD)', arrow(s.rmssd.start, s.rmssd.end), 'ms · first vs last 30 s'),
    stat('Baseline', Number.isFinite(baselinePulse) ? `${Math.round(baselinePulse)} bpm` : '–', 'resting pulse, first 15 s of readings'),
  ].join('');
  const cv = $('sparks'), c = cv.getContext('2d');
  drawSparks(c, cv.width, cv.height, history);
}

// read-only snapshot for automated tests (no vitals history, no video)
window.__calmDebug = () => {
  const s = signals && signals.state;
  return s ? { status: s.status, ready: s.ready, hint: s.hint, fps: s.fps, camera: s.camera, metrics: s.metricsCount,
    pulse: s.pulse, breathAvg: s.breathAvg, rmssd: s.rmssd, trace: s.trace.length, error: s.error } : null;
};

// ── boot ────────────────────────────────────────────────────────────────────
(async () => {
  try { Object.assign(cfg, await window.calmSummit.config()); } catch { /* running outside Electron */ }
  show($('key-note'), !cfg.apiKey);
  $('btn-live').disabled = true;
  setPhase('consent');
  if (cfg.autostart === 'sim') begin('sim');
})();
