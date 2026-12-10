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
await page.waitForSelector('#hud-side:not(.hidden)', { timeout: 120000 });
const t0 = Date.now();
let shot = 0;
while ((Date.now() - t0) / 1000 < seconds) {
  const el = (Date.now() - t0) / 1000;
  if (mode === 'sim') {
    // 5 s in, 5 s out = 6 breaths/min; smile for 2 s every ~25 s
    const inhale = (el % 10) < 5;
    await page.keyboard[inhale ? 'down' : 'up']('Space');
    if (Math.floor(el) % 25 === 12) { await page.keyboard.down('KeyS'); await page.waitForTimeout(1800); await page.keyboard.up('KeyS'); }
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
