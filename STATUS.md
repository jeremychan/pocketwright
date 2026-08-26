# Pocketwright Status — 144/167 86.2% @c0e5099 — 8/14 focused PASS

## Current Commit

- HEAD: c0e5099 `chore(tools): add ppu_accuracy checker for mealybug m3_* tests` @2026-08-26
- Previous: 2c3c8cc (comment-only SCY mixing docs), b745489 SCY HBlank carry
- - Overall: 144/167 86.2% (Blargg 110/110, Mooneye 12/12, SameSuite 11/11, Acid2 3/3, Mealybug 8/14 focused, 10/31 DMG)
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
  - SCY: abb060e5b1057b79 vs abb21c4545a8e42a (prod) / 73e2a50bdbadd334 true2_new
  - TILE_SEL: 8860c3f3df4d8c71 vs b32789013e5dda24 (prod) / be4ed9e218cf618f true2_new
  - TILE_SEL_WIN: 8846b66fffcb2b61 vs bf2f4b3543123c2e (prod) / 063edc2779ec8e38 true2_new
  - BG_EN: 11e00e750a1284b0 vs 1e916ea033e8f5b6 (prod) / c169f08c8efc6295 true2_new
  - BG_MAP: 8c1130014edb087e vs 496ce7a79f66f3a1 (both)
  - WIN_MAP: 24cbead151a73b10 vs 1ed1d922e37c6da7 (both)

## Recent work @c0e5099

- Added tools/ppu_accuracy.ts: runs 31 DMG mealybug ROMs, reports PASS/FAIL vs expected
- Verified prod 8/14 PASS, 6 FAIL (SCY,TILE_SEL,WIN,BG_EN,BG_MAP,WIN_MAP)
- Verified true2_new same 6 FAIL but different hashes (worse for 4)
- Traced SCY writes: LY1 has 24 writes at dots 80,88,96..264 with pattern 0,1,2,254,72,254,2,1,0,1,2,254,72,254,2,1,0,1,2,254,72,254,2,1 (startup glitch)
- LY2+ pattern is clean triangle 0,1,2,3,4,3,2,1,0,1,2,3,4,3,2,1,0,1,2,3,4,3,2,1
- Fetcher dots with stallBase 4: T1 84, LOW86, HIGH88, T1 90, LOW92, HIGH94, T1 96, LOW98, HIGH100, T1 102, LOW104, HIGH106...
- Mixing occurs when write dot == LOW dot (e.g., tile at T1 102, LOW104, HIGH106 with write at 104: LOW sees old 2, HIGH sees new 3)
- True2_new implements mixing per SameBoy (DMG live at LOW_T1/HIGH_T1, 2T apart) but hash still far
- Need SameBoy reference trace for same ROM to compare fetcher dots and Y values

## Remaining 6 fails — faithful requirements

- SCY mixing: DMG should sample at T1, LOW_T1, HIGH_T1 separately (2T apart) — implemented but timing off
- TILE_SEL: should be live at LOW_T1/HIGH_T1, CGB-D glitch only, no window exclusion — implemented but hash off
- BG_EN: DMG OR 1T, CGB double 2T — implemented but hash off
- BG_MAP/WIN_MAP: live at GET_TILE_T1, no latch, no Y inv — implemented but hash off
- pos -16/-15 no fetcher_x reset — done
- Mode3 order window->winInsert->objects->render->fetcher->break->cycleInc — done

## Next steps

1. Instrument SameBoy display.c to dump T1/LOW/HIGH dots and SCY for m3_scy_change LY2
2. Compare SameBoy fetcher timing vs pocketwright true2_new to find 1-2 dot offset
3. Fix BG_EN/TILE_SEL/BG_MAP/WIN_MAP timing similarly
4. Re-run 6 failing canonical hashes with useTrue2New:true after each fix
5. Commit small verified improvements, rebuild dist, update metrics and goal

## Milestone M5 IN_PROGRESS — Target 258+ tests and #1 on GBEmulatorShootout

- Leaderboard 22 Aug 2026: docboy 258/261, Emulicious 254/261, SameBoy 253/264, BDM 247/264
- Pocketwright: 144/167 (86.2%) canonical, 80/80 unit tests
- New tool: ppu_accuracy checker for 31 mealybug tests
