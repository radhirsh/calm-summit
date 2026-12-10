*This is a submission for the [Presage SmartSpectra SDK Challenge: Round Two](https://dev.to/challenges/presage-2026-12-09)*

## What I Built

**Calm Summit** is a desktop breathing game where your body is the controller. You climb a 6,000 m mountain from night into sunrise, and the only input is what your laptop webcam reads from you, live:

- 🌬️ **Breathe with the circle** (6 breaths a minute) and your climber moves. Slower, steadier breathing makes for a faster climb.
- ❤️ **Pulse above your own resting baseline** brings wind and a snowstorm that slow you down. Calm down and the sky clears.
- 😊 **Smile** and the fog lifts.
- 📈 An **expedition report** at the end compares your pulse, breathing and HRV at the start and end, with a chart of your calm score over the climb.

There's no keyboard, mouse or controller. It's built with Electron and the **Presage SmartSpectra Node SDK**, and runs entirely on-device on an ordinary Windows laptop with its built-in webcam.

![Calm Summit climbing screen](https://raw.githubusercontent.com/radhirsh/calm-summit/main/docs/images/climb.png)

> A relaxation game, not a medical device. All readings are wellness estimates, not for diagnosis or treatment.

## Demo

{% embed https://www.youtube.com/watch?v=PC0PPH3aUaE %}

A real, unedited 2-minute run with my laptop's integrated webcam. Here it is sped up 6×:

![Calm Summit demo, a real run sped up 6x](https://raw.githubusercontent.com/radhirsh/calm-summit/main/docs/demo/calm-summit-demo.gif)

What happens in the run:
- **Calibration takes 6–9 seconds.** A head-and-shoulders outline shows where to sit, then the SDK confirms it can see you.
- **Breathing:** I follow the circle, and the live breathing waveform and breathing rate stay mostly between 5.4 and 6.8 breaths/min.
- **Pulse:** my resting pulse is set at 76 bpm. Pulse spikes bring the snowstorm (*"Gusty: pulse 23 above baseline. Slow your breath."*).
- **Smiles cleared 77% of the fog.**
- The run ends at **Camp I (1,544 m)** with the expedition report.

## Code

{% embed https://github.com/radhirsh/calm-summit %}

**Setup:** `npm install`, put a free key from [physiology.presagetech.com](https://physiology.presagetech.com/auth/register) in `.env` as `SMARTSPECTRA_API_KEY=…`, then `npm start`. No camera? `npm run sim` opens a clearly labelled simulated mode: hold Space to breathe in, hold S to smile. The README covers Windows, macOS and Linux.

## How It Responds to Human Signals

| SmartSpectra signal | What it does in the game |
|---|---|
| **Chest-breathing waveform** (`breathing.upperTrace`) | I count breathing cycles straight from the waveform, so the climber reacts within a breath or two. The SDK's own breathing *rate* is a 30-second average, too slow to steer a game by. |
| **Breathing rate** (`breathing.rate`) | Fallback until the waveform has enough data |
| **Pulse rate** (`cardio.pulseRate`) | Your resting baseline comes from the first 15 s of readings. Rising above it makes wind, scaled by how far above you go. |
| **HRV** (`cardio.hrv`, RMSSD) | Bonus to the calm score when it rises above its first value (it needs about 60 s of data) |
| **Expressions** (`face.expression`, HAPPY) | Clears the fog |
| **Readiness** (`validationStatus`) | Friendly hints such as *"Move a little closer"* and *"Too dark: add light in front of you"*. The climber waits whenever the SDK can't see you, so the game never invents a reading. |

The **calm score** (0–100) mixes breathing close to the pacer (65%) with pulse at or below your baseline (35%), plus up to 10 points for rising HRV. Climb speed follows the calm score, slowed by wind (pulse) and fog (no smiles).

```js
// src/vitals.cjs: the SDK runs in Electron's main process with native capture
const sdk = new SmartSpectraSDK({
  apiKey,
  requestedMetrics: [...breathingMetrics, ...cardioMetrics, ...faceMetrics],
  enableTelemetry: false,
});
sdk.on('metrics', (buf) => send('metrics', { buf: new Uint8Array(buf) }));
sdk.on('validationStatus', (code, _ts, hint) => send('validation', { code, hint }));
sdk.useCamera(CameraSelection.byId(cams[0].id), { width: 1280, height: 720, fps: 30 });
sdk.start();
```

### Three things real runs taught me

1. **15 fps vs 30 fps.** I started with the SDK's Electron renderer path, where the page captures the camera with `getUserMedia`. On my laptop the integrated webcam delivered only **15.1 fps** there, at every setting I tried, and the SDK stopped with `kSustainedLowFrameRate`. The SDK's **native capture** on the same camera holds a steady **30 fps**. So the SDK now runs in the main process and streams metrics, readiness and a 320×180 preview to the page. A side benefit: the game page needs **no camera permission at all**.
2. **Camera pulse is noisy in a dim room.** In one run my readings jumped 72 → 61 → 107 → 84 → 113 → 78 bpm. Each spike was a fake "stress" event that whipped up a storm. The game now uses the **median of the last 10 seconds** of fresh readings and ignores any reading that hasn't updated for 8 s. A single noisy reading no longer changes the weather.
3. **Don't gate the game on the slowest signal.** Pulse took up to 80 s to appear, while face and breathing were ready in 6–9 s. Calibration now waits only for a clear view and a breathing signal, and the resting pulse is measured during the first stretch of the climb.

All three are covered by unit tests (`npm test`): breathing-rate detection from a noisy, drifting waveform, the median filter, the calm score, the climb, and the summary.

![Pulse spike brings a snowstorm](https://raw.githubusercontent.com/radhirsh/calm-summit/main/docs/images/storm.png)

![Expedition report](https://raw.githubusercontent.com/radhirsh/calm-summit/main/docs/images/summary.png)

## Prize Categories

- **Best Game or Interactive Experience:** your breath, pulse and smile directly change what happens on screen: speed, wind, snow, fog and sunrise.
- **Best Accessibility or Wellbeing Use:** it's a paced-breathing exercise (6 breaths/min) dressed up as a game, with a consent-first design and nothing stored.

## Consent and Data Handling

![Consent screen](https://raw.githubusercontent.com/radhirsh/calm-summit/main/docs/images/consent.png)

- **Consent first.** The camera starts only after you tick *"I agree to use my camera for this session"* on a screen that explains everything below. The camera light shows while it's on, and <kbd>Esc</kbd> or closing the window stops it.
- **On-device processing.** SmartSpectra computes all signals on the computer. **Video frames and vital signs are never uploaded.** The SDK contacts Presage only to validate the API key.
- **Telemetry off.** The SDK is created with `enableTelemetry: false`. The optional cloud *LLM insights* feature is not used.
- **Nothing stored.** No video, images, vitals or recordings are written to disk. The session summary lives in memory and is gone when you close the window.
- **Locked-down page.** The game page runs sandboxed, with no Node access, no browser permissions (the SDK opens the camera in the main process), no navigation and no pop-ups.
- **Not medical.** Readings are wellness estimates. There are no diagnosis or treatment claims, and the app never says what your numbers "mean" medically.
- **The demo shows my own face**, recorded with my consent. Demo recordings happen only when I run the separate recording script on purpose. The app itself never records.

Thanks to Presage for an SDK that turned a laptop webcam into a breathing controller. 🏔️
