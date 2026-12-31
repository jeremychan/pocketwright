# @pocketwright/core API

Zero runtime dependencies. ESM, TypeScript types included. Runs in
browsers, Node 18+ and Bun.

```ts
import { GameBoy } from "@pocketwright/core";
```

## GameBoy

```ts
new GameBoy(options?: {
  model?: "DMG" | "CGB" | "SGB";   // default "DMG"
})
```

No boot ROM is needed or accepted: every model starts in its post-boot state.

| Method | What it does |
|---|---|
| `await gb.loadRom(bytes, path?)` | Load a `.gb`/`.gbc` image, reset to post-boot state. `path` is ignored; emulation depends only on the bytes. |
| `gb.runFrame()` | Advance one frame (70224 dots, 59.7275 fps). |
| `gb.runFrames(n)` | Advance n frames. |
| `gb.runUntil(predicate, maxFrames?)` | Run until `predicate(gb)` is true. Returns whether it fired. |
| `gb.framebuffer()` | 160x144 RGBA `Uint8Array`. SGB: colorized inner area. |
| `gb.framebufferSGB()` | Full 256x224 SGB frame including border. |
| `gb.press(button, player?)` / `gb.release(...)` | Hold/release a button: `"a" "b" "start" "select" "up" "down" "left" "right"`. Player index is SGB multiplayer. |
| `gb.saveState()` / `gb.loadState(state)` | Whole-machine snapshot. Plain JSON-safe object. |
| `gb.exportSaveRam()` / `gb.importSaveRam(bytes)` | Battery RAM as a `.sav` image. Empty if the cart has none. Import after `loadRom`. |
| `gb.cartridgeInfo()` | `{ title, type, mapper, romSizeBytes, ramSizeBytes, hasBattery, hasRtc, cgbEnhanced, sgbEnhanced }` |
| `gb.setAudioCapture(sampleRate)` | Start capturing stereo audio (e.g. 48000). `0` disables. Opt-in; no accuracy cost when off. |
| `gb.drainAudio()` | Interleaved stereo `Float32Array` in [-1, 1] since last drain. Call after `runFrame()`. |
| `gb.serialOutput()` | Text the ROM sent over the serial port (Blargg-style test verdicts). |
| `gb.reset()` | Reset the loaded cartridge. |
| `gb.model`, `gb.frames`, `gb.cyclesCount` | Current model, frames run, T-cycles run. |

Component access for debuggers and researchers: `gb.cpu`, `gb.ppu`,
`gb.apu`, `gb.bus`, `gb.cartridge`, `gb.joypad`, `gb.timer`, `gb.serial`,
`gb.sgb`. These are the real internals, not a stable API; pin a version if
you build on them.

## Determinism

Same ROM, same model, same input sequence: identical framebuffers and
serial output on every run and platform. That is the testing-platform
contract; `tools/run-rom-hash.ts` and the CLI `run` command print the
framebuffer SHA-1 prefix so regressions are one string comparison.

## Recording a session

The core has no recorder. Runs are deterministic, so logging the inputs and
their frame numbers is enough. The CLI does that: `pocketwright serve
game.gb --record session.jsonl`, then `pocketwright replay game.gb
session.jsonl`, which re-runs the session and checks the frame hashes.

## Also exported

`Cartridge`, `SGB`, and the types `GameBoyModel`, `GameBoyOptions`,
`Button`, `CartridgeInfo`, `SerializedState`, `Framebuffer`.
