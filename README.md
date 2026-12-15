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
`three` bundled by Vite instead of shipped in `node_modules`, and the WebGPU-only DirectX shader compiler removed after packing
(`scripts/after-pack.cjs`; the game renders with WebGL).

### Tauri build (experimental, ~3 MB)

`src-tauri/` is a Tauri 2 shell for the same renderer. It uses the WebView2
runtime that ships with Windows 10/11 instead of bundling Chromium, so the
whole game is one small exe. Needs a Rust toolchain (MSVC target).

```bash
npm run dist:tauri      # -> src-tauri/target/release/balance-lab.exe
npm run tauri:dev       # dev window with hot reload
```

The serial code is a Rust port of `src/main/serial.ts` (`src-tauri/src/serial.rs`),
and `src/renderer/src/bridge/tauri.ts` provides the same `window.balanceLab`
API the Electron preload does, so the game code is shared.

## How to play

Collect as many coins as you can without losing the sphere. Tilt the board
with the sensor, or without one using the **arrow keys / WASD**. The mouse does
not tilt the board. With no input for 10 s the game plays itself as a demo.

The screen stays nearly text-free: the coin count at the top, a thin stillness
bar under it, and the best runs top left. Hazards announce themselves on the
board, not in words.

- **Coins** — gold coins arrive on the board and must be collected before the
  ring around them runs out (6 s on level 1, then shorter and shorter). A missed
  coin breaks a strip off every edge of the plate: it shrinks fast. When it is
  too small to shrink again, the next miss ends the round. Coins are **dropped** from the sky, **tossed** in from
  beyond the edge, or **rolled** in across the deck, unlocked level by level.
- **Gold rush** — from level 4, a burst of silver bonus coins. Missing those
  costs nothing.
- **Too still?** — a ball that sits still fills the stillness bar; when it is
  full, a meteor streaks in on it. The impact blasts the ball away. On levels 1
  and 2 the rock stays on the board as an obstacle for a few seconds; from
  level 3 it punches straight through the plate and leaves a hole. Keep moving.
- **Levels** — level 1 is gentle. Every 13 s the game gets harder and adds a hazard:
  1. Coins and the stillness meteor
  2. **Wind** — gusts, telegraphed by an arrow on the deck
  3. **Holes** — extra meteors land near the ball and punch holes through the
     plate; the ball falls through any hole it rolls into
  4. **Ice** — slippery patches where the ball slides instead of rolls
  5. **Meteor shower** — meteors fall whether you are still or not
  6. **Rockets** — a crosshair hunts the ball, then locks; move before it
     lands. Each blast kicks the ball and punches another hole
  7. **Twin coins** — two coins out at once, each with its own timer
  8. **Black holes** — they pull the ball in; touch the core and it is gone
  9. **Sweeper** — a laser arm sweeps the board; hide in the green hub or ride it
  10+. Everything faster, stronger and more often. From level 13 the coin
     timer keeps shrinking until, around five minutes in, nobody can keep up
- **Score** — the number of coins collected, nothing else. The top three runs
  are kept between sessions.

Use **Difficulty** in the top bar to adjust the sphere from **0.25×** (easy) to
**2.00×** (hard). **1.00×** is the default. **M** toggles sound.

## Playtesting

`tests/game.test.ts` runs the game headless against a simulated player with a
human-like reaction delay and hand tremor. It checks that a good player survives
for a while but can never last forever:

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
