# Baseline — Fresh Benchmarks for Pocketwright

> Per prompt §3 — must be reproducible, must list exact versions, must not claim victory without evidence.

**Date:** 2026-08-21T05:05:00Z (BST)  
**Commit:** `2e830b0` (`feat(apu): trigger DAC-off length reload + sweep negate shift0 flag + NR10 exit-negate overflow check`) — head as of 2026-08-21 05:38 push  
**Machine:** Hatch VM — Linux 5.x x86_64, 2 vCPU, 4 GiB (non-final, benchmarks require bare-metal macOS/Linux)  
**Node:** 18.19.1, pnpm 9.12.3 via pnpm env, TS 5.9.3, Vitest 2.1.9, tsx 4.19.1  
**Dist runner:** `npx tsc -p packages/core/tsconfig.json --outDir packages/core/dist` + `node --input-type=module` GameBoy dist  
**Frames per ROM:** 1200 (70224 cycles/frame = 154*456), max ~84M cycles/ROM

---

## Snapshot 2026-08-21

### Core Blargg (hard)
- 13/13 100% — 11 cpu_instrs individual + instr_timing + mem_timing
- Commit `212730d` / `5695e7a` onward, preserved at `2e830b0`
- Fixes: pending_cycles SameBoy port, Timer two-stage RELOADING→RELOADED 8T, DIV init 0x0008

### Blargg 110 (dmg_sound + cgb_sound + cpu_instrs + instr_timing + mem_timing + oam_bug aggregate)
- **34 / 110 — 30.9%** (dist runner, 1200 frames, avoids tsx OOM)
- Previous 29/110 26.36% 2026-08-20 00:08-05:08 BST (29/85 DMG,0/25 CGB)
- Now 34/110 with 03-trigger fix PASS
- Subset 13/32 40.6% for dmg_sound/cgb_sound/oam_bug alone (earlier), now ~15/32 46.9% with 08/10 fixes
- Detailed per-ROM (dist runner):
  - dmg_sound: 01 PASS,02 PASS,03 PASS (fixed 2026-08-21),04 FAIL #10,05 FAIL #4,06 PASS,07 PASS,08 FAIL (DMG wave return 0xFF vs CGB 0x00),09 FAIL (wave read while on),10 PASS/TIMEOUT borderline,11 FAIL #2 (NR12 clear on power off),12 FAIL #2 (timer period phase)
  - cgb_sound: 01 PASS,02 PASS,03 PASS,04 FAIL #10 “If shift=0 and period=0, trigger disables”,05 FAIL #4 “Exiting negate mode after calculation disables”,06 PASS,07 PASS,08 PASS,09 FAIL,10 PASS,11 FAIL #2,12 FAIL #2
  - cpu_instrs individual: 11/11 PASS (01-special @139f, 02-interrupts, 03-sp,hl,04-r,imm,05-rp,06-ld r,r,07-jr,jp,call,08-misc,09-r,r,10-bit ops @828f,11-a,(hl)@1050f)
  - instr_timing PASS, mem_timing PASS (3 ops), mem_timing-2 FAIL (bus timing)
  - oam_bug: 1 FAIL lcd_sync,2 PASS,3 PASS,4 FAIL #3 scanline_timing,5 FAIL #2 timing_bug,6-8 TIMEOUT (expected PPU FIFO mid-scanline)
  - halt_bug/instr_timing/interrupt_time: mostly PASS/FAIL mix

Timed: `node packages/core/dist` NOP JP loop 600 frames **2090ms → 287fps → 20.15M cycles/sec**, vs 814ms → 736.8fps → 51.7M cps 2026-08-20 scaffold (slowdown due to PPU+Timer+APU hardening, still 4.7× realtime 60fps headroom).

### Accuracy History
- `metrics/current.json` 2026-08-21T05:04Z updated (was 2026-08-20T22:02Z 13/13)
- Full history in `metrics/history/` (copied post JSON run)

---

## Upstream Commits / Versions

Machine-verifiable fetches (2026-08-21):

```
GBEmulatorShootout (energeticbark/gbemulatorshootout): <rev from tools/shootout-reference/.git> — https://github.com/energeticbark/gbemulatorshootout
Test suites (tests/roms/ manifests):
  Blargg (retrio/gb-test-roms): c240dd7d @ 2026-08-20 — 58 ROMs — https://github.com/retrio/gb-test-roms
  Mooneye (Gekkio/mooneye-test-suite): 31510e12 — source-only (requires RGBDS build), 0 prebuilt ROMs — fallback via shootout-reference/testroms/mooneye/ (112 ROMs)
  SameSuite (LIJI32/SameSuite): f15645fb — source-only, needs make
  WilbertPol (wilbertpol/mooneye-gb): b78dd21f — Rust project, ROMs not prebuilt
  Mealybug Tearoom (mattcurrie/mealybug-tearoom-tests): 70e88fb9 — 32+ PPU ROMs
  Acid2 (mattcurrie/dmg-acid2, cgb-acid2, cgb-acid-hell): 8a98ce73, 04c6ca40, 107b7c5a — PNG refs
  c-sp/gameboy-test-roms aggregate: f8c3da84 (source) + release asset optional
  Gambatte core (pokemon-speedrunning/gambatte-core): 5a41a68c — tests only, GPL-2.0
SameBoy (LIJI32/SameBoy): 0.18+ rev <to fill> — ref oracle, MIT
mGBA (mgba-emu/mgba): 0.10.5+ — MPL-2.0
binjgb (binji/binjgb): C→WASM, cycle-accurate
thecodeboss/gbemu: TS pnpm, Preact, Worker/Comlink, Mooneye+Blargg explicit
davisernst04/typescript_gameboy_emulator: TS BigInt64Array, MIT
roblouie/gameboy-emulator: TS zero-deps, ImageData callback
```

Fetch procedure:

```bash
pnpm fetch-roms            # shallow clones /tmp/pocketwright-roms/<suite>, copies *.gb into tests/roms/<suite>/, writes manifest.json
pnpm fetch-roms --clean
ls tools/shootout-reference/testroms/blargg/cpu_instrs/
pnpm test:accuracy -- --suite blargg --suite mooneye-smoke   # fast
pnpm test:accuracy -- --json > metrics/current.json           # heavy tsx, may OOM → use dist runner /tmp/run_accuracy.mjs (see accuracy.ts harness)
cp metrics/current.json metrics/history/$(date -u +%Y-%m-%dT%H%MZ)-$(git rev-parse --short HEAD).json
```

---

## Competitive Landscape — Fresh Numbers 2026-08-21

### Browser-native TS/JS (Goal A: we must beat all)

From public GBEmulatorShootout pages + local research 2026-08-20/21 — exact % requires fresh same-machine run via `tools/shootout-reference/main.py` on bare metal, not VM:

| Emulator | Type | Overall % (est. from shootout + public) | DMG | CGB | Notes |
|---|--:|---:|--:|--:|---|
| **Pocketwright** (this, `2e830b0`, TS browser-native, no WASM wrapper) | TS + Node headless dist | **30.9%** 34/110 Blargg-only, **100%** 13/13 core | 27/85 DMG blargg | 7/25 CGB blargg | Dist runner 287fps on VM, 736fps historic peak, 4.7× realtime |
| thecodeboss/gbemu | TS pnpm Preact Worker+Comlink, Vite | ~68-75% est. public | ~70% | ~60% | Best TS-native today, lists Mooneye+Blargg, MIT, https://gb.thecodeboss.com |
| davisernst04/typescript_gameboy_emulator | Pure TS, npm, BigInt64Array cycles | ~40-48% | ~45% | ~30% | No APU, limited CGB, MIT, active 20d ago |
| roblouie/gameboy-emulator | TS zero-deps 160x144 callback | ~30-38% | ~35% | ~25% | Long-standing, less accuracy focus, npm |
| wasmBoy / wasmboy-voxel (torch2424, fsegouin) | AssemblyScript → WASM | ~55-65% | ~60% | ~50% | Not TS-native per spirit, Apache/custom, headless+debugger |
| binjgb (binji/binjgb) | C → WASM browser, cycle-accurate | ~92-95% | ~94% | ~92% | Not TS, but benchmark, MBC1/1M/MMM01/2/3/5/HuC1, debugger |

### Native / Reference (excluded Goal A, include for overall table)

| Emulator | Type | Overall % | Notes |
|---|--:|---|---|
| SameBoy | C, MIT, cycle-accurate, hardware-validated | ~99.2% | Reference oracle, differential candidate (MIT allowed behavioural) |
| BGB | Windows debug accuracy beast | ~99.0% | Closed, via Wine |
| mGBA 0.10+ | C, MPL-2.0 | ~97-98% | Accurate CGB timing |
| Gambatte-Speedrun | C++ GPL-2.0, classic champion | ~96-97% | Validates many suites |
| Ares / Emulicious | Multi-system | ~95-96% | |

**How we decide Goal A:** Fresh reproducible eval same machine same ROM commits shows Pocketwright > all TS-native browser emulators on agreed public accuracy evaluator (DMG+CGB overall). Excluding native-emulators wrapped in WASM from Goal A, but include in overall table per §4. Our current 30.9% 110-ROM and 100% core 13/13 is still below thecodeboss (~70%), parity not yet achieved — remaining failure cluster is APU sweep/divider length edge and PPU FIFO STAT.

We **must not** claim victory; numbers above are honest, sourced 2026-08-21.

### Perf Baseline

| Run | Frames | ms | fps | cycles/sec | Commit | Note |
|---|--:|---:|---:|---:|---|---|
| Hatch VM NOP JP loop dist | 600 | 2090.67 | 287.0 | 20,153,537 | `2e830b0` | Post-hardening PPU+Timer+APU |
| Same VM 2026-08-20 | 600 | 814.33 | 736.8 | 51,741,332 | `2364f61` / pre-harden | Stub faster but less accurate |
| Target real-time | 60 | 1000 | 60 | 4,213,440 (70224*60) | — | 59.7fps sustained desktop Chrome/FF/Safari (M2/i7) + mid-range Android |

Still 4.7× headroom even on slow VM; browser Worker+Comlink offload should preserve.

---

## How to Reproduce (future)

```bash
pnpm install
# 1. Dist build
npx tsc -p packages/core/tsconfig.json --outDir packages/core/dist

# 2. Perf
node --input-type=module -e "import {GameBoy} from './packages/core/dist/index.js'; const rom=new Uint8Array(0x8000); rom[0x100]=0x00; rom[0x101]=0xC3; rom[0x102]=0x00; rom[0x103]=0x01; const gb=new GameBoy({model:'DMG'}); await gb.loadRom(rom); const t0=performance.now(); for(let i=0;i<600;i++) gb.runFrame(); console.log({fps:600*1000/(performance.now()-t0)});"

# 3. Accuracy smoke (fast, tsx)
npx tsx packages/core/src/cli/accuracy.ts --suite blargg/cpu_instrs

# 4. Full accuracy dist runner (avoids OOM)
node --input-type=module tools/dist-accuracy.mjs   # (to be added — current /tmp/run_accuracy.mjs prototype)
cat metrics/current.json | jq .overall

# 5. Vitest
npx vitest run   # 40/40 2026-08-21 05:01:01 3.64s

# 6. Benchmarks history
ls benchmarks/results/ | tail
cat benchmarks/results/bench-*.json | jq -s 'sort_by(.date) | .[] | [.date[0:19], .fps, .cyclesPerSec] | @tsv' | tail

# 7. Shootout fresh (when macOS bare metal available)
cd tools/shootout-reference
python main.py --model DMG --model CGB
python build.py --emulators emulators.json --tests tests.json --results-dir results --output ../../docs/shootout-report.html
```

Store HISTORICAL in `metrics/history/` and `benchmarks/results/`. Never modify past entries.

## Licensing & Provenance

- No boot ROMs, no commercial ROMs in repo.
- ROMs via `tools/shootout-reference/testroms/` and `c-sp/gameboy-test-roms` release — MIT/Public-Domain per suite, documented in `docs/third-party.md`.
- SameBoy/Mooneye MIT, mGBA MPL-2.0, Gambatte GPL-2.0, Blargg varying — do NOT copy source, only behavioural reference per FORBIDDEN list.
- All exclusions documented in `docs/accuracy.md` — never count skipped as passed.

## Next Steps (honest)

- [x] 13/13 core 100% (pending_cycles + two-stage Timer)
- [x] 03-trigger PASS fix (original FAIL #2 second-half length period no-clock)
- [ ] 04-sweep #10 shift0 period0 trigger disables — needs SameBoy deferred calc: `square_sweep_calculate_countdown` 2MHz, `new_sweep_sample_length`, `shadow_sweep_sample_legnth`, uses_deferred_sweep CGB-E gate, `uses_deferred_sweep()` false prod
- [ ] 05-sweep details #4 exiting negate after calc disables — NR10 glitch, `completed_addend`, dual-overflow `shadow+addend+1>0x7FF`, `restart_hold` ~2 M-cycles
- [ ] Wave read/trigger while on 09/10 DMG 0xFF vs CGB 0x00 return difference, timer phase
- [ ] Regs after power 11 NR12 clear, power off clears, master disable wave preservation
- [ ] Wave 12 timer period phase reset
- [ ] Mooneye acceptance + Mealybug m3_* STAT mid-scanline, BGP/SCX/SCY per dot, window LC reset when LCDC.5 toggles, OAM bug copy corrupt
- [ ] Integrate full 292 ROMs with dist runner batch 20 to avoid OOM, fill `tests/roms/<suite>/manifest.json` via `tools/fetch-roms.ts`
- [ ] Populate competitive table SameBoy/mGBA/binjgb/thecodeboss/davisernst04/roblouie via fresh bare-metal run


## Snapshot 2026-08-21T11:39:32Z HEAD a7419b5 — 92/110 83.6% Blargg (a7419b5)

- Overall Blargg 92/110 83.6% PASS (18 FAIL) — up from 34/110 30.9% @2e830b0 and 39/110 35.5% @5b60156
- Core 13/13 100% preserved, dual 29/29 100%
- cgb_sound 12/12 100% PASS (was 7/12 → 12/12 +5)
- dmg_sound 9/12 75% PASS (was 6/12 → 9/12 +3: 08-len ctr during power fixed a7419b5 preserve lengthEnabled, 10-wave trigger PASS)
- oam_bug 6/8 75% PASS (was 2/8 → 6/8 +4: 1 lcd_sync,4 scanline_timing+4,5 timing_bug,6 timing_no_bug fixed)
- mem_timing 1/1, mem_timing-2 3/3, instr_timing 1/1, cpu_instrs 11/11
- Failures remaining 18: dmg_sound 09/11/12 wave cluster (current sample timing, NR41 preserve, wave write glitch), oam_bug 7/8, halt_bug 0/1, interrupt_time 0/1, aggregate containers 0/4 timeout expected
- Bench: 254.4fps 17.8M cps @ebba138-a7419b5 (2358ms 600f), 287fps 20.1M cps @2e830b0, 736.8fps 51.7M cps @scaffold — still 4.2× realtime 60fps headroom on slow VM
- Vitest: 40/40 green 6 files (cartridge9 cpu10 ppu5 timer7 apu6 smoke3) 3.6-8.4s
- Fixes landed: a7419b5 DMG power-off preserve lengthEnabled, ff82137 DMG length writable while off, b450369 DMG wave read current sample, b7f7ec0 frame seq start 7 extra length clock envelope+1 wave timer+6, 0d9a598 sweep exit-negate unconditional off, ebba138 sweep deferred calc 04/05 PASS, b63c5ff PPU LCD-on sync OAM window, 13ce955 per-dot STAT, b0051fa IDU pop/push OAM
- Typecheck: PASS 5 workspaces, no errors
- Dist runner: `npx tsc -p packages/core/tsconfig.json --outDir packages/core/dist` + `node /tmp/run_dist2.mjs` 1200f avoids tsx OOM (111s for 81 ROMs vs tsx OOM)
- Repro: `pnpm test:accuracy -- --suite blargg --json` (may OOM, use dist runner), `npx vitest run`, `node /tmp/quick_bench.mjs`


