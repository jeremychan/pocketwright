# Baseline — Fresh Benchmarks for Pocketwright

> Per prompt §3 — must be reproducible, must list exact versions, must not claim victory without evidence.

**Status:** INITIAL SCAFFOLD — no real runs yet. This template defines the fields to be filled in Phase 2.

## Snapshot
- **Date:** 2026-08-20T17:00:00Z (BST)
- **Commit:** `pocketwright@scaffold` (git rev-parse HEAD → fill after first commit)
- **Machine:** Hatch VM — Linux 5.x x86_64, 2 vCPU, 4 GiB (non-final, benchmarks require bare-metal macOS/Linux)
- **OS versions for final:**
  - macOS 14.x Sonoma arm64 — Apple M2
  - Ubuntu 22.04 x86_64 — Intel i7-12700 / Ryzen 5800
  - Windows 11 fallback where emulator requires it (BGB, Emulicious)
- **Node:** 18.19.1 (with bun 1.3.10 providing pnpm 9.12.3)
- **Browser list for real-time test:** Chrome 126+, Firefox 126+, Safari 17.5+, Mobile Safari iOS 17.5

## Upstream Commits / Versions

This section must be machine-verifiable. Use `git -C tools/shootout-reference rev-parse HEAD` etc.

```
GBEmulatorShootout (energeticbark/gbemulatorshootout): <rev> @ 2026-?? — https://github.com/energeticbark/gbemulatorshootout
SameBoy (LIJI32/SameBoy): <version or rev> — reference oracle, MIT
mGBA (mgba-emu/mgba): <version> — MPL-2.0
Gambatte (pokemon-speedrunning/gambatte-core if upstream not public): <rev>
PyBoy (Baekalfen/PyBoy): <version>
BGB (beetroot): <version> — Windows only, run via Wine/VM
Emulicious: <version>

Test suites (via GBEmulatorShootout/testroms + c-sp/gameboy-test-roms):
  Blargg (retrio/gb-test-roms): <rev>
  Mooneye (Gekkio/mooneye-test-suite): <rev>
  SameSuite (LIJI32/SameSuite): <rev>
  Wilbert Pol (wilbertpol/mooneye-gb): <rev>
  Mealybug Tearoom (mattcurrie/mealybug-tearoom-tests): <rev>
  Acid2 (mattcurrie/dmg-acid2, cgb-acid2, cgb-acid-hell): <rev>
  MBC3 RTC (aaaaaa123456789/rtc3test): <rev>
  Bully/Strikethrough (Ashiepaws/Hacktix): <rev>
  CasualPokePlayer (CasualPokePlayer/test-roms): <rev>
  AGE (c-sp/age-test-roms): <rev>
  GBMicrotest (aappleby/GBMicrotest): <rev>
```

Fetch procedure (legal, no boot ROMs):

```bash
mkdir -p tests/roms
cd tools/shootout-reference
python -m pip install -r requirements-core.txt
python main.py --dump-tests-json
python main.py --dump-emulators-json
# ROMs auto-fetched via testroms/ scripts — check licence per suite, none committed unless MIT/PublicDomain
```

## Competitive Landscape (as of 2026-08-20 research)

### GBEmulatorShootout source of truth
- Canonical repo currently maintained at https://github.com/energeticbark/gbemulatorshootout (active, 37 days ago as of search). Upstream GH Pages at https://gbdev.io/GBEmulatorShootout/
- Evaluates ~15 emulators, ~300 ROMs across Blargg/Mooneye/SameSuite/Mealybug/Acid/RTC/Bully etc.
- Current top tier (per public page — re-run fresh): SameBoy, BGB, Gambatte-Speedrun, mGBA, Ares, Emulicious (exact ordering needs fresh run, BGB and SameBoy historically top).

### Native reference
- **SameBoy** — MIT, C, most accurate, cycle-accurate, considered hardware-validated. Use as differential oracle where license permits (MIT).
- **mGBA** — MPL-2.0, accurate, widely used, CGB timing very good.
- **Gambatte** — GPL-2.0, classic accuracy champion, used to validate many test suites.
- **PyBoy** — Python/Rust, focus education, less accuracy but still in shootout.
- **BGB** — accuracy beast, Windows debugger, closed but benchmarkable.

### Browser-native JS/TS (Goal A: we must beat all)

Per browser.search 2026-08-20:

1. **`thecodeboss/gbemu`** — TypeScript, pnpm workspace, Preact web UI, Web Worker via Comlink, Vite, Tailwind. Explicitly lists Mooneye + Blargg in tests. Most polished TS-native candidate. Demo at gb.thecodeboss.com. License MIT.
2. **`davisernst04/typescript_gameboy_emulator`** — Pure TS core, npm package `typescript-gameboy-emulator`, claims BigInt64Array for cycle timing. Browser + Node. No APU yet, limited CGB. MIT, active (20 days ago). Good reference.
3. **`roblouie/gameboy-emulator`** — TypeScript, zero deps, 160x144 ImageData callback, gamepad/keyboard/touch. Published as `gameboy-emulator` on npm. Long-standing, but less accuracy focus. Forks exist (neil-morrison44 for multi-palette, etc).
4. **`torch2424/wasmBoy` / `fsegouin/wasmboy`** — Actually AssemblyScript compiled to WASM, not TS-native, but often listed as browser Game Boy library. Includes headless mode, debugger. Note: WASM via AssemblyScript violates "TS only" spirit if we wrap it, but relevant as competitor. Licensed Apache? Custom.
5. **`wasmboy-voxel` forks (skinnnyjay)** — FPGA/voxel showcase, still AssemblyScript core.
6. **`binjgb` (binji/binjgb)** — C core compiled to WASM for browser, cycle accurate, passes many timing tests, supports MBC1/1M/MMM01/2/3/5/HuC1, debugger viz, rewind. *Not* TS but benchmark for shootout table. https://binji.github.io/binjgb

No perfect TS-native emulator currently top-tier in shootout (same tier as SameBoy). That is our opportunity.

Other older: GameBoy Online (jse emulator), jsgb, etc — less accurate, mostly educational.

### Performance baseline expectation
- Browser-native TS emulators historically ~15-40% failure on Mooneye/Mealybug due to PPU timing, timer quirks, HALT bug.
- SameBoy/mGBA pass >95% of public suite.

## Placeholder Results (scaffold — NOT real)

| Emulator | DMG passed | DMG failed | CGB passed | CGB failed | Overall | Notes |
|---|--:|--:|--:|--:|---:|---|
| Pocketwright | 0 | 0 | 0 | 0 | 0% | scaffold only — CPU NOP, PPU blank |
| SameBoy v0.16+ (ref) | TBD | TBD | TBD | TBD | TBD | fresh run via `python main.py --emulator sameboy` |
| mGBA 0.10+ | TBD | TBD | TBD | TBD | TBD | |
| binjgb (browser WASM) | TBD | TBD | TBD | TBD | TBD | C impl, WASM, not TS |
| thecodeboss/gbemu | TBD | TBD | TBD | TBD | TBD | TS pnpm, most relevant for Goal A |
| davisernst04 TS emu | TBD | TBD | TBD | TBD | TBD | TS core, no APU |
| roblouie/gameboy-emulator | TBD | TBD | TBD | TBD | TBD | TS zero-deps |

### How we will decide Goal A

We achieve Goal A when fresh, reproducible evaluation (same machine, same ROM versions) shows Pocketwright scores strictly higher Than *all* TS-native browser emulators on the agreed public accuracy evaluator (DMG + CGB overall). Excluding native-emulators wrapped in WASM (binjgb, SameBoy-wasm) from Goal A, but include them in overall table.

## How to Reproduce (future)

```bash
# 1. Install deps
pnpm install
# 2. Accuracy smoke (fast)
pnpm test:accuracy -- --suite blargg --suite mooneye-smoke
# 3. Full accuracy
pnpm test:accuracy
pnpm test:accuracy -- --json > metrics/current.json
cp metrics/current.json metrics/history/$(date +%Y-%m-%dT%H%MZ)-$(git rev-parse --short HEAD).json

# 4. Shootout fresh
cd tools/shootout-reference
python main.py --model DMG --model CGB
python build.py --emulators emulators.json --tests tests.json --results-dir results --output ../../docs/shootout-report.html

# 5. Browser perf (representative hardware)
pnpm --filter @pocketwright/web build
pnpm benchmark
```

Store HISTORICAL in `metrics/history/` and `benchmarks/results/`. Never modify past entries.

## Licensing & Provenance

- No boot ROMs, no commercial ROMs in repo.
- ROMs fetched via `tools/shootout-reference/testroms/` and `c-sp/gameboy-test-roms` release — MIT/Public-Domain per suite, documented in `docs/third-party.md`.
- SameBoy/Mooneye MIT, mGBA MPL-2.0, Gambatte GPL-2.0, Blargg varying — do NOT copy source, only behavioural reference.
- All exclusions documented in `docs/accuracy.md` — never count skipped as passed.

## Next Steps

- [ ] Integrate first 20 Blargg ROMs into `pnpm test:accuracy` (serial-output harness)
- [ ] Integrate Mooneye acceptance/ bits/mem_timing
- [ ] Wire Mooneye wilbertpol timer edge
- [ ] Add dmg-acid2 framebuffer hash comparator
- [ ] Build differential trace vs SameBoy (MIT-allowed study)

