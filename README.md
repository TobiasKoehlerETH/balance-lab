# Balance Lab

Sphere-on-platform balancing game built with Electron, React, Three.js, and `serialport`.

![Balance Lab screenshot](./screenshot.png)

## Overview

Balance Lab is a desktop app that visualizes a rolling sphere on a tilting platform driven by live serial telemetry. The renderer focuses on a polished lab-demo presentation while the main process keeps a strict serial and parsing contract for incoming device data.

## Stack

- Electron
- React
- Three.js
- TypeScript
- `serialport`
- Vitest

## Development

```bash
npm install
npm run dev
```

## Available Scripts

```bash
npm run dev
npm run build
npm run preview
npm run test
npm run lint
npm run typecheck
npm run dist:win
```

## Windows app

Run `npm run dist:win` to build `dist/windows/Balance Lab-1.0.0-portable.exe`.
Double-click the executable to launch the game; no installation is needed.

The package is trimmed for size: English locale only, maximum compression,
`three` bundled by Vite instead of shipped in `node_modules`, Windows-only serial
prebuilds, and the WebGPU-only DirectX shader compiler removed after packing
(`scripts/after-pack.cjs`; the game renders with WebGL).

## How to play

Keep the sphere on the platform as long as you can. Tilt the board with the
sensor, or without one using the **mouse** (offset from the centre = tilt) or the
**arrow keys / WASD**. With no input for 10 s the game plays itself as a demo.

- **Orbs** — roll over the gold orb for points. Grab them back-to-back for a combo (up to ×9).
- **Too still?** — a ball that sits still fills the *TOO STILL* meter; when it is
  full, a meteor is dropped on it. The impact blasts the ball away and the rock
  stays on the board as an obstacle for a few seconds. Keep moving.
- **Levels** — every 15 s the game gets harder and adds a hazard:
  1. Orbs and the stillness meteor
  2. **Wind** — gusts, telegraphed by an arrow on the deck
  3. **Ice** — slippery patches where the ball slides instead of rolls
  4. **Crumble** — edges glow red, then break off and shrink the platform
  5. **Meteor shower** — meteors fall whether you are still or not
  6+. Everything faster, stronger and more often
- **Score** — 10 points per second × level, plus orbs (25 × combo × level). The
  top three runs are kept between sessions.

Use **Difficulty** in the top bar to adjust the sphere from **0.25×** (easy) to
**2.00×** (hard). **1.00×** is the default. **M** toggles sound.

## Playtesting

`tests/game.test.ts` runs the game headless against a simulated player with a
human-like reaction delay and hand tremor. It checks that a good player survives
for a while but can never last forever, and prints the survival times:

```bash
npx vitest run tests/game.test.ts -t playtest
```

## Serial Behavior

- Auto-detects the sensor: probes each serial port and connects to the one streaming valid telemetry (last good port first)
- Uses baud rate `921600` (Stryker LSM6DS3 firmware)
- Sends `start 104` and `gz` once the sensor is detected
- Accepts newline-delimited CSV telemetry
- Preserves firmware roll/pitch when present and clamps yaw to `0`

## Tests

```bash
npm run test
```
