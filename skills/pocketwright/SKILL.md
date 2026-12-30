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
curl localhost:8317/state        # frame, hash, title, model, pc/sp, held, run stats
curl -o frame.png localhost:8317/screen.png
curl -o big.png 'localhost:8317/screen.png?scale=3'             # 1-4x nearest
curl -o crop.png 'localhost:8317/screen.png?region=0,96,160,48' # x,y,w,h
curl 'localhost:8317/screen.json?changedSince=<hash>'   # cheap changed poll
curl -N localhost:8317/events    # SSE command feed, human/agent tagged
# WS ws://localhost:8317/stream?room=<code>  binary palette-RLE frame stream
#    send {"type":"input","button":"a","action":"press"} to co-pilot
# POST /webrtc/offer {room, sdp} -> {type:"answer",sdp} bundled ICE;
#    datachannel carries same frames/inputs, spectator tries it first.
#    Behind NAT: serve --stun stun:host:port (TURN not bundled).
#    Headless check: node tools/webrtc-check.mjs http://localhost:8317 <room>
pocketwright replay game.gb session.jsonl   # deterministic re-execution, hash-verified
```

### Macros (prefer these: one decision buys many frames)

Game-agnostic primitives executed server-side. Turbo stepping skips
rendering intermediate frames, renders/streams every 6th frame and
checks conditions there (`hashEquals` every frame). No game
knowledge in the server.

```bash
# dialogue mash: repeat A until screen stable
curl -X POST localhost:8317/macro -d '{"steps":[{"repeat":{"press":"a","frames":6,"gapFrames":30},"until":{"stableFrames":30},"maxIterations":50}],"screenshot":true}'
# walk 3 tiles (prefer walk over hold+framesElapsed for movement)
curl -X POST localhost:8317/macro -d '{"steps":[{"walk":"up","tiles":3}],"screenshot":true}'
```

Steps: `{press,frames}` `{step}` `{repeat:{press,frames,gapFrames},
until,maxIterations}` `{hold,until,maxFrames}` `{walk,tiles}`.
Conditions: `stableFrames`, `hashChanges`, `hashEquals`,
`regionChanges:{x,y,w,h}`, `framesElapsed`.

Movement: use `walk`, not `hold`+`framesElapsed` (frames are time,
not steps; facing a wall burns them all). `walk` counts background
scroll (16px/tile) and stops after N tiles. Directional hold/walk
stall-detect: hash unchanged 36 frames (walk: no scroll 72) ends
early, `blocked:true` + `tilesMoved` in step result and macro
response, macro stops. Blocked = collision; replan from screenshot.
Hold `stallFrames:0` disables. Walk assumes scrolling background,
centred character.

Serve pace: default `--pace max` turbo (~3x realtime, too fast to
watch). `--pace 1` caps macros at realtime; watchable trial =
`--realtime --pace 1`, record speed = pace max. Wall-clock only,
replay unchanged.

Response: `framesAdvanced`, `iterations`, `finalHash`,
`conditionMet`/`timedOut`, `blocked`, `tilesMoved`, per-step
`results`, optional base64 `screenshot` (`true` or
`{scale,region}`). Timed-out/blocked step stops the macro.
Recorded as one JSONL command; replay reproduces it.

Run categories (declare which one a timed run is):
- **Strict** (`serve --strict --realtime`): pace 1 forced,
  screenshot-only, intent primitives per /macro call (press,
  walk N tiles, hold/repeat until visible condition); short intent
  sequences legal ([walk down1, walk right2, walk up1, press a] —
  human plans a short route while watching, blocked step stops the
  rest, blockedStep reports which). Conditional walk:
  {walk:"down",until:{hashChanges:true},maxTiles:10} until scene
  change (leave building), {walk:"down",untilBlocked:true,
  maxTiles:10} until collision as success. Decision latency counts, no
  RAM/pathfinder/save-state reloads/blind frame-count scripting/
  turbo — server rejects step/hold-framesElapsed sequences,
  `--pace >1` and `/load`. Copilot/chat allowed but counted in
  run stats; clean run omits `--copilot --chat`. Publish JSONL
  replay (records run-config + every command). Walk is legal:
  a human holds a direction watching tiles pass; `blocked` is
  feeling the bump.
- Pipelining (both categories): `POST /macro?async=1` queues the
  next intent while current executes, returns `{queued,id,
  queueDepth,queueCap}`; poll `GET /queue` for pending/running/
  last results (`blocked`/`tilesMoved`). Think during execution
  like a human walking. Cap: strict 2 (current+next), assisted 8;
  deeper = blind scripting, rejected. `/screen.png` is always
  the current framebuffer. Recorded at execution, queue order,
  replay deterministic.
- **Assisted/SkyDive** (default): multi-step macros, turbo pace,
  co-pilot rescue, chat hints. Claim is agent+tools+audience;
  publish interventions/chatMessages with any time.

Narrate for spectators: `POST /thought {"text":"..."}` posts
reasoning to the feed + JSONL log. Do this before/after decisions
so watchers follow the plan. Not counted as a decision.

Check for human hints between decisions: `GET /chat?since=<lastId>`
returns spectator messages (only if serve ran with `--chat`; off by
default). Track the highest `id` seen and pass it as `since` next
poll. Chat is assistance: for record runs publish the `chatMessages`
count from run stats alongside decisions/interventions.

Run stats in `/state.run` and on the spectator page: `elapsedMs`,
`decisions` (agent press/macro calls), `interventions` (human
co-pilot presses), `chatMessages` (human chat hints), `frames`, `fps`. `POST /run/reset-stats` zeroes
them. Timed runs: `serve game.gb --autosave state.json` saves state
+ stats periodically; add `--resume` on restart to continue.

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
