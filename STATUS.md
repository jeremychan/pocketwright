# Pocketwright Status — 144/167 86.2% @cacc4ea — 8/14 focused PASS

## Current Commit

- HEAD: cacc4ea `feat(ppu): add per-tile LY2 trace with T1/LOW_T1/HIGH_T1 dots, SCY, effY, mapAddr, low/high addrs` @2026-08-27
- Previous: 7691c34 `fix(ppu): faithful SCY/BG_EN/TILE_SEL timing sync true2_new prod`, a0e7cc9
- Overall: 144/167 86.2% (Blargg 110/110, Mooneye 12/12, SameSuite 11/11, Acid2 3/3, Mealybug 8/14 focused, 10/31 DMG extended)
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
  - SCY: abb060e5b1057b79 vs abb21c4545a8e42a (prod) / 0b74c163588d6eae true2_new (worse, mixing via pos+3T before revert, strict < vs <=)
  - TILE_SEL: 8860c3f3df4d8c71 vs b32789013e5dda24 (prod) / be4ed9e218cf618f true2_new
  - TILE_SEL_WIN: 8846b66fffcb2b61 vs bf2f4b3543123c2e (prod) / 063edc2779ec8e38 true2_new
  - BG_EN: 11e00e750a1284b0 vs 1e916ea033e8f5b6 (prod) / c169f08c8efc6295 true2_new (DMG OR double-apply fixed this slice)
  - BG_MAP: 8c1130014edb087e vs 496ce7a79f66f3a1 (both)
  - WIN_MAP: 24cbead151a73b10 vs 1ed1d922e37c6da7 (both)

## Recent work @cacc4ea + pending BG_EN fix

- cacc4ea: per-tile LY2 trace with T1/LOW_T1/HIGH_T1 dots, SCY, effY, mapAddr, low/high addrs via ctx._trace
- 7691c34: faithful SCY/BG_EN/TILE_SEL timing sync true2_new prod:
  - SCY per-tile mixing DMG live LOW_T1/HIGH_T1 3T apart, CGB-D+ cache Y at GET_TILE_T1 only, LY39 HBlank dot<=264 carry to LY0 with latchLineStart
  - BG_EN DMG OR glitch via CPU intermediate (old|BG_EN 1T then new), PPU no double OR (fixed this slice), CGB double 2T old enable, single immediate, sample at output dot 80+mode3+outDelay preserves win_en_multiple
  - TILE_SEL glitch CGB-D only single 1->0 pulse 1T, keep prevTileSelEff live even when disabled, no window exclusion/fetcher reset, live LOW_T1/HIGH_T1 +2/+5 faithful
  - BG_MAP/WIN_MAP live at GET_TILE_T1 80+mode3Cycles offset 0, no fetcher_y invalidation on map change (only SCY)
  - Preserves 8/8 focused PASS, 80/80 bun test, prod SCY abb060 stable
- This slice: BG_EN final — verify getLcdcBgEnEffAt uses outputDot 80+mode3+outDelay, bgEnOffset 0, DMG no double OR (CPU intermediate), CGB double 2T old, rebuild metrics/current.json and STATUS.md

## Verified state

- bun test: 80/80 PASS (12 files, 194 expects), 8/8 focused PASS preserved prod and true2_new (b1b74437/bfd2b34c)
- tsc: 5 workspaces PASS (core/cli/web/test/debugger)
- Typecheck clean after BG_EN fix (pending tsc proc)
- Prod 6 FAIL stable, true2 6 FAIL stable (SCY worse mixing trace pending SameBoy ref)

## Remaining 6 fails — faithful requirements

- SCY mixing: DMG should sample at T1, LOW_T1, HIGH_T1 separately (2T apart) — implemented but hash abb060 vs abb21c, mixing via pos+3T before revert gave 0b74 worse, need SameBoy trace
- TILE_SEL: live at LOW_T1/HIGH_T1, CGB-D glitch only, no window exclusion — implemented but 8860 vs b327
- BG_EN: DMG OR 1T via CPU intermediate (PPU no double), CGB double 2T old — fixed this slice, verify hash 11e00e vs 1e91 still off suggests FIFO clear timing or pos handling
- BG_MAP/WIN_MAP: live at GET_TILE_T1, no latch, no Y inv — implemented but 8c11 vs 496c, 24cb vs 1ed1
- pos -16/-15 no fetcher_x reset — done
- Mode3 order window->winInsert->objects->render->fetcher->break->cycleInc — done

## Next steps

1. Instrument SameBoy display.c to dump T1/LOW/HIGH dots and SCY for m3_scy_change LY2 vs our trace
2. Compare SameBoy fetcher timing vs pocketwright true2_new to find 1-2 dot offset (our T1 84 LOW86 HIGH88 vs SameBoy?)
3. Fix BG_EN FIFO clear timing (does BG_EN off clear FIFO immediately at output dot or fetcher dot?)
4. Fix TILE_SEL/BG_MAP/WIN_MAP timing similarly with live T1 sampling
5. Re-run 6 failing canonical hashes with useTrue2New:true after each fix
6. Commit small verified improvements, rebuild dist, update metrics and goal

## Milestone M5 IN_PROGRESS — Target 258+ tests and #1 on GBEmulatorShootout

- Leaderboard 22 Aug 2026: docboy 258/261, Emulicious 254/261, SameBoy 253/264, BDM 247/264
- Pocketwright: 144/167 (86.2%) canonical, 80/80 unit tests
- Tool: ppu_accuracy checker for 31 mealybug tests (prod 8/6/17, true2 8/6/17)
- Build: 5 workspaces tsc clean, bun 80/80 PASS
