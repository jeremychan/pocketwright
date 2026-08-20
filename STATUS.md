# Pocketwright Status — Phase 1 (Foundation) Complete 2026-08-20

## Phase
Phase 1 scaffold — monorepo, TS config, package skel, docs, CI, shootout reference clone, research baselines.

## Current Commit
- Repo: `jeremychan/pocketwright` — local commit WIP
- Node: 18.19.1, pnpm 9.12.3 via bun, TS 5.6.3
- Machine: Hatch VM Linux (non-final perf machine)

## Research Completed 2026-08-20
- GBEmulatorShootout: https://github.com/energeticbark/gbemulatorshootout — cloned to `tools/shootout-reference`
- Browser-native TS candidates:
  - `thecodeboss/gbemu` — TS, pnpm, Preact, Worker+Comlink, Vite, Tailwind, test ROM Mooneye+Blargg, MIT, demo gb.thecodeboss.com — primary Goal A competitor
  - `davisernst04/typescript_gameboy_emulator` — TS core, npm `typescript-gameboy-emulator`, BigInt64Array timing, browser+Node, active 20d ago, MIT, no APU/limited CGB
  - `roblouie/gameboy-emulator` — TS zero-deps, ImageData callback, gamepad/keyboard, npm `gameboy-emulator`
  - `torch2424/wasmBoy` AssemblyScript->WASM not TS-native but in browser shootout
  - `binjgb` C->WASM, cycle-accurate, passes many timing tests

- Test suites via GBEmulatorShootout/docs: Blargg, Mooneye, SameSuite, dmg-acid2/cgb-acid2/cgb-acid-hell, MBC3 RTC, daid, Bully/Strikethrough, Mealybug Tearoom, CasualPokePlayer, plus c-sp/gameboy-test-roms aggregate v7.0

## Docs Produced
- `docs/architecture.md` — block diagram, timing model, packages, determinism
- `docs/baseline.md` — template + competitor table + reproducibility
- `docs/accuracy.md`, `docs/third-party.md`
- `docs/decisions/0001-pnpm-monorepo.md`, `0002-worker-comlink.md`
- `docs/hardware-notes/timer-edge.md`, `ppu-stat.md`, `cpu-halt.md`

## Scaffolding
- Root: package.json pnpm@9.12.3, pnpm-workspace.yaml, tsconfig.base.json, .gitignore, .github/workflows/ci.yml, README.md, LICENSE TODO, STATUS.md
- Packages: @pocketwright/core (GameBoy, CPU skel, Bus, PPU 456*154, Timer edge, APU skel, Joypad, Cartridge MBC1 skeleton, Serial stub, cli accuracy+benchmark), @pocketwright/test (Playwright-like), @pocketwright/cli/debugger/web placeholders
- Tools: shootout-reference cloned, shootout/differential/trace/minimise READMEs
- Tests: accuracy/fixtures/regression/integration/generated
- Benchmarks: README + results/
- Metrics: metrics/accuracy.json scaffold

## Build / Scripts
- `pnpm install` works via bun wrapper
- `pnpm typecheck` goal passes on placeholders
- `pnpm test` vitest placeholder
- `pnpm test:accuracy` stub No ROMs yet
- `pnpm benchmark` nop sled 600 frames

## Milestones (prompt §26)
- M1 functional: NOT DONE — need full CPU table, bus blocking, PPU real render, input, accuracy harness loading real ROMs
- M2 serious: NOT DONE
- M3 best browser-native: NOT DONE — waiting baseline filled with reproducible wins
- M4 top-tier: NOT DONE
- M5 platform: NOT DONE

## Next Largest Failure Clusters (projected)
1 CPU table + flags DAA
2 Interrupts EI delay HALT bug STOP
3 Timer edge/overflow DIV write zero
4 MBC1/3/5 banking RTC
5 PPU STAT LY/LYC OAM sprites
6 FIFO fetcher mid-scanline
7 DMA HDMA locking CGB VRAM/WRAM
8 APU frame seq sweep length wave
9 Deterministic record/replay seeded init
10 Save-state versioning round-trip fuzz

## Blockers
- Node18 vs pnpm10 incompat using pnpm9 workaround OK
- No test ROMs committed (needs fetch script Phase2)
- PPU FIFO dot-level required for top Mooneye tests — ADR needed
- CGB double-speed timer ambiguous — verify vs SameBoy MIT reference

## Anti-cheat
No ROM SHA detection, no test-suite branching, same code path bench vs user.
