# ⛰️ Calm Summit

![Calm Summit](docs/images/cover.png)

**Climb a mountain with nothing but your breath.**
Calm Summit is a desktop breathing game that reacts to live signals from your webcam, using the
[Presage SmartSpectra SDK](https://smartspectra.presagetech.com/docs).

- 🌬️ **Breathe with the circle** (6 breaths a minute): the slower and steadier you breathe, the faster your climber goes.
- ❤️ **Pulse above your own resting baseline**: the wind picks up and slows you down.
- 😊 **Smile**: the fog lifts.
- 📈 At the end you get an expedition report comparing your pulse, breathing rate and HRV at the start and end of the climb.

## 🎬 Demo

**▶️ Watch a real 2-minute run on YouTube: https://youtu.be/PC0PPH3aUaE** (laptop webcam, no editing)

![Calm Summit, a real run sped up 6×](docs/demo/calm-summit-demo.gif)

*Real run, sped up 6×. Full-length file: [docs/demo/calm-summit-demo.mp4](docs/demo/calm-summit-demo.mp4).*

| Consent first | Framing guide | Climbing |
|---|---|---|
| ![Consent screen](docs/images/consent.png) | ![Calibration with head-and-shoulders outline](docs/images/calibrate.png) | ![Climbing with live breathing waveform](docs/images/climb.png) |

| Pulse spike → snowstorm | Expedition report |
|---|---|
| ![Wind when pulse rises above baseline](docs/images/storm.png) | ![Session summary with calm, pulse and altitude chart](docs/images/summary.png) |

> A relaxation game, not a medical device. All readings are wellness estimates and must not be used for diagnosis or treatment.

## How it uses the SDK

| Signal (SmartSpectra) | What it does in the game |
|---|---|
| Chest-breathing waveform (`breathing.upperTrace`) | Live breathing rate, counted from the waveform so the climber reacts within a breath or two |
| Breathing rate (`breathing.rate`, 30 s average) | Fallback before the waveform has enough data |
| Pulse rate (`cardio.pulseRate`) | Resting baseline from the first 15 s of readings; wind strength when it rises above that baseline. Uses the median of recent readings (camera pulse in dim light jumps around); stale readings (no update for 8 s) are ignored |
| HRV (`cardio.hrv` → RMSSD) | Bonus to the calm score when it rises above its first value |
| Expressions (`face.expression`, HAPPY) | Clears the fog |
| Readiness (`validationStatus`) | On-screen hints ("move closer", "too dark"); the climber waits while it can't see you |

### Architecture

```
Electron main process                         Page (sandboxed, no Node, no permissions)
┌──────────────────────────────────┐   IPC    ┌───────────────────────────────────────┐
│ src/vitals.cjs                   │ ───────► │ src/renderer/signals.js  decodeMetrics │
│  SmartSpectraSDK                 │ metrics  │ src/game/logic.js        calm score,   │
│   useCamera(native, 1280x720@30) │ readiness│                          climb, fog    │
│   enableTelemetry: false         │ fps      │ src/renderer/scene.js    canvas scene  │
│   videoOutput → 320x180 preview  │ preview  │ src/renderer/app.js      screens, HUD  │
└──────────────────────────────────┘          └───────────────────────────────────────┘
```

The SDK runs in the main process with its **native camera capture**. On the test laptop the built-in
webcam gave only 15 fps through browser capture, which made the SDK stop with
`kSustainedLowFrameRate`. Native capture runs the same camera at a steady 30 fps.

## Setup

Requirements: Windows 10/11 x64, macOS (Apple Silicon) or Linux x64; Node.js 20+; a webcam.

```bash
git clone https://github.com/radhirsh/calm-summit.git
cd calm-summit
npm install
cp .env.example .env          # then put your key in .env
npm start
```

1. Get a free API key at <https://physiology.presagetech.com/auth/register> and set
   `SMARTSPECTRA_API_KEY=...` in `.env`.
2. `npm start` builds the app and opens it. Tick the consent box, then click **Start climb with camera**.
3. No camera or key? `npm run sim` opens a **simulated mode**, clearly labelled: hold <kbd>Space</kbd> to breathe in, hold <kbd>S</kbd> to smile.

**Windows note:** if the SDK fails to load with "could not load packaged runtime", update the
Microsoft Visual C++ 2015–2022 x64 runtime to 14.40 or newer:
`winget install Microsoft.VCRedist.2015+.x64`.

Other commands:

| Command | What it does |
|---|---|
| `npm test` | Unit tests for the game logic (breathing-rate detection, calm score, climb, summary) |
| `node scripts/camera-check.mjs` | Headless check of the camera: fps, readiness and pulse every 5 s |
| `node scripts/drive.mjs --mode=sim` | Drives the real app with Playwright and saves screenshots |

## Consent and data handling

- **Consent first:** the camera only starts after you tick the consent box. The camera light is on while it runs, and <kbd>Esc</kbd> or closing the window stops it.
- **On-device:** SmartSpectra computes all signals on this computer. Video frames and vitals are never uploaded. The SDK contacts Presage only to validate the API key.
- **Telemetry off:** the SDK is created with `enableTelemetry: false`. The optional cloud "LLM insights" feature is not used.
- **Nothing is stored:** no video, images, vitals or recordings are written to disk. The session summary lives in memory and is gone when you close the window.
- **Locked-down page:** the game page runs sandboxed, with no Node access, no browser permissions (the camera is opened by the SDK in the main process), no navigation and no new windows.
- **Not medical:** wellness estimates only, with no diagnosis or treatment claims.

## Licence

MIT for this project's code. The SmartSpectra SDK is © Presage Technologies and is covered by its own licence.
