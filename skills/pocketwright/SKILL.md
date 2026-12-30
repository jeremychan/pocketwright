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

## Watch / be watched: agent server

```bash
pocketwright serve game.gb --record session.jsonl   # spectator at http://localhost:8317/
curl -X POST localhost:8317/press -d '{"button":"start","frames":12}'
curl -X POST localhost:8317/step  -d '{"frames":60}'
curl localhost:8317/state        # frame, hash, title, model, pc/sp, held buttons
curl -o frame.png localhost:8317/screen.png
curl -N localhost:8317/events    # SSE command feed, human/agent tagged
# WS ws://localhost:8317/stream?room=<code>  binary palette-RLE frame stream
#    send {"type":"input","button":"a","action":"press"} to co-pilot
# POST /webrtc/offer {room, sdp} -> {type:"answer",sdp} bundled ICE;
#    datachannel carries same frames/inputs, spectator tries it first.
#    Behind NAT: serve --stun stun:host:port (TURN not bundled).
#    Headless check: node tools/webrtc-check.mjs http://localhost:8317 <room>
pocketwright replay game.gb session.jsonl   # deterministic re-execution, hash-verified
```

Frames advance only on command (deterministic); `--realtime` advances
at 59.7fps. `POST /release {button}` and `POST /load {path}` also
exist. A human opening the spectator page sees the screen and every
command you send, side by side. Demo driver: `examples/agent-demo.mjs`.
No auth: localhost/trusted network only.

## Embed instead

For programmatic use, `@pocketwright/core` is a pure TypeScript library,
zero dependencies: `new GameBoy({model})`, `loadRom(bytes)`, `press()`,
`runFrame()`, `framebuffer()` (160x144 RGBA), save states as JSON,
battery RAM in/out, stereo audio capture. See `docs/api.md` and
`examples/` in the repo.

## Link cable

- Same process: `gbA.linkTo(gbB)` (bit-level, hardware semantics).
- Over network: `gb.setSerialTransport((byte, done) => ...)` on the
  master side; receiving side calls `gb.serial.receiveByte(byte)` and
  sends the returned reply byte back. Relay endpoint:
  `ws://localhost:8317/link?room=<code>` pairs two peers and forwards
  `{type:"serial",byte}` messages between them.
