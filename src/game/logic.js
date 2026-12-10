// Calm Summit — pure game logic. No DOM, no SDK: everything here is unit-tested
// with `node --test` and shared by the live game and the simulator.

export const SUMMIT_M = 6000;
export const PACER_BPM = 6;            // target: 6 breaths/min (5 s in, 5 s out)
export const MAX_CLIMB_MPS = 32;       // perfectly calm climber
export const CAMPS = [
  { name: 'Base Camp', alt: 0 },
  { name: 'Camp I', alt: 1500 },
  { name: 'Camp II', alt: 3000 },
  { name: 'Camp III', alt: 4500 },
  { name: 'Summit', alt: SUMMIT_M },
];

export const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * Robust pulse: median of recent readings. Camera pulse in dim light can jump
 * 60 → 110 → 75 bpm between readings; a median ignores single outliers.
 * readings: [{ t: seconds, v: bpm }] — returns null when there are none in the window.
 */
export function medianPulse(readings, now, windowS = 10) {
  const xs = readings.filter((r) => r.t >= now - windowS).map((r) => r.v).sort((a, b) => a - b);
  if (!xs.length) return null;
  const m = xs.length >> 1;
  return xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2;
}

/** Pacer phase for time t (s): 0..1 inhale (rising), then exhale. */
export function pacer(t, bpm = PACER_BPM) {
  const period = 60 / bpm;
  const p = (t % period) / period;               // 0..1 over one breath
  const inhale = p < 0.5;
  const level = 0.5 - 0.5 * Math.cos(2 * Math.PI * p); // 0 → 1 → 0
  return { inhale, level, secondsLeft: (inhale ? 0.5 - p : 1 - p) * period };
}

/**
 * Real-time breathing rate from the SDK's chest-breathing waveform.
 * The SDK's own breathing *rate* is a 30-second average; the waveform arrives
 * continuously, so counting its cycles gives feedback within a breath or two.
 *
 * samples: [{ t: seconds, v: number }] in time order.
 * Returns { rate, cycles } or null when there is not enough signal yet.
 */
export function breathRateFromTrace(samples, windowS = 24) {
  if (!samples || samples.length < 10) return null;
  const tEnd = samples[samples.length - 1].t;
  const win = samples.filter((s) => s.t >= tEnd - windowS);
  if (win.length < 10 || win[win.length - 1].t - win[0].t < 8) return null;

  // 1) remove slow drift: subtract a ~8 s centred moving average
  // 2) light smoothing: ~0.6 s moving average
  const avgAround = (arr, i, half, key = 'v') => {
    const t0 = arr[i].t - half, t1 = arr[i].t + half;
    let sum = 0, n = 0;
    for (let j = i; j >= 0 && arr[j].t >= t0; j--) { sum += arr[j][key]; n++; }
    for (let j = i + 1; j < arr.length && arr[j].t <= t1; j++) { sum += arr[j][key]; n++; }
    return sum / n;
  };
  const hp = win.map((s, i) => ({ t: s.t, v: s.v - avgAround(win, i, 4) }));
  const sm = hp.map((s, i) => ({ t: s.t, v: avgAround(hp, i, 0.3) }));

  const sd = Math.sqrt(mean(sm.map((s) => s.v * s.v)));
  if (!(sd > 0)) return null;
  const h = 0.3 * sd;                             // hysteresis band

  // count upward crossings (exhale→inhale) with hysteresis
  const ups = [];
  let state = sm[0].v > 0 ? 'high' : 'low';
  for (const s of sm) {
    if (state === 'low' && s.v > h) { state = 'high'; ups.push(s.t); }
    else if (state === 'high' && s.v < -h) { state = 'low'; }
  }
  if (ups.length < 2) return null;
  const period = (ups[ups.length - 1] - ups[0]) / (ups.length - 1);
  if (period < 1.2 || period > 20) return null;   // 3–50 breaths/min only
  return { rate: 60 / period, cycles: ups.length - 1 };
}

/**
 * Calm score 0–100 from whatever signals are available right now.
 * Breathing close to the pacer counts most; pulse that stays at or below the
 * player's own baseline counts next; HRV rising above baseline is a bonus.
 * Returns null when no signal is available yet (the climber waits).
 */
export function calmScore({ breathRate, pulse, baselinePulse, rmssd, baselineRmssd } = {}) {
  const parts = [];
  if (Number.isFinite(breathRate)) {
    parts.push({ w: 0.65, s: clamp(1 - Math.abs(breathRate - PACER_BPM) / 8) });
  }
  if (Number.isFinite(pulse) && Number.isFinite(baselinePulse)) {
    const d = pulse - baselinePulse;
    parts.push({ w: 0.35, s: clamp(1 - Math.max(0, d - 2) / 12) });
  }
  if (!parts.length) return null;
  const w = parts.reduce((a, p) => a + p.w, 0);
  let score = parts.reduce((a, p) => a + p.w * p.s, 0) / w;
  if (Number.isFinite(rmssd) && Number.isFinite(baselineRmssd) && baselineRmssd > 0) {
    score += clamp((rmssd / baselineRmssd - 1) * 0.5, 0, 0.1);
  }
  return Math.round(100 * clamp(score));
}

export function newGame() {
  return {
    altitude: 0, fog: 0.25, wind: 0, climbRate: 0, elapsed: 0,
    campIndex: 0, calmSeconds: 0, fogCleared: 0, waiting: true, done: false,
  };
}

/**
 * Advance the game by dt seconds.
 * input: { calm: 0–100|null, happy: 0–1, pulseDelta: bpm above baseline|null }
 * Returns a list of events, e.g. [{ type: 'camp', name: 'Camp I' }].
 */
export function stepGame(g, input, dt) {
  const events = [];
  if (g.done) return events;
  g.elapsed += dt;
  const { calm = null, happy = 0, pulseDelta = null } = input || {};

  g.waiting = calm == null;
  g.wind = Number.isFinite(pulseDelta) ? clamp((pulseDelta - 6) / 14) : 0;

  // Fog creeps in when you're tense; a real smile blows it away.
  const fogBefore = g.fog;
  g.fog = clamp(g.fog + dt * 0.015 * (1 - (calm ?? 50) / 100) - dt * 0.35 * clamp(happy));
  if (fogBefore - g.fog > 0) g.fogCleared += fogBefore - g.fog;

  if (calm == null) { g.climbRate = 0; return events; }
  if (calm >= 70) g.calmSeconds += dt;

  g.climbRate = MAX_CLIMB_MPS * smoothstep(35, 90, calm) * (1 - 0.6 * g.wind) * (1 - 0.5 * g.fog);
  g.altitude = Math.min(SUMMIT_M, g.altitude + g.climbRate * dt);

  while (g.campIndex + 1 < CAMPS.length && g.altitude >= CAMPS[g.campIndex + 1].alt) {
    g.campIndex++;
    events.push({ type: 'camp', name: CAMPS[g.campIndex].name, alt: CAMPS[g.campIndex].alt });
  }
  if (g.altitude >= SUMMIT_M) { g.done = true; events.push({ type: 'summit' }); }
  return events;
}

/**
 * Session summary from 1-second history samples
 * [{ t, alt, calm, pulse, breath, rmssd }]. Compares the first and last 30 s.
 */
export function summarize(history, g) {
  const pick = (key, from, to) => {
    const xs = history.filter((h) => h.t >= from && h.t < to && Number.isFinite(h[key])).map((h) => h[key]);
    return xs.length ? mean(xs) : null;
  };
  const tEnd = history.length ? history[history.length - 1].t : 0;
  // HRV needs ~60 s before its first value, so "start" means the first 30 s that have data.
  const firstT = (k) => { const h = history.find((x) => Number.isFinite(x[k])); return h ? h.t : null; };
  const first = (k) => { const t0 = firstT(k); return t0 == null ? null : pick(k, t0, t0 + 30); };
  const last = (k) => { const t0 = firstT(k); return t0 == null || tEnd - t0 < 45 ? null : pick(k, Math.max(t0 + 30, tEnd - 30), tEnd + 1); };
  const calms = history.map((h) => h.calm).filter(Number.isFinite);
  return {
    seconds: Math.round(g ? g.elapsed : tEnd),
    altitude: Math.round(g ? g.altitude : 0),
    summit: !!(g && g.done),
    calmPct: calms.length ? Math.round((100 * calms.filter((c) => c >= 70).length) / calms.length) : null,
    avgCalm: calms.length ? Math.round(mean(calms)) : null,
    pulse: { start: first('pulse'), end: last('pulse') },
    breath: { start: first('breath'), end: last('breath') },
    rmssd: { start: first('rmssd'), end: last('rmssd') },
    fogCleared: g ? Math.round(g.fogCleared * 100) : 0,
  };
}
