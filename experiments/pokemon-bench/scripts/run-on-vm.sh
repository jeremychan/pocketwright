#!/usr/bin/env bash
# Autonomous pokemon-bench on muse-vm. ROM bring-your-own, never committed.
set -euo pipefail
ROM="${POKEMON_BENCH_ROM:-$HOME/pokemon-bench-roms/Pokemon - Red Version (USA, Europe).gb}"
MODEL="${POKEMON_BENCH_MODEL:-mock}"
MAX="${MAX_DECISIONS:-200}"
cd "$(dirname "$0")/../../.."   # pocketwright repo root
test -f "$ROM" || { echo "ROM not found: $ROM (set POKEMON_BENCH_ROM)"; exit 1; }
echo "ROM: $ROM"; sha1sum "$ROM" || shasum "$ROM"
pnpm build >/dev/null 2>&1 || npx tsc -b packages/core packages/cli || true
node packages/cli/dist/index.js info "$ROM" || true
node packages/cli/dist/index.js serve "$ROM" --model DMG --realtime --strict --copilot --chat \
  --record experiments/pokemon-bench/runs/trial.jsonl \
  --autosave experiments/pokemon-bench/checkpoints/autosave.json &
SERVE_PID=$!; trap 'kill $SERVE_PID' EXIT
mkdir -p experiments/pokemon-bench/runs experiments/pokemon-bench/checkpoints
for i in $(seq 1 30); do curl -sf http://127.0.0.1:8317/state && break || sleep 1; done; echo
cd experiments/pokemon-bench
node --import tsx src/cli.ts run --serve http://127.0.0.1:8317 --model "$MODEL" --max-decisions "$MAX"
