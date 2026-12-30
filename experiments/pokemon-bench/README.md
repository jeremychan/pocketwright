# pokemon-bench (experiment)

No-RAM Pokémon agent harness and benchmark on Pocketwright.
**Principle: pixels + previous observations only.** The agent never reads
game RAM, predefined maps, or collision data. An external evaluator may
score a save/RAM separately; that state never reaches the model.

Pocketwright = emulator, strict transport, replay proof.
pokemon-bench = perception, memory, tools, scoring. Model spends
intelligence on decisions, harness does bookkeeping.

## Architecture

```
Pocketwright serve (strict, pace 1)
  framebuffer PNG -> perception (classifier + OCR)
                  -> spatial memory (explored bitmap, obstacles, graph)
                  -> episodic memory (facts/hypotheses/objective/party)
                  -> loop detector (blocked/oscillation/dialogue/no-progress)
  model adapter   -> one tool call per decision
  executor        -> press/walk/walkUntil/advanceDialogue/... with
                     stopReason outcomes, interrupt on battle/dialogue
```

Components (`src/`): `frame` (PNG decode), `perception`, `ocr`,
`map`, `memory`, `loops`, `executor`, `model`, `eval`, `cli`.

## Categories

| Category | Map | Navigate | RAM |
|---|---|---|---|
| `strict-vision` | explored bitmap, estimated pos | walk intents only | never |
| `vision-navigation` | explored bitmap | A* over explored tiles only | never |
| `assisted` | explored + rescue/chat/turbo (declared) | yes | never |
| `ram` | predefined/full state | yes | baseline only, agent code refuses it |

Navigate to unseen tile or predefined map is forbidden in strict and
vision-navigation (`navigateTo` returns unexplored-or-unreachable).

## Tools for the model

`press`, `walk(direction,tiles)`, `walkUntil(direction,condition)`,
`advanceDialogue`, `waitUntilStable`, `inspectMap`, `remember`.
Every action returns `{requested,moved,stopReason,position,screen,
repeatedFailure,observation}`. Queued movement is polled during
execution; battle/dialogue interrupts remaining intent.

Observation includes screen kind, dialogue OCR, valid directions,
explored ASCII map (`@` you, `#` obstacle, `.` free, `?` unknown),
memory summary, loop warnings. Map storage is tiny (Pallet ~360 tiles);
model sees viewport/summary, harness keeps bitmap for pathfinding.

## Run autonomously (muse-vm)

ROM is bring-your-own, never committed (gitignored). On muse-vm the ROM
lives at:

```
~/pokemon-bench-roms/Pokemon - Red Version (USA, Europe).gb
```

Exact start (mock model dry-run, no API key):

```bash
ssh muse-vm
cd ~/pocketwright   # repo checkout on VM; adjust if elsewhere
git pull
POKEMON_BENCH_ROM="$HOME/pokemon-bench-roms/Pokemon - Red Version (USA, Europe).gb" \
  bash experiments/pokemon-bench/scripts/run-on-vm.sh
```

Real model (OpenAI-compatible):

```bash
POKEMON_BENCH_API_KEY=... POKEMON_BENCH_MODEL=gpt-4o-mini \
POKEMON_BENCH_ROM="$HOME/pokemon-bench-roms/Pokemon - Red Version (USA, Europe).gb" \
MAX_DECISIONS=500 bash experiments/pokemon-bench/scripts/run-on-vm.sh
```

Script verifies ROM sha1, prints Pocketwright `info` (title/model),
starts `serve --model DMG --realtime --strict --copilot --chat` with
record/autosave under `runs/`/`checkpoints/` (gitignored), waits for
`/state`, then runs the autonomous loop. Spectator: http://127.0.0.1:8317/
(on VM; tunnel/tailnet for remote viewing).

Manual two-terminal version:

```bash
node packages/cli/dist/index.js serve "$ROM" --model DMG --realtime --strict --copilot --chat
cd experiments/pokemon-bench
node --import tsx src/cli.ts run --serve http://127.0.0.1:8317 --model mock --max-decisions 200
node --import tsx src/cli.ts eval pallet-exit --runs 5 --model mock
node --import tsx src/cli.ts tasks
```

## Checkpoint evals (dev only)

Tasks: bedroom, oak-encounter, starter, rival-battle, **pallet-exit**,
viridian-mart, parcel-return, forest, brock. Save states/autosaves are
for development/regression only; final autonomous recording starts from
power-on with checkpoints disabled. Metrics per run: success, decisions,
elapsed, cost, stopReason; summary success rate/means.

**Next benchmark:** Pallet north exit → Viridian Pokémon Centre,
5 consecutive runs, no human intervention. Compare strict-vision vs
vision-navigation vs +memory/loop warnings.

## Model adapters

`ModelAdapter.decide(observation, tools) -> {tool,args,thought}`.
Built in: `MockModel` (CI/dry-run, scripted or north/advance heuristic),
`OpenAICompatibleModel` (`POKEMON_BENCH_MODEL/BASE_URL/API_KEY`, JSON
tool reply, token usage tracked). Any provider can implement the
interface; observation is text+ASCII map by default, vision wrappers can
attach the screenshot PNG from serve.

## Tests

```bash
cd experiments/pokemon-bench
node --import tsx --test tests/*.test.ts
../../node_modules/.bin/tsc --noEmit -p tsconfig.json
node --import tsx examples/mock-run.ts
```

Synthetic frames cover classifier, OCR, map stitching/A*, memory,
loop detector, executor mock serve, autonomous mock run, PNG decode.
No ROM needed for CI.

## Limits (honest)

- OCR: Gen-1 A-Z glyph templates extracted from a real nickname-grid
  screenshot; lowercase/digits still approximate, dialogue keyword
  matching targets uppercase names/menus.
- Classifier tuned on real frames: title/menu/choice/nickname/dialogue/
  battle/transition. Indoor overworld with black bands can still
  classify menu/choice; planner gates use dialogue text/mapId/features.
- Scripted planner (`--model planner`, category scripted-planner, no
  API key, no RAM/predefined maps): phase state machine over harness
  observations with per-phase decision budgets (interrupts included),
  gated abort on budget, waypoint march-on recorded in phase metrics,
  terminal done/stuck, runAutonomous done-loop guard. Sequence executor
  perceives between intents, updates spatial pos/map per step/walk,
  interrupts on battle/dialogue/YES-NO, waits out warp transitions.
- Live muse-vm fresh-start runs (strict DMG pace1, 2026-12-30):
  planner68 reached Viridian Mart interior in 229 planner decisions /
  325s (advanceDialogue 10, sequence 218; map map-2 pos [3,14],
  boundaries 62, graph 2 edges, failed 4) vs planner42 baseline
  1200 decisions / advanceDialogue 972 / pos [0,0] done-loop.
  Autonomous Viridian Pokemon Centre heal not yet demonstrated:
  centre-door enters Mart, centre-heal verification now requires
  CENTER/HEAL dialogue and aborts stuck instead of false done.
- Position is scroll/walk-estimated; drift possible, confidence exposed,
  relocalise on transition. Viewport stitching marks visible tiles free,
  dense dark tiles tentative obstacle; blocked walk is ground truth.
- Interrupt polls perception during async walk; server queue cannot be
  cancelled mid-macro yet, so interruption discards further intent and
  reports stopReason rather than pre-empting current macro.
- Success checks for eval tasks are hints; evaluator wiring per task
  (observation-based) is next, external save scoring stays separate.

## HN showcase notes

Hook: verified, replayable, no-RAM Pokémon benchmark. Prior runs mostly
RAM-fed (Claude/Gemini) or vision-claimed but unverified (GPT). Proof
needed before posting: badge 1 strict run with replay JSONL, map/memory
visible in spectator, interventions counted, category declared.
Do not claim faster-than-human until strict wall-clock data supports it.
