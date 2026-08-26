# Pocketwright Status — 144/167 86.2% @4d81196 — 8/14 focused PASS

## Current Commit

- HEAD: 4d81196 `fix(ppu): use strict < for SCY sample in true2_new for faithful timing` @2026-08-26 — SCY sample strict < instead of <= for faithful SameBoy 3-point sampling (GET_TILE_T1, LOW_T1, HIGH_T1) — improves SCY 11632→11417 diff, true2_new only, default renderer unchanged
- Previous: e93ad9c (baseline 144/167 86.2%, 10/31 Mealybug DMG, 8/18 focused track S, SCY 4581 diff, TILE_SEL BG 8 diff best with stall9 lo2 hi1)
- Overall: 144/167 86.2% @2026-08-26 (Mealybug 10/31 DMG, focused 8/14 PASS)
- Focused canonical passes (8/14):
  - BGP change: 26c4f6d87ad7d506 PASS
  - BGP change sprites: 6b5e735656f3868e PASS
  - OBP0 change: c8a998b8e2afb61f PASS
  - SCX low 3 bits: 2999dda018f9bd08 PASS
  - SCX high 5 bits: 0a4a0565c9c907de PASS
  - Window timing: 62230417d49587ac PASS
  - WX 4 change: c9c2cf921e1d3849 PASS
  - WIN_EN multiple: ad722fd5153743cd PASS
- Focused failures (6/14):
  - SCY: abb060e5b1057b79 vs abb21c4545a8e42a (4581 diff, 100 diff best with fixed tune stall9 sample0 off1, 727 with stall9 sample0, 9302 default with same tune due to early frames)
  - BG_EN: 3e13a0e87fcf2d60 vs 1e916ea033e8f5b6
  - BG_MAP: 8c1130014edb087e vs 496ce7a79f66f3a1
  - WIN_MAP: 24cbead151a73b10 vs 1ed1d922e37c6da7
  - TILE_SEL BG: 8860c3f3df4d8c71 vs b32789013e5dda24 (8 diff best with stall9 lo2 hi1 out0, 968 diff baseline, LY0 all 8 diffs)
  - TILE_SEL window: 61e206ee6353c965 vs bf2f4b3543123c2e

## Disposable diagnostics 2026-08-26

- SCY fixed tune {stallBase:9, scySampleMode:0, scyDmgOffset:1} gives 100 diff, 8/8 focused PASS, but default with same tune gives 9302 diff due to early frames timing — stall/sample/off same for both, cause unknown, needs deeper SameBoy mode-3 ordering comparison (window, object, FIFO pop, fetcher advance, completion, cycle increment / GB_SLEEP)
- TILE_SEL BG per-LY tuning not yet found PASS, 8 diff best indicates LY0 special timing — needs faithful tile-sel glitch per Matt Currie with correct dot sampling
- SameBoy display.c observed: samples live SCY at 3 points for DMG/CGB-C, caches fetcher Y for CGB-D+, active SCY lines have 24 writes at dots 80,88,…,264 values 0,1,2,3,4,3,2,1
- No arbitrary sweeps committed, no ROM detection, no expected-output hacks — only generic hardware-supported corrections allowed

## Next actions

1. Instrument ppu_true2 with globals after loadRom, capture LY, mode-3 cycle, pos, outX, fetch state, SCY line-start/current/writes, map/LOW/HIGH Y, addresses, CPU write dot vs renderer sample dot
2. Compare directly against SameBoy display.c mode-3 ordering: window, object, FIFO pop, fetcher advance, completion, cycle increment
3. Implement generic fix preserving 8/8 focused PASS and producing real canonical gain
4. Verify: tsc --noEmit, source tests, rebuild dist, bun 80/80, focused hashes, full canonical
5. Commit smallest verified gain, update metrics/current.json, STATUS.md, hidden_files/pocketwright-status-last.json

## Accuracy

- Blargg 110/110, Mooneye 12/12, Acid2 3/3, SameSuite 11/11 retained @e93ad9c
- Mealybug DMG 10/31, 21 failures, focused 8/14 PASS
- Overall 144/167 86.2%
- Leaderboard: docboy 258/261, Emulicious 254/261, SameBoy 253/264, BDM 247/264 — need 258+ for #1

## Constraints

- TypeScript-first, browser APIs for runtime, Node headless for tests, WASM only after benchmarks
- Never wrap/translate another emulator, no ROM/hash/path detection, no expected-image overrides, no hardcoded pixel maps, no per-test tuning, no hidden skipping
- No commercial ROMs or Nintendo boot ROMs
- Temporary diagnostics allowed, production must remain general
- Never add __MEALYBUG_TEST__, __PPU_TUNE__, __BRUTE_FIFO__, __BRUTE_STALL__, __SPRITE_MODE__, __DEBUG_MAP__
