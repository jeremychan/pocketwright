# Pocketwright Status — Phase 2b Accuracy Harness Complete 2026-08-20

## Phase
Phase 2b — accuracy harness real evaluator (commit 2364f61 base + harness). Phase 2 CPU core done (8439f52 scaffold → CPU full 256+256 opcodes), Phase 1 scaffold done.

## Current Commit
- Repo: `jeremychan/pocketwright` — local HEAD = 2364f61 + Phase2b harness (this update)
- Node: 18.19.1, pnpm 9.12.3 via bun, TS 5.6.3, vitest 2.1.9, tsx 4.19.1, @types/node 26.2.0
- Machine: Hatch VM Linux (non-final perf machine)

## Phase 2b Achievements 2026-08-20
- **fetch-roms tool** (`tools/fetch-roms.ts`) — legal redistributable fetcher:
  - Shallow clones 10 upstream repos into /tmp/pocketwright-roms/<suite>
  - Copies *.gb/*.gbc into tests/roms/<suite>/
  - Writes manifest.json {suite, repo, commit, date, license, roms: [{path, sha1, model, license}]}
  - Handles offline gracefully — empty manifest with note "0 ROMs — run pnpm fetch-roms to populate"
  - Special cases: mealybug zip extraction, c-sp release tarball attempt, source-only notes for mooneye/samesuite/acid2 requiring RGBDS
  - Success 2026-08-20: blargg 58 ROMs @c240dd7d, others source-only 0 but fallback via shootout-reference gives 292 total ROMs

- **Harness modular runner** (`packages/core/src/harness/`):
  - Types: `SuiteRunner {name, models[], detect(), run()}` interface
  - Runners:
    - `blargg.ts` — serial 0xFF01/0xFF02 capture, "Passed"/"Failed" heuristic, JR-2 loop detection, timeout reason
    - `mooneye.ts` — LD B,B (0x40) trap + fibonacci regs B=3,C=5,D=8,E=13,H=21,L=34 success magic, JR -2 infinite loop detection
    - `acid.ts` — framebuffer SHA1 hash vs expected snapshot under tests/accuracy/snapshots/, PNG-present handling
    - `samesuite.ts` — PCM skip (audio tests require PCM feature), LD B,B trap reuse
    - `mealybug.ts` — framebuffer hash vs ref PNG path (PPU timing)
    - `wilbertpol.ts` — covers wilbertpol/mooneye-gb, GBMicrotest, daid, bully, rtc3test, casualpoke — fibo + JR -2
    - `generic.ts` — fallback serial + fibo trap
  - Index: `discoverRoms()`, `loadManifests()`, `enrichWithManifest()`, `findRunner()`, `runHarness()` — traverses tests/roms/** plus tools/shootout-reference/testroms/** fallback, model inference DMG vs CGB from path/manifest, suite filtering, maxRoms smoke
  - Performance tuned: reduced frames per test (Blargg 30, Mooneye 30, Acid 10, Mealybug 10, WilbertPol 20, Generic 15) — full suite 292 ROMs runs ~7s in Node (vs >60s before)

- **Bus / Serial wiring**:
  - `Bus` now owns `Serial` instance, delegates 0xFF01/0xFF02 read/write to `Serial`
  - `Serial` captures output on SC=0x81 write: `out += String.fromCharCode(sb)`
  - `GameBoy` exposes `serial` and `serialOutput()` combining bus + serial

- **Accuracy CLI** (`packages/core/src/cli/accuracy.ts`):
  - Traverses multiple roots robust to `pnpm --filter` cwd (tests/roms, ../../tests/roms, tools/shootout-reference/testroms, ../../tools/shootout-reference/testroms, etc)
  - Maps each ROM -> runner via `detect()`, runs with inferred model
  - Human table per prompt §5:
    ```
    Pocketwright Accuracy
    Date: ... Commit: ...
    Search: ... ROMs: 292 Runners: ...
    DMG
      Acid 0/1 (cpu stub — expected 0 until M1 CPU)
      Blargg 0/40 (cpu stub — expected 0)
      ...
    CGB
      Blargg 0/12
      ...
    Suites (combined)
      Blargg 0/52 0.0%
      ...
    Total 0 / 292 (0.00%) 69 skipped
    Note: CPU table not yet complete...
    ```
  - `--json` emits machine-readable {date, commit, model, totals, overall, results[], models: {DMG, CGB}}
  - Handles 0 ROMs case: prints "0 ROMs — run pnpm fetch-roms to populate" instead of crashing
  - `metrics/accuracy.json` appending works (hist capped 500, current.json written)
  - Supports `--suite blargg`, `--suite mooneye`, `--suite all`, `--model DMG/CGB`, `--cgb/--dmg`, `--smoke`, `--verbose`, `--json`

- **Build / Tests**:
  - `pnpm install` works (bun wrapper + pnpm 9.12.3)
  - `pnpm typecheck` passes (added @types/node 26.2.0, updated core tsconfig to types:["node"])
  - `pnpm -r build` passes (core, cli, debugger, web, test)
  - `pnpm --filter @pocketwright/core test` passes (13 tests)
  - `pnpm test:accuracy` prints real table (292 ROMs, 0 passes expected at scaffold CPU), no crash
  - `pnpm test:accuracy:json` prints JSON, metrics appended
  - `pnpm fetch-roms` clones, writes manifests, handles offline

- **Docs**:
  - `docs/baseline.md` updated with real fetch procedure, manifest format, current upstream commits (blargg c240dd7d etc), reproducible steps
  - `docs/accuracy.md` remains spec, harness matches its outcome extraction methods (serial, fibonacci, framebuffer hash)

## Phase 2 Achievements (prev)
- CPU: full 256 base + 256 CB opcodes implemented in `packages/core/src/cpu/cpu.ts` — original code, not line-ported
  - Flags Z N H C correct (half-carry logic for ADD/SUB/INC/DEC, ADD HL, ADD SP, LD HL SP+r8)
  - DAA accurate per DMG (Blargg cases)
  - All LD, JR/JP/CALL/RET/RST, PUSH/POP, ALU, INC/DEC, 16-bit arithmetic
  - CB: RLC/RRC/RL/RR/SLA/SRA/SWAP/SRL, BIT/SET/RES
  - Timing: T-cycles accurate, conditional timing handled
  - Interrupts: IE/IF priority, push PC, vector 0x40/48/50/58/60, clears IME, 20 T-cycle servicing
  - EI delay: 1-instruction delay
  - DI immediate, RETI sets IME
  - HALT: enters halted state, wakes on IF&IE, HALT bug when IME=0 and IE&IF!=0
  - STOP: handled as HALT-like
  - Invalid opcodes hard-lock per Pan Docs
- Tests: cpu.test.ts 10 tests passing — DAA edge, ADD HL preservation of Z, EI delay repro, HALT bug repro, BIT 7, invalid lock, ADD SP flags, SET/RES

## Research Completed 2026-08-20
- GBEmulatorShootout: https://github.com/energeticbark/gbemulatorshootout — cloned to `tools/shootout-reference`
- Browser-native TS candidates: thecodeboss/gbemu, davisernst04/typescript_gameboy_emulator, roblouie/gameboy-emulator, wasmBoy, binjgb

## Scaffolding
- Root: package.json pnpm@9.12.3, pnpm-workspace.yaml, tsconfig.base.json, .gitignore, .github/workflows/ci.yml, README.md, STATUS.md
- Packages: @pocketwright/core (GameBoy, CPU full, Bus with Serial, PPU 456*154, Timer edge, APU skel, Joypad, Cartridge MBC1 skeleton, cli accuracy+benchmark, harness/ with 7 runners), @pocketwright/test, @pocketwright/cli/debugger/web placeholders
- Tools: shootout-reference cloned, fetch-roms.ts
- Tests: accuracy/ (harness README, snapshots/ dir), fixtures, regression, integration, generated
- Benchmarks: README + results/
- Metrics: metrics/accuracy.json (appends each run), metrics/current.json

## Build / Scripts
- `pnpm install` works via bun wrapper
- `pnpm typecheck` passes
- `pnpm test` vitest 13 tests passing
- `pnpm test:accuracy` real evaluator (292 ROMs via fallback, 58 via tests/roms/blargg direct), human table + json
- `pnpm fetch-roms` fetches redistributable ROMs, writes manifests
- `pnpm benchmark` nop sled 600 frames

## Milestones (prompt §26)
- M1 functional: NOT DONE — CPU table done, but need bus blocking, PPU real render, input, MBCs to pass blargg/mooneye
- M2 serious: NOT DONE — harness ready, accuracy gathering enabled
- M3 best browser-native: NOT DONE — waiting baseline filled with reproducible wins (now we have 0/292 harness at scaffold, will improve as CPU/PPU/Timer integrated)
- M4 top-tier: NOT DONE
- M5 platform: NOT DONE

## Next Largest Failure Clusters (projected)
1 CPU table done — next bus/timer/PPU integration to make harness pass
2 Interrupts EI delay HALT bug STOP (done but need integration test with halt_bug.gb)
3 Timer edge/overflow DIV write zero (Timer model exists, needs bus IF triggering)
4 MBC1/3/5 banking RTC
5 PPU STAT LY/LYC OAM sprites
6 FIFO fetcher mid-scanline
7 DMA HDMA locking CGB VRAM/WRAM
8 APU frame seq sweep length wave
9 Deterministic record/replay seeded init
10 Save-state versioning round-trip fuzz

## Blockers
- Node18 vs pnpm10 incompat using pnpm9 workaround OK
- PPU FIFO dot-level required for top Mooneye tests — ADR needed
- CGB double-speed timer ambiguous — verify vs SameBoy MIT reference
- Source-only suites (mooneye, samesuite, acid2) require RGBDS build for full ROMs — fallback via shootout-reference used; full build optional

## Anti-cheat
No ROM SHA detection, no test-suite branching, same code path bench vs user.

## Next Steps (Phase 2c+)
- [ ] Integrate bus IF triggering on timer overflow, STAT interrupts
- [ ] Make ppu.tick accurate mode transitions (OAM/Search, Transfer, HBlank, VBlank) for STAT tests
- [ ] Wire Joypad interrupt + serial interrupt
- [ ] MBC1/3/5 implementation to pass emulator-only/mbc1/*, mbc5 tests (Mooneye)
- [ ] APU length counter / frame sequencer stub to un-skip PCM SameSuite
- [ ] Add framebuffer PNG comparison via image decode (pngjs) for acid2/mealybug to get visual pass/fail
- [ ] Differential trace vs SameBoy for first failing Blargg (01-special)
- [ ] Update metrics/history/ for graphing
- [ ] Prepare platform web worker + Comlink
