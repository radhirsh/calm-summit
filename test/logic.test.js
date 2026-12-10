import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pacer, breathRateFromTrace, medianPulse, calmScore, newGame, stepGame, summarize, SUMMIT_M, PACER_BPM,
} from '../src/game/logic.js';

// synthetic chest trace: sine at `bpm` with slow drift and noise
function trace(bpm, seconds, { fps = 15, drift = 0.5, noise = 0.05, seed = 1 } = {}) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5);
  const out = [];
  for (let i = 0; i < seconds * fps; i++) {
    const t = i / fps;
    out.push({ t, v: Math.sin((2 * Math.PI * bpm * t) / 60) + drift * (t / seconds) + noise * rnd() });
  }
  return out;
}

test('medianPulse ignores single noisy readings', () => {
  const r = [72, 61, 107, 74, 73, 113, 75].map((v, i) => ({ t: i, v }));
  assert.equal(medianPulse(r, 6), 74);
  assert.equal(medianPulse(r, 100), null);
  assert.equal(medianPulse([{ t: 5, v: 70 }, { t: 6, v: 80 }], 6), 75);
});

test('pacer: 6 bpm = 5 s inhale then 5 s exhale', () => {
  assert.equal(pacer(1).inhale, true);
  assert.equal(pacer(6).inhale, false);
  assert.ok(Math.abs(pacer(5).level - 1) < 1e-9);
  assert.ok(pacer(0).level < 1e-9);
});

test('breathRateFromTrace recovers the breathing rate within 10 %', () => {
  for (const bpm of [5, 6, 10, 15, 22]) {
    const r = breathRateFromTrace(trace(bpm, 40));
    assert.ok(r, `no rate for ${bpm}`);
    assert.ok(Math.abs(r.rate - bpm) / bpm < 0.1, `${bpm} bpm -> ${r.rate}`);
  }
});

test('breathRateFromTrace needs enough signal', () => {
  assert.equal(breathRateFromTrace([]), null);
  assert.equal(breathRateFromTrace(trace(6, 5)), null);              // < 8 s
  assert.equal(breathRateFromTrace(trace(6, 30).map((s) => ({ ...s, v: 1 }))), null); // flat
});

test('calmScore: pacer breathing at baseline pulse is fully calm', () => {
  assert.equal(calmScore({ breathRate: PACER_BPM, pulse: 70, baselinePulse: 70 }), 100);
  assert.equal(calmScore({}), null);
  const tense = calmScore({ breathRate: 16, pulse: 88, baselinePulse: 70 });
  assert.ok(tense < 20, `tense = ${tense}`);
  // pulse alone still produces a score (breathing window not ready yet)
  assert.equal(calmScore({ pulse: 68, baselinePulse: 70 }), 100);
  // HRV above baseline adds a capped bonus
  assert.equal(calmScore({ breathRate: 8, rmssd: 60, baselineRmssd: 40 }),
    calmScore({ breathRate: 8 }) + 10);
});

test('stepGame: no signal means the climber waits', () => {
  const g = newGame();
  stepGame(g, { calm: null }, 10);
  assert.equal(g.altitude, 0);
  assert.equal(g.waiting, true);
});

test('stepGame: a calm player reaches every camp and the summit', () => {
  const g = newGame();
  const names = [];
  for (let i = 0; i < 4000 && !g.done; i++) {
    for (const e of stepGame(g, { calm: 95, happy: 0.2, pulseDelta: 0 }, 0.1)) names.push(e.name || e.type);
  }
  assert.deepEqual(names, ['Camp I', 'Camp II', 'Camp III', 'Summit', 'summit']);
  assert.equal(g.altitude, SUMMIT_M);
  assert.ok(g.elapsed > 150 && g.elapsed < 400, `took ${g.elapsed}s`);
});

test('stepGame: raised pulse brings wind that slows the climb; smiling clears fog', () => {
  const calm = newGame(), windy = newGame();
  for (let i = 0; i < 300; i++) {
    stepGame(calm, { calm: 80, pulseDelta: 0 }, 0.1);
    stepGame(windy, { calm: 80, pulseDelta: 20 }, 0.1);
  }
  assert.ok(windy.wind === 1 && windy.altitude < calm.altitude * 0.6);
  const g = newGame();
  stepGame(g, { calm: 60, happy: 1 }, 1);
  assert.equal(g.fog, 0);
  assert.ok(g.fogCleared > 0.2);
});

test('summarize compares the first and last 30 seconds', () => {
  const history = [];
  for (let t = 0; t < 120; t++) history.push({ t, calm: t < 60 ? 50 : 90, pulse: 80 - t / 10, breath: 12 - t / 20, rmssd: null });
  const s = summarize(history, { elapsed: 120, altitude: 2500, done: false, fogCleared: 0.5 });
  assert.equal(s.calmPct, 50);
  assert.ok(s.pulse.start > s.pulse.end);
  assert.equal(s.rmssd.start, null);
  // HRV that only starts at 60 s still gets a start/end comparison
  const late = history.map((h) => ({ ...h, rmssd: h.t >= 60 ? 40 + (h.t - 60) / 4 : null }));
  const s2 = summarize(late, null);
  assert.ok(s2.rmssd.start < s2.rmssd.end, JSON.stringify(s2.rmssd));
  assert.equal(s.fogCleared, 50);
});
