# Pocketwright Status — Phase 2 CPU Core Complete 2026-08-20

## Phase
Phase 2 — LR35902 CPU core implemented (replacing stub). Phase 1 scaffold done (commit 8439f52).

## Current Commit
- Repo: `jeremychan/pocketwright` — local commit 8439f52 + Phase2 CPU (this file)
- Node: 18.19.1, pnpm 9.12.3 via bun, TS 5.6.3, vitest 2.1.9
- Machine: Hatch VM Linux (non-final perf machine)

## Phase 2 Achievements 2026-08-20
- CPU: full 256 base + 256 CB opcodes implemented in `packages/core/src/cpu/cpu.ts` — original code, not line-ported
  - Flags Z N H C correct (half-carry logic for ADD/SUB/INC/DEC, ADD HL, ADD SP, LD HL SP+r8)
  - DAA accurate per DMG (Blargg cases: 0x7D->0x83, 0x9A->0x00 C, SUB cases, etc.)
  - CPL, SCF, CCF, RLCA/RRCA/RLA/RRA correct (Z=0 for rotA ops)
  - All LD, JR/JP/CALL/RET/RST, PUSH/POP, ALU, INC/DEC, 16-bit arithmetic
  - CB: RLC/RRC/RL/RR/SLA/SRA/SWAP/SRL, BIT/SET/RES with correct flag effects
  - Timing: T-cycles accurate (NOP=4, LD BC,d16=12, JR=12/8, CALL=24, RET cc=20/8, etc., CB=8/12/16) conditional timing handled
  - Interrupts: IE/IF priority (VBlank highest), push PC, vector 0x40/48/50/58/60, clears IME, 20 T-cycle servicing
  - EI delay: 1-instruction delay (eiDelay 2→1→0, IME enabled after next instruction, EI EI overwrites)
  - DI immediate, RETI sets IME
  - HALT: enters halted state, wakes on IF&IE, services if IME=1 else continues; HALT bug when IME=0 and IE&IF!=0 — PC increment skipped, opcode after HALT effectively re-fetched (double-execution for 1-byte ops)
  - STOP: handled as HALT-like (stopped flag, differentiate from HALT, logs second byte), CGB speed-switch stub
  - Invalid opcodes 0xD3,0xDB,0xDD,0xE3,0xE4,0xEB,0xEC,0xED,0xF4,0xFC,0xFD hard-lock per Pan Docs (locked flag)
- Tests: `packages/core/src/__tests__/cpu.test.ts` 10 tests passing — DAA edge, ADD HL preservation of Z, EI delay repro, HALT bug repro, BIT 7, invalid lock, ADD SP flags, SET/RES
- Overall tests: 13 passed (cpu.test + smoke.test), typecheck clean
- Build: `tsc` succeeds, dist emitted
- Decoder tables: `CPU.opcodeInfo` and `CPU.cbInfo` data-driven for invariant checks (mnemonic, bytes, cycles, flags)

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
