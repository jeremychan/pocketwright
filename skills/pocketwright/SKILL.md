---
name: pocketwright
description: Run Game Boy / Color / Super Game Boy ROMs headlessly with the Pocketwright CLI. Use to inspect a ROM, screenshot it at an exact frame, script button inputs, or get a pass/fail verdict from a test ROM.
---

# Pocketwright CLI

Deterministic, headless, no display needed. Same ROM + same inputs =
same framebuffer, every run.

## Commands

```bash
pocketwright info game.gb                                   # cartridge header as JSON
pocketwright run game.gb --frames 600 --screenshot out.png  # run N frames, save PNG
pocketwright run game.gb --press start@60,a@120 --screenshot out.png
pocketwright run game.gb --frames 3600 --save-ram game.sav  # persist battery RAM
pocketwright run game.gb --load-ram game.sav --frames 600
pocketwright test instr_timing.gb                           # serial verdict, exit code
pocketwright bench game.gb                                  # frames/sec
```

- Model (DMG/CGB/SGB) defaults from the cartridge header;
  `--model DMG|CGB|SGB` overrides.
- `--press button@frame` schedules inputs; buttons:
  up/down/left/right/a/b/start/select.
- `test` exits 0 on a passing serial verdict, non-zero on failure:
  use it as a CI gate for homebrew/test ROMs.
- Screenshots are frame-exact, so hash comparison is a valid regression
  check.

## From source

```bash
git clone https://github.com/jeremychan/pocketwright
cd pocketwright && pnpm install && pnpm build
node packages/cli/dist/index.js run game.gb --frames 600 --screenshot out.png
```

## Embed instead

For programmatic use, `@pocketwright/core` is a pure TypeScript library,
zero dependencies: `new GameBoy({model})`, `loadRom(bytes)`, `press()`,
`runFrame()`, `framebuffer()` (160x144 RGBA), save states as JSON,
battery RAM in/out, stereo audio capture. See `docs/api.md` and
`examples/` in the repo.
