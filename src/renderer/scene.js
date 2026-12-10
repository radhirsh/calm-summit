// Calm Summit — canvas renderer. Pure drawing: reads a `view` object, owns no game state.
import { CAMPS, SUMMIT_M, clamp } from '../game/logic.js';

const lerp = (a, b, t) => a + (b - a) * t;
const mix = (c1, c2, t) => `rgb(${c1.map((v, i) => Math.round(lerp(v, c2[i], t))).join(',')})`;

// sky keyframes by progress 0→1: night, pre-dawn, sunrise, golden summit
const SKY = [
  { p: 0.0, top: [8, 12, 34], bottom: [34, 40, 82] },
  { p: 0.35, top: [20, 26, 70], bottom: [120, 82, 120] },
  { p: 0.7, top: [44, 70, 140], bottom: [246, 160, 120] },
  { p: 1.0, top: [70, 120, 200], bottom: [255, 214, 150] },
];
function skyAt(p) {
  for (let i = 1; i < SKY.length; i++) {
    if (p <= SKY[i].p) {
      const a = SKY[i - 1], b = SKY[i], t = (p - a.p) / (b.p - a.p);
      return { top: mix(a.top, b.top, t), bottom: mix(a.bottom, b.bottom, t) };
    }
  }
  return { top: mix(SKY[3].top, SKY[3].top, 0), bottom: mix(SKY[3].bottom, SKY[3].bottom, 0) };
}

// deterministic ridge line
function ridge(x, seed, rough) {
  return Math.sin(x * 0.004 + seed) * 0.5 + Math.sin(x * 0.011 + seed * 2.1) * 0.25 * rough
    + Math.sin(x * 0.027 + seed * 3.7) * 0.12 * rough;
}

const stars = Array.from({ length: 140 }, (_, i) => ({
  x: (Math.sin(i * 91.7) * 0.5 + 0.5), y: (Math.sin(i * 37.3) * 0.5 + 0.5) * 0.6, r: 0.6 + (i % 3) * 0.5, tw: i * 1.3,
}));
const flakes = Array.from({ length: 220 }, (_, i) => ({
  x: Math.random(), y: Math.random(), s: 0.4 + Math.random(), r: 0.6 + Math.random() * 1.6, k: i,
}));

/** Trail: zig-zag path from base (left-bottom) to peak; returns points in canvas px. */
function trailPoints(w, h, peak) {
  const base = { x: w * 0.18, y: h * 0.9 };
  const pts = [];
  const turns = 9;
  for (let i = 0; i <= 120; i++) {
    const t = i / 120;
    const y = lerp(base.y, peak.y + 18, t);
    // mountain width at this height narrows toward the peak
    const halfW = lerp(w * 0.33, 10, Math.pow(t, 0.9));
    const zig = Math.sin(t * Math.PI * turns) * halfW * 0.55;
    const x = lerp(base.x, peak.x, Math.pow(t, 0.7)) + zig * (1 - t * 0.6);
    pts.push({ x, y, t });
  }
  // cumulative length for constant-speed travel
  let L = 0;
  pts[0].L = 0;
  for (let i = 1; i < pts.length; i++) {
    L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    pts[i].L = L;
  }
  return { pts, L };
}
function pointAt(trail, frac) {
  const target = clamp(frac) * trail.L;
  const p = trail.pts;
  for (let i = 1; i < p.length; i++) {
    if (p[i].L >= target) {
      const t = (target - p[i - 1].L) / (p[i].L - p[i - 1].L || 1);
      return { x: lerp(p[i - 1].x, p[i].x, t), y: lerp(p[i - 1].y, p[i].y, t), dir: Math.sign(p[i].x - p[i - 1].x) || 1 };
    }
  }
  return { ...p[p.length - 1], dir: 1 };
}

export function drawScene(ctx, w, h, v) {
  const prog = v.altitude / SUMMIT_M;
  const t = v.time;
  const lw = v.layoutW || w;   // width of the visible play area (side panel excluded)

  // sky
  const sky = skyAt(prog);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, sky.top);
  g.addColorStop(1, sky.bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // stars fade out as the sun rises
  const starA = clamp(1 - prog * 1.6);
  if (starA > 0) {
    for (const s of stars) {
      ctx.globalAlpha = starA * (0.55 + 0.45 * Math.sin(t * 1.5 + s.tw));
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(s.x * w, s.y * h, s.r, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // sun rises behind the peak with progress
  const sunY = lerp(h * 0.95, h * 0.16, smooth(prog));
  const sunX = lw * 0.62;
  const sg = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, h * 0.5);
  sg.addColorStop(0, `rgba(255,236,190,${0.85 * clamp(prog * 2)})`);
  sg.addColorStop(0.12, `rgba(255,200,140,${0.45 * clamp(prog * 2)})`);
  sg.addColorStop(1, 'rgba(255,180,120,0)');
  ctx.fillStyle = sg;
  ctx.fillRect(0, 0, w, h);

  // far ranges (parallax drift)
  const ranges = [
    { y: 0.55, amp: 0.12, seed: 1.3, col: [40, 50, 100], a: 0.55, sp: 4 },
    { y: 0.65, amp: 0.10, seed: 4.1, col: [30, 38, 80], a: 0.75, sp: 8 },
  ];
  for (const r of ranges) {
    const col = mix(r.col, [140, 110, 150], prog * 0.5);
    ctx.fillStyle = col;
    ctx.globalAlpha = r.a;
    ctx.beginPath(); ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 8) ctx.lineTo(x, h * r.y - ridge(x + t * r.sp, r.seed, 1) * h * r.amp);
    ctx.lineTo(w, h); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // the mountain
  const peak = { x: lw * 0.62, y: h * 0.16 };
  const mg = ctx.createLinearGradient(0, peak.y, 0, h);
  mg.addColorStop(0, mix([90, 96, 140], [255, 236, 220], prog));
  mg.addColorStop(0.25, mix([46, 52, 92], [150, 120, 150], prog));
  mg.addColorStop(1, mix([16, 20, 44], [52, 50, 86], prog));
  ctx.fillStyle = mg;
  ctx.beginPath();
  ctx.moveTo(-20, h);
  ctx.lineTo(lw * 0.05, h * 0.86);
  for (let i = 0; i <= 40; i++) {
    const k = i / 40;
    ctx.lineTo(lerp(lw * 0.05, peak.x, k), lerp(h * 0.86, peak.y, Math.pow(k, 1.4)) + Math.sin(k * 23) * 6 * (1 - k));
  }
  for (let i = 0; i <= 40; i++) {
    const k = i / 40;
    ctx.lineTo(lerp(peak.x, w * 1.02, k), lerp(peak.y, h * 0.8, Math.pow(k, 0.8)) + Math.sin(k * 19) * 7 * k);
  }
  ctx.lineTo(w + 20, h);
  ctx.fill();

  // snow cap
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.beginPath();
  ctx.moveTo(peak.x, peak.y);
  ctx.lineTo(peak.x - lw * 0.055, peak.y + h * 0.09);
  ctx.lineTo(peak.x - lw * 0.03, peak.y + h * 0.075);
  ctx.lineTo(peak.x - lw * 0.012, peak.y + h * 0.1);
  ctx.lineTo(peak.x + lw * 0.015, peak.y + h * 0.07);
  ctx.lineTo(peak.x + lw * 0.05, peak.y + h * 0.095);
  ctx.closePath(); ctx.fill();

  // trail
  const trail = trailPoints(lw, h, peak);
  ctx.setLineDash([3, 7]);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.beginPath();
  trail.pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.stroke();
  // walked part glows
  const here = prog;
  ctx.setLineDash([]);
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255,214,120,0.9)';
  ctx.shadowColor = 'rgba(255,200,90,0.8)'; ctx.shadowBlur = 10;
  ctx.beginPath();
  let started = false;
  for (const p of trail.pts) {
    if (p.L / trail.L > here) break;
    if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
  }
  const cur = pointAt(trail, here);
  if (started) ctx.lineTo(cur.x, cur.y);
  ctx.stroke();
  ctx.shadowBlur = 0;

  // camps
  ctx.font = '600 12px Inter, Segoe UI, sans-serif';
  CAMPS.forEach((c, i) => {
    const p = pointAt(trail, c.alt / SUMMIT_M);
    const reached = v.altitude >= c.alt;
    drawFlag(ctx, p.x, p.y, reached ? (i === CAMPS.length - 1 ? '#ffd166' : '#5eead4') : 'rgba(255,255,255,0.45)', t + i);
    ctx.fillStyle = reached ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.55)';
    ctx.fillText(`${c.name} · ${c.alt.toLocaleString()} m`, p.x + 14, p.y - 14);
  });

  // climber
  drawClimber(ctx, cur.x, cur.y, cur.dir, t, v.climbRate > 0.5, v.done);

  // fog bands
  if (v.fog > 0.01) {
    for (let i = 0; i < 6; i++) {
      const y = h * (0.35 + i * 0.1);
      const x = ((t * (12 + i * 5)) % (w * 1.6)) - w * 0.3;
      const fg = ctx.createRadialGradient(x, y, 0, x, y, w * 0.45);
      fg.addColorStop(0, `rgba(225,230,245,${0.55 * v.fog})`);
      fg.addColorStop(1, 'rgba(225,230,245,0)');
      ctx.fillStyle = fg;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.fillStyle = `rgba(210,218,236,${0.35 * v.fog})`;
    ctx.fillRect(0, 0, w, h);
  }

  // wind-blown snow (more and faster when pulse rises above baseline)
  const n = Math.floor(40 + v.wind * 180);
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  for (let i = 0; i < n; i++) {
    const f = flakes[i];
    const speed = 0.02 + v.wind * 0.35;
    const x = ((f.x + t * speed * f.s) % 1) * w;
    const y = ((f.y + t * 0.02 * f.s + Math.sin(t + f.k) * 0.003) % 1) * h;
    ctx.lineWidth = f.r;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 2 - v.wind * 26 * f.s, y - v.wind * 3); ctx.stroke();
  }

  if (v.done) {
    ctx.fillStyle = `rgba(255,225,150,${0.18 + 0.08 * Math.sin(t * 3)})`;
    ctx.fillRect(0, 0, w, h);
  }
}

const smooth = (x) => x * x * (3 - 2 * x);

function drawFlag(ctx, x, y, color, t) {
  ctx.strokeStyle = 'rgba(255,255,255,0.8)';
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - 22); ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - 22);
  ctx.quadraticCurveTo(x + 7, y - 20 + Math.sin(t * 4) * 2, x + 13, y - 17);
  ctx.lineTo(x, y - 13);
  ctx.closePath(); ctx.fill();
}

function drawClimber(ctx, x, y, dir, t, moving, done) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(dir, 1);
  const step = moving ? Math.sin(t * 8) : 0;
  // glow
  const gl = ctx.createRadialGradient(0, -14, 0, 0, -14, 34);
  gl.addColorStop(0, 'rgba(255,220,140,0.55)');
  gl.addColorStop(1, 'rgba(255,220,140,0)');
  ctx.fillStyle = gl;
  ctx.beginPath(); ctx.arc(0, -14, 34, 0, 7); ctx.fill();
  ctx.strokeStyle = '#fff7e6';
  ctx.lineWidth = 3; ctx.lineCap = 'round';
  // legs
  ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(-4 + step * 4, 0); ctx.moveTo(0, -10); ctx.lineTo(4 - step * 4, 0); ctx.stroke();
  // body
  ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(1, -22); ctx.stroke();
  // pack
  ctx.fillStyle = '#ff7a59';
  ctx.fillRect(-7, -22, 6, 10);
  // arm + pole
  ctx.beginPath(); ctx.moveTo(1, -19); ctx.lineTo(7, -13 - step * 2); ctx.stroke();
  ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(7, -13 - step * 2); ctx.lineTo(9, 0); ctx.stroke();
  // head
  ctx.fillStyle = '#fff7e6';
  ctx.beginPath(); ctx.arc(1, -27, 4.5, 0, 7); ctx.fill();
  if (done) { // arms up at the summit
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(1, -20); ctx.lineTo(-6, -32); ctx.moveTo(1, -20); ctx.lineTo(8, -33); ctx.stroke();
  }
  ctx.restore();
}

/** Breathing pacer + the player's live chest waveform drawn under it. */
export function drawPacer(ctx, w, h, { pace, trace, now, breathNow, simulated }) {
  ctx.clearRect(0, 0, w, h);
  const cx = w / 2, cy = h * 0.36;
  const rMin = h * 0.2, rMax = h * 0.3;
  const r = lerp(rMin, rMax, pace.level);
  const rg = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r);
  rg.addColorStop(0, pace.inhale ? 'rgba(94,234,212,0.55)' : 'rgba(167,139,250,0.5)');
  rg.addColorStop(1, 'rgba(255,255,255,0.03)');
  ctx.fillStyle = rg;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.15)';
  ctx.beginPath(); ctx.arc(cx, cy, rMax, 0, 7); ctx.stroke();

  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.font = '700 15px Inter, Segoe UI, sans-serif';
  ctx.fillText(pace.inhale ? 'Breathe in' : 'Breathe out', cx, cy + 5);
  ctx.font = '500 11px Inter, Segoe UI, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.fillText(`${Math.ceil(pace.secondsLeft)}s`, cx, cy + 21);

  // live waveform (last 20 s), normalised
  const win = trace.filter((s) => s.t >= (trace.length ? trace[trace.length - 1].t : 0) - 20);
  const y0 = h * 0.79, amp = h * 0.075, x0 = w * 0.07, x1 = w * 0.93;
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y0); ctx.stroke();
  if (win.length > 5) {
    const vs = win.map((s) => s.v);
    const lo = Math.min(...vs), hi = Math.max(...vs);
    const span = hi - lo || 1;
    const tEnd = win[win.length - 1].t;
    ctx.strokeStyle = '#5eead4';
    ctx.lineWidth = 2;
    ctx.beginPath();
    win.forEach((s, i) => {
      const x = lerp(x0, x1, 1 - (tEnd - s.t) / 20);
      const y = y0 - ((s.v - lo) / span - 0.5) * 2 * amp;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.stroke();
  }
  ctx.textAlign = 'left';
  ctx.font = '500 11px Inter, Segoe UI, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.fillText(win.length > 5 ? (simulated ? 'your breath (simulated)' : 'your breath (live camera)') : 'waiting for your breath…', x0, h - 9);
  ctx.textAlign = 'right';
  ctx.fillText(Number.isFinite(breathNow) ? `${breathNow.toFixed(1)}/min · goal 6` : 'goal 6/min', x1, h - 9);
  ctx.textAlign = 'left';
  void now;
}

/** Small line chart for the summary screen. */
export function drawSparks(ctx, w, h, history) {
  ctx.clearRect(0, 0, w, h);
  if (history.length < 2) return;
  const tEnd = history[history.length - 1].t;
  const pad = 28;
  const series = [
    { key: 'calm', color: '#5eead4', lo: 0, hi: 100, label: 'Calm' },
    { key: 'pulse', color: '#ff7a8a', label: 'Pulse' },
    { key: 'alt', color: '#ffd166', lo: 0, hi: SUMMIT_M, label: 'Altitude' },
  ];
  ctx.strokeStyle = 'rgba(255,255,255,0.1)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) { const y = pad + ((h - 2 * pad) * i) / 4; ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(w - pad, y); ctx.stroke(); }
  series.forEach((s, k) => {
    const pts = history.filter((p) => Number.isFinite(p[s.key]));
    if (pts.length < 2) return;
    const vals = pts.map((p) => p[s.key]);
    const lo = s.lo ?? Math.min(...vals) - 3, hi = s.hi ?? Math.max(...vals) + 3;
    ctx.strokeStyle = s.color; ctx.lineWidth = 2;
    ctx.beginPath();
    pts.forEach((p, i) => {
      const x = pad + ((w - 2 * pad) * p.t) / (tEnd || 1);
      const y = h - pad - ((h - 2 * pad) * (p[s.key] - lo)) / (hi - lo || 1);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.stroke();
    ctx.fillStyle = s.color;
    ctx.font = '600 12px Inter, Segoe UI, sans-serif';
    ctx.fillText(s.label, pad + k * 90, 16);
  });
}
