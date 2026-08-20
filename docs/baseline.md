# Baseline — Fresh Benchmarks for Pocketwright

> Per prompt §3 — must be reproducible, must list exact versions, must not claim victory without evidence.

**Status:** PHASE 2b — accuracy harness wired (real evaluator, CPU still stub → 0% expected). See STATUS.md.

## Snapshot
- **Date:** 2026-08-20T16:30:00Z (BST)
- **Commit:** `2364f61` (Phase 2b evaluator) — `git rev-parse HEAD` after commit
- **Machine:** Hatch VM — Linux 5.x x86_64, 2 vCPU, 4 GiB (non-final, benchmarks require bare-metal macOS/Linux)
- **OS versions for final:**
  - macOS 14.x Sonoma arm64 — Apple M2
  - Ubuntu 22.04 x86_64 — Intel i7-12700 / Ryzen 5800
  - Windows 11 fallback where emulator requires it (BGB, Emulicious)
- **Node:** 18.19.1 (with bun 1.3.10 providing pnpm 9.12.3, tsx 4.19.1)
- **Browser list for real-time test:** Chrome 126+, Firefox 126+, Safari 17.5+, Mobile Safari iOS 17.5

## Upstream Commits / Versions

This section must be machine-verifiable. Use `git -C tools/shootout-reference rev-parse HEAD` etc.

Current fetched (2026-08-20 `pnpm fetch-roms --clean`):

```
GBEmulatorShootout (energeticbark/gbemulatorshootout): <rev from tools/shootout-reference/.git> — https://github.com/energeticbark/gbemulatorshootout
Test suites (tests/roms/ manifests):
  Blargg (retrio/gb-test-roms): c240dd7d @ 2026-08-20 — 58 ROMs — https://github.com/retrio/gb-test-roms
  Mooneye (Gekkio/mooneye-test-suite): 31510e12 — source-only (requires RGBDS build), 0 prebuilt ROMs — fallback via shootout-reference/testroms/mooneye/ (112 ROMs)
  SameSuite (LIJI32/SameSuite): f15645fb — source-only, needs make — fallback via same mechanism
  WilbertPol (wilbertpol/mooneye-gb): b78dd21f — Rust project, ROMs not prebuilt
  Mealybug Tearoom (mattcurrie/mealybug-tearoom-tests): 70e88fb9 — zip contains 32+ PPU ROMs, fallback PNGs in tools/
  Acid2 (mattcurrie/dmg-acid2, cgb-acid2, cgb-acid-hell): 8a98ce73, 04c6ca40, 107b7c5a — PNG refs only, need build for .gb
  c-sp/gameboy-test-roms aggregate: f8c3da84 (source) + release asset optional
  Gambatte core (pokemon-speedrunning/gambatte-core): 5a41a68c — tests only, GPL-2.0

SameBoy (LIJI32/SameBoy): <version or rev> — reference oracle, MIT
mGBA (mgba-emu/mgba): <version> — MPL-2.0
Gambatte (pokemon-speedrunning/gambatte-core): <rev>
PyBoy (Baekalfen/PyBoy): <version>
BGB (beetroot): <version> — Windows only, run via Wine/VM
Emulicious: <version>
```

Fetch procedure (legal, no boot ROMs, no commercial ROMs):

```bash
# 1. Primary — typed TS fetcher (offline-safe)
pnpm fetch-roms            # shallow clones into /tmp/pocketwright-roms/<suite>,
                           # copies *.gb/*.gbc into tests/roms/<suite>/,
                           # writes tests/roms/<suite>/manifest.json with {suite, repo, commit, roms: [{path, sha1, model, license}]}

pnpm fetch-roms --clean    # re-clone

# 2. Fallback — shootout-reference already ships prebuilt ROMs for many suites
ls tools/shootout-reference/testroms/blargg/cpu_instrs/
ls tools/shootout-reference/testroms/mooneye/acceptance/
ls tools/shootout-reference/testroms/mealybug-tearoom-tests/ppu/

# 3. Harness discovers both
pnpm test:accuracy                        # finds tests/roms/** plus tools/shootout-reference/testroms/**,
                                          # 292 ROMs in current env (blargg 52, mooneye 112, etc)
pnpm test:accuracy -- --json > metrics/current.json
cp metrics/current.json metrics/history/$(date -u +%Y-%m-%dT%H%MZ)-$(git rev-parse --short HEAD).json

# 4. Build source-only suites if you have RGBDS
# Mooneye
cd /tmp/pocketwright-roms/mooneye && make
# SameSuite
cd /tmp/pocketwright-roms/samesuite && make
# Acid
cd /tmp/pocketwright-roms/dmg-acid2 && make

# 5. c-sp aggregate release (optional)
# fetch-roms attempts curl of GitHub releases v7.0 tarball if network available

# 6. No boot ROMs / no commercial ROMs ever committed
```

Manifest format (`tests/roms/<suite>/manifest.json`):

```json
{
  "suite": "blargg",
  "repo": "https://github.com/retrio/gb-test-roms",
  "commit": "c240dd7d...",
  "date": "2026-08-20T...",
  "license": "Mixed permissive",
  "roms": [{ "path": "cpu_instrs/individual/01-special.gb", "sha1": "...", "model": "DMG", "license": "Mixed" }]
}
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

