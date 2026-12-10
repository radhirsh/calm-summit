// Drives the real Electron app with Playwright: screenshots and (optionally) a demo video.
//   node scripts/drive.mjs --mode=sim  --seconds=60 --out=shots
//   node scripts/drive.mjs --mode=live --seconds=240 --video --out=docs/demo
// In sim mode it "breathes" with Space at the pacer rhythm and smiles with S now and then.
import { _electron as electron } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}`)); return a ? (a.split('=')[1] ?? true) : d; };
const mode = arg('mode', 'sim');
const seconds = Number(arg('seconds', 60));
const out = path.resolve(arg('out', 'shots'));
const record = !!arg('video', false);
fs.mkdirSync(out, { recursive: true });

const app = await electron.launch({
  args: ['.', '--size=1440x900'],
  recordVideo: record ? { dir: path.join(out, '_raw'), size: { width: 1440, height: 900 } } : undefined,
});
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await page.waitForLoadState('domcontentloaded');
await page.waitForTimeout(1500);
await page.screenshot({ path: path.join(out, 'calm-consent.png') });

if (mode === 'live') {
  await page.check('#agree');
  await page.click('#btn-live');
} else {
  await page.click('#btn-sim');
}
await page.waitForTimeout(4000);
await page.screenshot({ path: path.join(out, 'calm-calibrate.png') });

// wait for the climb to start
for (let i = 0; i < 40 && !(await page.isVisible('#hud-side')); i++) {
  const d = await page.evaluate(() => window.__calmDebug && window.__calmDebug());
  console.log(`calibrating t+${i * 3}s`, JSON.stringify(d && { fps: d.fps, ready: d.ready, hint: d.hint, pulse: d.pulse, metrics: d.metrics, error: d.error }), await page.textContent('#cal-text'));
  await page.waitForTimeout(3000);
}
await page.waitForSelector('#hud-side:not(.hidden)', { timeout: 5000 });
const t0 = Date.now();
let shot = 0;
const drive = { lastLog: -1 };
while ((Date.now() - t0) / 1000 < seconds) {
  const el = (Date.now() - t0) / 1000;
  if (mode === 'sim') {
    // 5 s in, 5 s out = 6 breaths/min; smile for 2 s every ~25 s
    const inhale = (el % 10) < 5;
    await page.keyboard[inhale ? 'down' : 'up']('Space');
    if (Math.floor(el) % 25 === 12) { await page.keyboard.down('KeyS'); await page.waitForTimeout(1800); await page.keyboard.up('KeyS'); }
  }
  if (Math.floor(el) % 10 === 0 && Math.floor(el) !== drive.lastLog) {
    drive.lastLog = Math.floor(el);
    const d = await page.evaluate(() => window.__calmDebug && window.__calmDebug());
    const alt = await page.textContent('#alt-num').catch(() => '?');
    if (d) console.log(`t+${drive.lastLog}s alt=${alt} fps=${d.fps} ready=${d.ready} hint=${JSON.stringify(d.hint)} pulse=${d.pulse && d.pulse.toFixed(1)} breathAvg=${d.breathAvg && d.breathAvg.toFixed(1)} rmssd=${d.rmssd && d.rmssd.toFixed(0)} trace=${d.trace} metrics=${d.metrics}${d.error ? ' ERROR ' + JSON.stringify(d.error) : ''}`);
  }
  if (el > 20 + shot * 25 && shot < 4) {
    await page.screenshot({ path: path.join(out, `calm-play-${++shot}.png`) });
  }
  if (await page.isVisible('#screen-summary')) break;
  await page.waitForTimeout(200);
}
await page.keyboard.up('Space');
if (!(await page.isVisible('#screen-summary'))) await page.keyboard.press('Escape');
await page.waitForSelector('#screen-summary:not(.hidden)', { timeout: 15000 });
await page.waitForTimeout(800);
await page.screenshot({ path: path.join(out, 'calm-summary.png') });
const summary = await page.textContent('#sum-stats');
await app.close();

console.log('summary:', summary.replace(/\s+/g, ' ').trim());
console.log(errors.length ? `console problems:\n  ${errors.slice(0, 15).join('\n  ')}` : 'no console errors');
if (record) {
  const raw = fs.readdirSync(path.join(out, '_raw')).filter((f) => f.endsWith('.webm'));
  console.log('video:', raw.map((f) => path.join(out, '_raw', f)).join(', '));
}
