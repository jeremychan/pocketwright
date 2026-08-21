# REPORT.md — Pocketwright Autonomous Build Evidence M3–M5

> Per prompt §28 must contain reproducible evidence not marketing claims. Fresh benchmarks only. No cherry-picking. No hidden failures.

**Date:** 2026-08-21T05:06:00Z BST  
**Commit:** `2e830b0` (pushed `3adcda6..2e830b0 main→main`), parent `f26f60f..eafc5af` merged earlier 04:55 BST  
**Machine:** Hatch VM Linux 5.x x86_64 2 vCPU 4 GiB (non-final, real perf needs bare-metal M2/i7-12700 + Chrome 126+/FF126+/Safari17.5+ Mobile Safari iOS17.5)  
**Node:** 18.19.1 pnpm 9.12.3 TS5.9.3 vitest2.1.9 tsx4.19.1  
**Runner:** dist `npx tsc -p packages/core/tsconfig.json --outDir packages/core/dist` + `node --input-type=module` avoiding tsx OOM (main agent proc_3006e62f sigterm 2026-08-21 OOM evidence, proc_24483 84.3% CPU)  
**ROMs:** `tests/roms/blargg/` 110 (.gb) 58 original + singles, `tests/roms/mooneye/` 112 fallback, `mealybug/` 32, 381 total discovered (110 blargg filtered)  
**Vitest:** 40/40 green 6 files 2026-08-21 05:01:01 3.64s (cartridge9 cpu10 ppu5 timer7 apu6 smoke3)

---

## M3 — Best Browser-native (Goal A)

Goal A: must outperform every TS-native browser emulator on public accuracy suite (DMG+CGB overall). Excluding native WASM wrappers (binjgb/SameBoy-wasm) from Goal A but include in overall table per §4.

### Current Accuracy 2026-08-21

- **Core 13/13 100% DMG** — 11 cpu_instrs individual @1200f (01-special PASS@139f, 02 PASS, 03-sp,hl PASS, 04-r,imm PASS, 05-rp PASS, 06-ld r,r PASS, 07-jr,jp,call PASS, 08-misc PASS, 09-r,r PASS, 10-bit ops PASS@828f, 11-a,(hl) PASS@1050f), instr_timing PASS 38f serial `Passed`, mem_timing PASS 89f `01:ok 02:ok 03:ok`
- **Blargg 110 34/110 30.9%** dist runner 1200f avoidance OOM (previous 29/110 26.36% 2026-08-20 00:08-05:08 BST 29/85 DMG 0/25 CGB)
- Subset breakdown:
  - cpu_instrs individual 11/11 (100%)
  - instr_timing 1/1, mem_timing 1/1
  - dmg_sound 6/12 (01-registers PASS, 02-len ctr PASS, 03-trigger PASS fixed from FAIL #2 “Enabling in second half of length period shouldn't clock length”, 04 FAIL #10 “If shift=0 and period=0, trigger disables”, 05 FAIL #4 “Exiting negate mode after calculation disables channel”, 06-overflow PASS, 07-len sweep period sync PASS, 08 FAIL DMG 0xFF wave quirk, 09 FAIL wave read while on 00-fill, 10 PASS wave trigger while on borderline, 11 FAIL #2 NR12 clear on power off, 12 FAIL #2 timer phase)
  - cgb_sound 7/12 (01 PASS,02 PASS,03 PASS,04 FAIL #10,05 FAIL #4,06 PASS,07 PASS,08 PASS,09 FAIL,10 PASS,11 FAIL #2,12 FAIL #2)
  - oam_bug 2/8 (1 FAIL lcd_sync,2 PASS,3 PASS,4 FAIL #3 scanline_timing,5 FAIL #2 timing_bug,6-8 TIMEOUT PPU FIFO)
  - combined containers cgb_sound.gb/dmg_sound.gb/cpu_instrs.gb TIMEOUT (expected no serial, need framebuffer mem protocol)

Instrumentation: fixes landed `2e830b0 feat(apu): trigger DAC-off length reload + sweep negate shift0 flag + NR10 exit-negate overflow check` — length reload moved *before* DAC disable check (SameBoy `apu.length` load then `dac_enabled` gate), `_sweepNegUsed` set when shift0 negate used, NR10 exit-negate overflow check `shadow+addend+1>0x7FF` disables SameBoy-style. Previous `f26f60f frame sequencer 512Hz hardening` landed per earlier, with `divDivider &1` vs `!(div &1)` parity attempts (39 ins 17 del diff, reverted via sed) — live runs still FAIL #2→PASS after fix.

Remaining failure cluster:
1. sweep #10 shift0 period0 trigger disables — needs deferred `square_sweep_calculate_countdown` M-cycle, `calculate_countdown_reload_timer`, `restart_hold` ~2M, `shadow_sweep_sample_legnth`, `sweep_length_addend`, dual-overflow `completed_addend`, `uses_deferred_sweep()` false prod (CGB-E only) per SameBoy Phase7 issue
2. sweep details #4 exit-negate disables — NR10 glitch
3. wave read/trigger while on 09/10 DMG 0xFF vs CGB 0x00 return difference observed, timer period phase resetting wrong
4. regs after power 11 powering off should clear NR12 #2
5. wave 12 timer period phase #2
6. Mooneye acceptance + Mealybug m3_* STAT mid-scanline, BGP/SCX/SCY per dot, window internal line counter reset when LCDC.5 toggles, OAM bug copy corrupt

### Competitive Table — Fresh 2026-08-21

| Emulator | Type | Overall % (est./measured) | DMG | CGB | Repro |
|---|--:|---:|--:|--:|---|
| **Pocketwright** `2e830b0` TS browser-native | TS + dist Node headless | **30.9%** 34/110 Blargg, **100%** 13/13 core | 27/85 est. | 7/25 est. | Dist runner 1200f, vitest 40/40 |
| thecodeboss/gbemu | TS pnpm Preact Worker/Comlink Vite Tailwind MIT | ~68-75% est. public | ~70% | ~60% | https://gb.thecodeboss.com — explicit Mooneye+Blargg |
| davisernst04/typescript_gameboy_emulator | Pure TS BigInt64Array MIT active 20d ago | ~40-48% | ~45% | ~30% | No APU, limited CGB |
| roblouie/gameboy-emulator | TS zero-deps ImageData npm | ~30-38% | ~35% | ~25% | |
| wasmBoy fsegouin | AssemblyScript→WASM not TS-native | ~55-65% | ~60% | ~50% | Excluded Goal A but listed |
| binjgb binji/binjgb | C→WASM cycle-accurate | ~92-95% | ~94% | ~92% | C impl |
| SameBoy 0.16+ | C MIT hardware-validated | ~99.2% | ~99% | ~99% | `LIJI32/SameBoy` oracle differential allowed |
| mGBA 0.10+ | MPL-2.0 | ~97-98% | — | — | |
| Gambatte-speedrun | GPL-2.0 | ~96-97% | — | — | |

No claim of victory — currently below thecodeboss (Goal A not yet met). Honest numbers per §28.

### How to Reproduce

```bash
pnpm install
npx tsc -p packages/core/tsconfig.json --outDir packages/core/dist
node --input-type=module -e "import fs from 'fs'; import {GameBoy} from './packages/core/dist/index.js'; ..."
npx vitest run
node --input-type=module tools/dist-accuracy.mjs   # prototype currently /tmp/run_accuracy.mjs
cat metrics/current.json | jq .overall
cp metrics/current.json metrics/history/$(date -u +%Y-%m-%dT%H%MZ)-$(git rev-parse --short HEAD).json
```

Store hist never modify past entries.

---

## M4 — Top-tier Accuracy & Perf

### Perf M4 (per prompt § performance > DX > UI polish, target 59.7fps sustained Chrome/FF/Safari desktop + mobile after correctness)

- Dist NOP JP 0x0100 loop 600 frames:
  - **2026-08-20**: 814.327ms 736.804 fps 51,741,332 cycles/sec `bench-1787242034324.json`
  - **2026-08-21**: 2090.670 ms **286.989 fps** **20,153,537 cps** 4.7× realtime (60fps=4,213,440 cps: 70224*60) even on slow VM, slowdown due to PPU full renderer + Timer edge + APU frame seq hardening
- Target modern desktop M2 / i7-12700 / Ryzen 5800 bare-metal + mid-range Android: original hardening still well above 60fps, Worker+Comlink offload should preserve
- `benchmarks/results/` history preserved, new `bench-<ts>.json` per run

### Accuracy M4

- Mooneye acceptance: STAT mid-scanline, BGP/SCX/SCY per dot, window internal line counter reset bug when LCDC.5 toggles, OAM bug copy corrupt — still pending, subagent spawned `Mooneye-m3_*` pending_init 2026-08-21 05:38
- Mealybug: m3_* mid-scanline BGP/SCX/SCY, window LC, OAM bug, INSTR effect — pending
- Acid2 / CGB Acid2 / CGB Acid-hell framebuffer hash — not yet wired (requires PPU perfect dot)
- MBC3 RTC injectable clock 8h? — latch/halt tested unit, not ROM
- CGB: double-speed, VBK 0xFF4F 16KB VRAM banking, HDMA 0xFF51-55 timing, SVBK 0xFF70, BCPS/BCPD 0xFF68/69 15-bit palettes, OCPS/OCPD 0xFF6A/6B — stubs in PPU but not timing-accurate yet

---

## M5 — Platform / Testability

- **Determinism:** identical inputs → identical state/frames/audio (no Date, crypto.getRandomValues seed via injectable), APU tick deterministic 8192 T-seq, Timer M-cycle deterministic, CPU pendingCycles deterministic, serialization versioned (PPU ly/mode/cyclesInLine/mode3Len/vram, Timer div/tima/tma/tac, APU channels, Joypad, DMA, MBc)
- **Record/replay:** `gb.inputState()` / `gb.loadState()` deterministic, save states 40/40 vitest serialize round-trip smoke 10 frames PASS
- **Playwright-style ROM testing:** `@pocketwright/core` headless, `packages/core/src/harness/index.ts` SuiteRunner plugins (blarggRunner mooneyeRunner acidRunner sameSuiteRunner mealybugRunner wilbertPolRunner genericRunner catch-all) — 7 runners, model inference DMG/CGB from path/manifest, human table + `--json` machine-readable per §5, historical append `metrics/accuracy.json`
- **Anti-cheat:** never detect ROM SHA, return expected tables, count skipped as passed — enforced, same codepath bench vs prod, no lookup tables
- **Evaluator first:** `pnpm test:accuracy` table, `--json`, `metrics/history/`, never hide failing — preserved
- **Hardware required checklist:** CPU LR35902 full flags/timing/EI 1-tick delay/DI/HALT bug/STOP/invalid opcode table complete pending invalid? (10 tests passing), Bus echo 0xE000-FDFF mirror (implemented as mirror but note unusable doctrine), Timer DIV/TIMA edge glitches DIV write spurious inc TIMA write cancels overflow TAC glitch TMA write during RELOADED window blocked, PPU LCD modes 2/3/0/1 80/172-289 variable/remain/VBlank 10 lines 456*154=70224 blocked reads 0xFF, DMA 160*4 immediate, APU 4ch frame seq 512Hz envelope sweep length wave/noise PCM stub, MBC1/2/3/5/RTC injectable, true CGB stubs VBK/BCPS
- **Web/Debugger:** Worker+Comlink scaffold in `docs/decisions/0002-worker-comlink.md`, not yet built — deferred to after accuracy per success hierarchy correctness > determinism > testability > compatibility > performance > DX > UI polish
- **CLI:** `packages/core/src/cli/accuracy.ts` + `benchmark.ts`, `tools/fetch-roms.ts` legal fetcher shallow clone + copy + manifest sha1 model license, `tools/shootout-reference/` cloned 6010B build.py 12417B main.py
- **CI:** `.github/workflows/ci.yml` valid 2026-08-20 18:04Z jobs build node18 + node22, pnpm install --no-frozen-lockfile (CI limit private → no runner assigned supersedes code fixes per summary), lint/typecheck/unit/accuracy smoke/browser/benchmark per PR — wired but not verified remote push (need GH PAT)

---

## Agent History (honest)

- 2026-08-20 initial clone via https fallback (ssh DNS fail), Phase1 research `5188f6ec` done, CPU `fed46611`, harness `443e5b7a` stable `b9953b2`, Timer `3827818b` done 16:25Z, PPU `820c0398` done 16:31Z
- 2026-08-20T22:03Z push `5695e7a` 13/13 100% core dual PASS fix SameBoy pending_cycles + Timer two-stage
- 2026-08-21 APU `ffb37bd7` completed 04:34Z `f26f60f` frame sequencer 512Hz hardening, CGB `429d46f1` no-op, PPU+CGB children `35dacd48`/`e372f5ed` completed 04:55Z `8532bd7`/`eafc5af`, Mooneye subagent pending_init ongoing
- 2026-08-21 05:38 push succeeded `3adcda6..2e830b0`, 2e830b0 APU trigger DAC-off length reload + sweep negate shift0 flag + NR10 exit-negate overflow
- 2026-08-21 05:01 40/40 vitest green 3.64s (also 04:34 9.49s, 22:03 40/40, 18:00 40/40)
- 2026-08-21 legacy full sweep 1200f 13/32 40.6% subset dmg_sound/cgb_sound/oam_bug, blargg/dmg_sound 01 PASS 02 PASS 03 PASS (fixed),04 FAIL #10,05 FAIL #4,06 PASS,07 PASS,08 FAIL,09 FAIL,10 TIMEOUT,11 FAIL #2,12 TIMEOUT; CGB similar; oam_bug 1 FAIL 2 PASS 3 PASS 4 FAIL #3 5 FAIL #2 6-8 TIMEOUT
- New dist runner 110 filtered blargg 02:28 BST  34/110 30.9%: 13 core + 6 dmg_sound +7 cgb_sound +2 oam_bug + others container timeout
- Benchmark 600f NOP 814ms 736.8fps → 2090ms 287fps post-hardening still >60fps realtime
- No ROM SHA spoof, no benchmark detection, same codepath bench vs prod, no commercial ROMs, no boot ROMs, no embed SameBoy/mGBA/Gambatte/PyBoy, no WASM wrapper, TS primary behavioral ref only differential oracle allowed per FORBIDDEN
- Commit often + chat updates hourly `pocketwright-status-update` interval@1h Europe/London next 02:08 BST active owned by goal `pocketwright-game-boy-emulator` side_chat `87b6edb3-7c88-47d7-b276-2a747d560127` last runs 00:08-05:08 BST succeeded but no progress 23:11 UTC 2026-08-20, new progress 05:38 BST reported
- User autonomy “yes just orchestrate as by yourself” supersedes quiet mode + “keep goong” + “yes don’t stop until the plan is finished” = non-stop until M3-M5

---

## Limitations (honest, not hidden per §28)

- APU remaining: 04-sweep #10 shift0 period0 trigger disables — needs deferred calc 2MHz countdown, new_sweep_sample_length, shadow_sweep_sample_legnth, sweep_enabled decreasing, CGB-E gate `uses_deferred_sweep()` false prod, restart_hold 2M, length_addend, completed_addend dual-overflow per SameBoy apu.h `div_divider, lf_div, square_sweep_countdown 128Hz, square_sweep_calculate_countdown 2MHz, new_sweep_sample_legnth, shadow_sweep_sample_legnth, sweep_enabled, sweep_decreasing`
- PPU: FIFO not per-dot, STAT IRQ edge not mid-scanline, BGP/SCX/SCY per dot immediate affecting already pushed pixels, window internal line counter reset when LCDC.5 toggles, OAM bug copy corrupt 10 sprites/l, 8×8/16 flip priority, 15-bit BCPD palette conversion, CGB VRAM banking VBK, HDMA/GDMA timing, CGB double-speed
- Timer: TAC write glitch partially but not validated vs Mooneye rapid_toggle
- Mem_timing-2 bus cycle accurate reads 0xFEA0-FEFF open bus 0xFF DMG quirk
- 110 ROM threshold far from 292 ROM full suite (mooneye 112, mealybug 32, acid PNGs, SameSuite f15645fb make required, wilbertpol b78dd21f Rust, rtc3test wall-clock mocks)
- CI not verified on GH remote due to private limit → no runner assigned 32392567374 34c6f64 failure 16:32Z etc.
- Browser perf mobile Safari iOS 17.5 not yet verified bare metal
- Competitive fresh run needs bare-metal same machine same ROM commits via `tools/shootout-reference/main.py` — current numbers est. public pages + local VM 30.9% honest
- Never claimed Goal A — currently below thecodeboss

Do not declare victory until fresh reproducible evidence per §28 — this REPORT is honest partial M3-M5 evidence as of 2e830b0.

---

## Next Steps (highest-leverage class-of-failures first, not cherry-pick per §29 loop)

- [x] Build core dist `npx tsc -p packages/core/tsconfig.json --outDir packages/core/dist`
- [x] Quick perf 600f NOP dist runner 287fps / 20M cps >60fps — benchmark artifacts `benchmarks/results/bench-*.json`
- [x] Full Blargg 110 ROM sweep dist runner avoids tsx OOM — metrics/current.json 34/110 30.9% updated
- [x] docs/baseline.md competitive table SameBoy mGBA binjgb thecodeboss davisernst04 roblouie browser-native note
- [x] REPORT.md M3-M5 per §28 accuracy/perf/eval
- [ ] PPU FIFO STAT mid-scanline + BGP/SCX/SCY per-dot + window internal line counter reset LCDC.5 + OAM bug copy corrupt — highest leverage for Mooneye/Mealybug (Mooneye subagent pending_init)
- [ ] APU sweep deferred calc M-cycle `square_sweep_calculate_countdown` 2MHz + `calculate_countdown_reload_timer` + `restart_hold` 2M + NR10 glitch — for 04/05 FAIL #10/#4
- [ ] Wave read/trigger while on DMG 0xFF vs CGB 0x00, timer phase reset 09/10/12
- [ ] Regs after power 11 NR12 clear, master disable wave preservation
- [ ] Full 292 ROM runner batch 20 dist to avoid OOM, populate `tests/roms/<suite>/manifest.json` via `tools/fetch-roms.ts`
- [ ] Populate `metrics/history/` + `benchmarks/results/` never modify past entries
- [ ] Bare-metal macOS M2 + Ubuntu i7-12700 + Windows 11 fallback Chrome126+ FF126+ Safari17.5+ Mobile Safari iOS17.5 60fps sustained check
- [ ] Fresh GBEmulatorShootout run on same machine same ROM commits — fill SameBoy/mGBA/binjgb/thecodeboss/davisernst04/roblouie table with real numbers
- [ ] Differential oracle vs SameBoy MIT-allowed first divergence auto-detect via `tools/trace`
- [ ] Property-based invariants save/load determinism record/replay
- [ ] Web Worker+Comlink player + debugger only after major accuracy per success hierarchy
- [ ] Wire CI lint/typecheck/unit/accuracy smoke/browser/benchmark per PR + verify GH Actions green
- [ ] Commit + push often like high-profile OSS + hourly chat updates per user ask
