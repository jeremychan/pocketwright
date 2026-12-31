# Pocketwright

**A Game Boy emulator you can play, embed, or hand to an agent.** DMG, Game
Boy Color and Super Game Boy. Play ROMs in the browser, embed the core in
any TypeScript/JavaScript app, or drive it headless from the CLI.

[![CI](https://github.com/jeremychan/pocketwright/actions/workflows/ci.yml/badge.svg)](https://github.com/jeremychan/pocketwright/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)


![Pocketwright player running a Game Boy Color ROM in the browser](docs/assets/player.png)

## Tech stack

Pure TypeScript, zero runtime dependencies, no WASM, no native code, no
boot ROM. The core is a plain library: it runs in the browser, Node and
Bun, deterministic frame-for-frame, which is what makes it embeddable
anywhere and testable headlessly. The player, CLI and examples are thin
shells over the same core.

## Acknowledgements

Pocketwright owes a great deal to [SameBoy](https://github.com/LIJI32/SameBoy)
by Lior Halphon. The audio code is ported from it, and the graphics, CPU timing
and bus behaviour follow it closely.

## Play in the browser

**[Play now](https://jeremychan.github.io/pocketwright/)** — drop a ROM on
the player. Nothing is uploaded; battery saves and save states persist in
localStorage. Or serve it yourself:

```bash
git clone https://github.com/jeremychan/pocketwright
cd pocketwright
pnpm install
pnpm --filter @pocketwright/core build   # the player loads packages/core/dist
python3 -m http.server 8000
# open http://localhost:8000/packages/web/
```

Keys: arrows = D-pad, `Z`/`X` = B/A, `Enter` = Start, `Shift` = Select.
Gamepad, audio, pause, save states, screenshots and fullscreen included.

## Embed it

```ts
import { GameBoy } from "@pocketwright/core";

const gb = new GameBoy({ model: "CGB" });   // "DMG" | "CGB" | "SGB"
await gb.loadRom(romBytes);                  // Uint8Array, no boot ROM needed
gb.press("start");
gb.runFrame();                               // advance 1/59.7s
const rgba = gb.framebuffer();               // 160x144 RGBA, ready for canvas
```

That snippet is [`examples/headless.mjs`](examples/headless.mjs), verified
against the built core. More in [`examples/`](examples/) and the full surface
in [`docs/api.md`](docs/api.md): save states (JSON-safe), battery RAM
import/export (`.sav`), stereo audio capture at any sample rate, cartridge
header info, SGB border framebuffer, serial output for test ROMs.

From source today:

```bash
pnpm install && pnpm build
node examples/headless.mjs your-rom.gb 600
```

## CLI, for agents and scripts

Headless and deterministic, so an agent (or CI) can run a ROM, screenshot
it, script inputs and get a verdict without a display:
```bash
pocketwright info game.gb                          # header facts as JSON
pocketwright run game.gb --frames 600 --screenshot out.png
pocketwright test instr_timing.gb                  # serial verdict, exit code
pocketwright bench game.gb                         # frames/sec
pocketwright run game.gb --press start@60,a@120 --save-ram game.sav
```

Model defaults from the cartridge header; `--model DMG|CGB|SGB` overrides.
`info` prints JSON, `test` exits non-zero on a failing serial verdict, and
`run` is frame-exact: same ROM, same inputs, same screenshot, every time.
There is a ready-made agent skill in
[`skills/pocketwright/SKILL.md`](skills/pocketwright/SKILL.md).

## Watch an agent play, co-pilot, drop in

An agent drives, humans observe — and can grab the pad. `serve` hosts
the emulator with an HTTP API for the agent and a spectator page for
you: live streamed screen on the left (WebRTC datachannel first,
WebSocket fallback; binary palette-indexed RLE frames, typically
~4 KB/frame), the command feed on the
right with human and agent inputs tagged distinctly.

```bash
pocketwright serve game.gb --record session.jsonl
# open the drop-in link it prints: http://localhost:8317/?room=<code>
node examples/agent-demo.mjs   # demo agent: boots, presses start, walks around
```

Share the room link and anyone on the network can drop in and spectate;
multiple spectators can watch at once. Spectators can also co-pilot:
on-screen pad and keyboard on the spectator page send joypad inputs
over the same socket (human intervention is off by default; enable with `--copilot`). Human inputs are
recorded in the session log alongside agent commands, so replay
reproduces the whole session, whoever pressed what.

Agent API (deterministic: frames advance only on command, unless
`--realtime` streams at 59.7fps):

```bash
curl -X POST localhost:8317/press -d '{"button":"start","frames":12}'
curl -X POST localhost:8317/step  -d '{"frames":60}'
curl localhost:8317/state        # frame, hash, title, model, pc/sp, held, room, peers, run stats
curl -o frame.png localhost:8317/screen.png
curl -o big.png 'localhost:8317/screen.png?scale=3'            # nearest-neighbour 1-4x
curl -o crop.png 'localhost:8317/screen.png?region=0,96,160,48' # x,y,w,h crop
curl 'localhost:8317/screen.json?changedSince=<hash>'  # cheap {hash,frame,changed} poll
curl -N localhost:8317/events    # SSE: command feed (human/agent tagged)
# WS ws://localhost:8317/stream?room=<code>  binary frame stream;
#    send {"type":"input","button":"a","action":"press"} to co-pilot
# POST /webrtc/offer {room, sdp}  bundled-ICE signaling; datachannel
#    carries the same frames/inputs (spectator page tries it first)
```

### Macros: one decision, many frames

Wall-clock agent runs are bottlenecked by decision latency, not
emulation. `POST /macro` executes a list of game-agnostic primitives
server-side and returns once: the server knows buttons, frames and
screen hashes, never what they mean in a game. Game knowledge stays
in the agent, exactly like Playwright actions vs a test script.

```bash
# Advance dialogue in any game: mash A until the screen stops changing
curl -X POST localhost:8317/macro -d '{"steps":[
  {"repeat":{"press":"a","frames":6,"gapFrames":30},
   "until":{"stableFrames":30},"maxIterations":50}],"screenshot":true}'

# Walk 3 tiles north; stops early and reports blocked at a wall
curl -X POST localhost:8317/macro -d '{"steps":[
  {"walk":"up","tiles":3}],"screenshot":true}'

# Sequence: step, press, step, screenshot inline as base64 PNG
curl -X POST localhost:8317/macro -d '{"steps":[
  {"step":120},{"press":"start","frames":12},{"step":60}],
  "screenshot":{"scale":2}}'
```

Primitives: `{press, frames}`, `{step}`, `{repeat:{press, frames,
gapFrames}, until, maxIterations}`, `{hold, until, maxFrames}`,
`{walk, tiles}`. Conditions: `stableFrames` (hash unchanged N
frames), `hashChanges`, `hashEquals`, `regionChanges:{x,y,w,h}`,
`framesElapsed`.

Prefer `walk` over `hold` + `framesElapsed` for movement: frames are
time, not steps, and a character facing a wall burns them all.
`walk` holds the direction and counts background scroll (16px = 1
tile, generic shift estimation between rendered frames, centred
sprite excluded), stops after N tiles, and reports `tilesMoved`.
Directional `hold` and `walk` both detect stalls: screen hash
unchanged for 36 frames (or no scroll for 72 frames on `walk`, for
animated screens) ends the step early with `blocked: true` in the
step result and the macro response, and stops the macro so the
agent replans from the screenshot instead of executing blind.
`blocked` means collision: you moved `tilesMoved` tiles, no more.
Non-directional holds keep exact semantics; `stallFrames` on a hold
overrides the threshold (`0` disables). Walk assumes a scrolling
background with a roughly centred character (top-down RPGs); games
where the character moves across a static screen report blocked
with `tilesMoved: 0`.

Turbo stepping skips scanline rendering on intermediate frames (PPU
timing stays exact), renders every 6th frame for spectators and
condition checks (`hashEquals` checks every frame; `walk` renders
every 2nd), and streams those frames during the macro, so movement
is continuous, not snapshots. Turbo is ~3x realtime, which looks
too fast to watch: serve with `--pace 1` to cap macro/step
execution at realtime 59.7fps (`--pace 2` double, default
`--pace max`). Watchable trial: `--realtime --pace 1`. Record
speed: pace max. Pacing is wall-clock only; frames, inputs and
replay are identical at any pace, and the spectator meta line shows
the pace. Response: `framesAdvanced`, `iterations`, `finalHash`,
`conditionMet`/`timedOut`, `blocked`, `tilesMoved`, per-step
results, optional base64 `screenshot`. A timed-out or blocked step
stops the macro. Macros are recorded in the JSONL log as one
command and replay deterministically.

### Run categories: strict vs assisted

Wall-clock claims need declared rules, because the boundary is not
"macros vs buttons" — it is intent-level primitives with feedback
vs blind scripting and turbo. A human holds a direction and watches
tiles pass, feels the bump at a wall, and mashes A until dialogue
ends. The primitives above model exactly that. What a human cannot
do is execute a preplanned 40-step route while thinking about
something else, or fast-forward the game. So two categories:

**Strict** (`serve --strict --realtime`): realtime pace 1 forced,
screenshot-only perception, intent primitives per decision —
`press`, `walk` N tiles, `hold`/`repeat` until a visible condition.
A short intent sequence is strict-legal ("down 1, right 2, up 1, A"):
a human plans a short route while watching, each step executes with
feedback, and a blocked step stops the rest of the sequence
(`blockedStep` reports which). Conditional walk leaves buildings:
`{walk:"down", until:{hashChanges:true}, maxTiles:10}` walks until
the scene changes (map transition, detected as a frame discontinuity
normal scroll cannot explain), `{walk:"down", untilBlocked:true,
maxTiles:10}` walks until collision as success.
Decision latency counts in full: while the agent looks at a
screenshot, the game clock runs. No RAM reading, no pathfinder, no
save-state reloads (`/load` is disabled), no blind frame-count
scripting (`step` / `hold framesElapsed` sequences are rejected), no turbo
(`--pace` above 1 is rejected). Human interventions and chat
messages are still possible with `--copilot`/`--chat`, but they are
counted in run stats and declared; a clean strict run omits both.
Publish the JSONL replay log — it records the run configuration
(strict, pace, copilot, chat) and every command, so anyone can
verify the category and reproduce the session frame-for-frame.
`walk` is strict-legal: walking 3 tiles is something a human does
with one held direction and eyes open; `blocked: true` is feeling
the bump.

Pipelining is strict-legal too, because a human thinks and
executes at the same time: `POST /macro?async=1` queues the next
intent primitive while the current one runs and returns
`{queued, id, queueDepth, queueCap}` immediately; the server
executes the queue sequentially at pace while the agent thinks,
and `GET /queue` reports pending/running/last results (including
`blocked`/`tilesMoved`). The depth cap keeps the feedback loop
honest — strict allows current + next (2), assisted 8 — so the
agent can overlap one decision with execution, not script a route
blind. `/screen.png` always reads the current framebuffer,
mid-execution included. Queued commands are recorded when
executed, in queue order, so replay stays deterministic.

**Assisted / SkyDive** (default serve): multi-step macros, turbo
pace, drop-in co-pilot rescue, chat hints. Faster and more
watchable, and the rescue is the show — but the claim is "agent
plus tools plus audience", not "AI beats human". Declare the
category and the intervention/chat counts with any time.

The agent can narrate like a Twitch host: `POST /thought
{"text":"..."}` posts reasoning to the spectator feed, recorded in
the JSONL log alongside commands (replay skips thoughts). Thoughts
are neither decisions nor interventions.

Spectators can talk back, if you let them: serve with `--chat`
(off by default, like `--copilot`) and the chat box gains an input.
`POST /chat {"text":"...","name":"..."}` (500 chars, 10/min per IP)
broadcasts to the feed, is recorded in the JSONL log (replay skips
chat), and lands in an inbox the agent polls between decisions with
`GET /chat?since=<id>` (monotonic ids, last 200 kept). Chat is a
hint channel: for record runs it counts as assistance, so run stats
carry a separate `chatMessages` count to publish alongside decisions
and interventions. No identity or moderation; the room code is the
only gate, so trusted networks only.

Run management for timed attempts: `/state` and the spectator page
show wall-clock elapsed, agent decisions (press/macro calls), human
interventions (co-pilot presses), chat messages, frames and fps.
`POST /run/reset-stats` zeroes the clock and counters at the start
line. `--autosave state.json` periodically writes whole-machine
state plus run stats (atomic); restart with `--autosave state.json
--resume` to continue the same run after a crash.

Every command is recorded with its frame number to the JSONL log, and
replay re-executes it deterministically, verifying each frame hash:

```bash
pocketwright replay game.gb session.jsonl
```

That is the capture story: share the log, anyone can reproduce the
exact session frame-for-frame. No auth yet, so serve on localhost or a
trusted network only.

### Link cable over the internet

Two instances, one room code. The agent server doubles as a relay:
both players open the [browser player](https://jeremychan.github.io/pocketwright/),
enter the same link room code, and connect — serial bytes swap through
`ws://<server>:8317/link?room=<code>`. Headless/embedder side, the core
exposes `gb.linkTo(otherGb)` for same-process bit-level link and
`gb.setSerialTransport(fn)` + `gb.serial.receiveByte(byte)` for byte
transport over any channel. The relay forwards messages verbatim.

Transport note: spectator frames ride a WebRTC datachannel (werift,
pure TypeScript, cli package only) with WebSocket fallback when UDP is
blocked. Behind NAT pass `--stun stun:host:port` (comma-separated for
several); TURN is not bundled, so symmetric-NAT peers fall back to
WebSocket through the server. A real video track would need a
VP8/H264 encoder with no maintained pure/wasm option for Node, so
frames ride the datachannel in the same palette-RLE encoding.

## Features

- **Models:** DMG, CGB (including DMG-compat mode and double speed), SGB
  (full command set, colorization, 256x224 border, multiplayer joypad)
- **Mappers:** ROM-only, MBC1/MBC1M, MBC2, MBC3 (+RTC), MBC5, MBC6, MBC7,
  MMM01, HuC1, HuC3
- **Deterministic:** same ROM + same inputs = same framebuffer, every run.
  Built for ROM testing the way Playwright is built for web testing
- **Save states** that are plain JSON, **battery RAM** in/out as `.sav`
- **Audio** capture as interleaved stereo Float32 at your sample rate
- **Zero dependencies**, pure TypeScript, runs in browser, Node and Bun

Known limits, honestly: no rewind, SGB BIOS border artwork/intro and SNES-side execution unmodelled,
no cheat support. Current state and approximations are tracked in
[`STATUS.md`](STATUS.md).

## Develop

```bash
pnpm install
pnpm build        # tsc, all packages
pnpm test         # unit tests
pnpm typecheck
npx tsx tools/run-rom-hash.ts --focused   # Mealybug canonical hashes
```

Test ROMs are not committed; see [`docs/third-party.md`](docs/third-party.md)
for provenance and [`CONTRIBUTING.md`](CONTRIBUTING.md) for the accuracy
rules (evidence-first, no ROM detection, no expected-output data).

## Accuracy

**264/264** on the [GBEmulatorShootout](https://gbdev.io/GBEmulatorShootout/)
manifest, measured locally with the upstream scoring basis (258 PASS + 3 INFO
on DMG+CGB = 261/261, plus all 3 SGB rows). This is our own measurement, not an
official result: Pocketwright is not listed upstream, so it makes no ranking
claim. Two runners produce the same number:

- [`tools/shootout-run.ts`](tools/shootout-run.ts) counts emulated frames.
- [`tools/shootout/upstream/run.py`](tools/shootout/upstream/run.py) runs
  upstream's own loop, with its wall-clock polling and deadlines.

The emulator does not look at ROM titles, filenames or contents to change its
behaviour. The one title lookup is the Super Game Boy BIOS palette table, which
real hardware has too.

| Suite | Result |
|---|---|
| Mooneye | 97/97 |
| SameSuite | 68/68 |
| Blargg | 51/51 |
| Mealybug Tearoom | 24/24 pixel-exact |
| CasualPokePlayer (cpp) | 4/4 |
| ashiepaws | 3/3 |
| ax6 | 3/3 |
| daid | 8/9 (+1 INFO) |
| acid | 3/5 (+2 INFO) |

The 3 INFO rows have no reference image upstream, so no emulator can pass them.

Outside the scored manifest, Blargg's `oam_bug/7-timing_effect` also fails.

## License

MIT. The APU is ported from [SameBoy](https://github.com/LIJI32/SameBoy) and the
PPU, CPU timing and bus follow it closely; its notice is in
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). No commercial ROMs, no boot ROMs; bring your own.
