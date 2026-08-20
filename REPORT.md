# REPORT.md — Pocketwright Autonomous Build Evidence (Phase 1 Scaffold)

> Must contain reproducible evidence rather than marketing claims per §28. This is Phase 1 foundation — no emulator claims yet.

## Accuracy Comparison — Fresh Reproduction (NOT claiming victory)

Date: 2026-08-20
Machine: Hatch VM Linux (non-final — benchmarks require bare-metal)

Only scaffold score available. Real benchmarks require full CPU etc and ROM integration in Phase 2, then fresh runs via `tools/shootout-reference/main.py`.

| Emulator | DMG | CGB | Overall | Version/Commit |
|---|---|---|---|---|
| Pocketwright | 0 / 0 | 0 / 0 | 0% (scaffold NOP loop) | local scaffold `0.1.0` |
| SameBoy | TBD | TBD | TBD | TBD — fetch via `git clone LIJI32/SameBoy && cmake` |
| mGBA | TBD | TBD | TBD | TBD |
| Gambatte-Speedrun | TBD | TBD | TBD | TBD |
| binjgb (WASM browser) | TBD | TBD | TBD | binji/binjgb — C → WASM |
| thecodeboss/gbemu (TS) | TBD | TBD | TBD | https://github.com/thecodeboss/gbemu |
| davisernst04 TS emu | TBD | TBD | TBD | https://github.com/davisernst04/typescript_gameboy_emulator |
| roblouie TS emu | TBD | TBD | TBD | https://github.com/roblouie/gameboy-emulator |
| wasmBoy (AssemblyScript) | TBD | TBD | TBD | https://github.com/torch2424/wasmBoy |

No claim made — infrastructure only.

## Test-suite Breakdown

Target harness: `pnpm test:accuracy`

Current placeholder output:
```
Pocketwright Accuracy (DMG)
Date: 2026-08-20T...
Commit: dev
No accuracy ROMs integrated yet.
Total 0 / 0 (0%)
```

Phase 2 will integrate:
- Blargg cpu_instrs 01-11, instr_timing, mem_timing, mem_timing-2
- Mooneye acceptance/ bits/mem_timing..., mts/lcdon_real_timing
- SameSuite / wilbertpol MooneyeGB additionals
- Mealybug, dmg-acid2, cgb-acid2, cgb-acid-hell
- MBC, timer (AGE), HALT, IE push, RTC.

Metric history stored in `metrics/accuracy.json` appended per run. Current history length 1 (scaffold).

## Browser-native Comparison

Goal A: must outperform every TS-native emulator on public accuracy suite.

Candidates researched 2026-08-20 (browser.search):

- thecodeboss/gbemu — TS+native highest quality IMHO, explicit Mooneye+Blargg + pnpm => directly relevant.
- davisernst04 — TS isolated core, timing-aware, Node+Browser.
- roblouie — zero-deps TS.

No scores yet — Phase 2 will produce side-by-side fresh accuracy on same machine same ROM commits.

## Performance

Current benchmark nop sled:
```
ts-node core bench 600 frames → ~<10ms / 600 frames due to stub, not realistic.
```
Real perf requires full instruction fetch/decode/execute + PPU full-mix.

Target hardware final (Safari 17+, Chrome 126+, Firefox 126+): modern desktop M2, Intel i7-12700, plus mid-range Android for mobile Safari/Chrome.

Repro cmd (once implemented):
```
pnpm --filter @pocketwright/core benchmark
# or
pnpm benchmark
cat benchmarks/results/bench-*.json | jq -s 'sort_by(.date)|.[]|[.fps,.cyclesPerSec]'
```

## Architecture (summary)

Original design per docs/architecture.md, not ported. Cartridge(MBC1/2/3/5/RTC skel) → CPU(LR35902 skel) → Bus (0x0000-FFFF) → PPU(456*154 scanline placeholder, framebuffer Uint8Array RGBA), Timer(edge), APU(skel), Joypad, Serial, DMA. Deterministic seed/injectable clock, serialization versioned, record/replay API skeleton.

Package boundaries enforced: core/headless contented, web/debugger import core as dep (not copy), test Playwright-like API on top of core.

See ADR: pnpm monorepo, Worker+Comlink.

## Agent History

- 2026-08-20 initial clone: empty repo via https fallback (git@ ssh DNS fail)
- Phase 1 subagent (this): researched GBEmulatorShootout + browser emulators via browser.search/open, cloned energeticbark/gbemulatorshootout to tools/shootout-reference, created mo box scaffolding per prompt §19 pragmatic, wrote architecture.md (original), baseline.md template, accuracy.md, third-party.md, ADRs, hardware-notes, tools/* READMEs, benchmarks/README, tests/*, metrics/accuracy.json, STATUS.md, REPORT.md (initial), CI workflow, package.json pnpm@9.12.3 (Node18 compat workaround).

Major bugs discovered: none yet (scaffold). Hardest anticipated: timer edge, HALT bug, PPU FIFO STAT.

Accuracy progression: 0 → 0 (waiting real impl). To graph: `metrics/accuracy.json`.

Approximate autonomous work: 4h estimated Phase1 research + scaffold.

## Limitations (honest)

- CPU only NOP, no real SM83 table → all tests fail.
- PPU no FIFO, no sprites priority real, no STAT IRQs mid-dot.
- Timer not validated vs Mooneye rapid_toggle.
- No MBC3 RTC, no save RAM IDB, no audio.
- No differential oracle wiring.
- No test ROMs downloaded (licence safe but prevents CI smoke from passing).
- CI workflow not verified on GitHub remote (no push).
- Benchmark not realistic.
- Safari mobile not verified.

Never hidden — next agent must fix iteratively class-of-failures first, not cherry-pick.

## Next Step

Phase 2 CPU full implementation → first Mooneye ROM pass, then Blargg, then expand to Mealybug/Acid, differential tooling, performance audit, web app only after major accuracy.

Per prompt §29 loop: measure → analyse failures → highest-leverage cause → research → implement → regression → re-run → record → commit → repeat.

Do not declare victory until fresh reproducible evidence per §28.
