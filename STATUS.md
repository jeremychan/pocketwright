# Pocketwright Status — 144/167 86.2% @f6d07aa — 8/14 focused PASS

## Current Commit

- HEAD: f6d07aa `fix(ppu): BG_EN DMG CPU intermediate no double OR, CGB double 2T old enable` @2026-08-27
- Previous: cacc4ea `feat(ppu): add per-tile LY2 trace`, 7691c34 faithful SCY/BG_EN/TILE_SEL sync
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
  - SCY: abb060e5b1057b79 vs abb21c4545a8e42a (prod) / abb060e5b1057b79 true2_new (mixing DMG LOW strict HIGH inclusive 2-dot, no hash change yet)
  - TILE_SEL: 8860c3f3df4d8c71 vs b32789013e5dda24 (prod) / be4ed9e218cf618f true2_new
  - TILE_SEL_WIN: 8846b66fffcb2b61 vs bf2f4b3543123c2e (prod) / 063edc2779ec8e38 true2_new
  - BG_EN: 11e00e750a1284b0 vs 1e916ea033e8f5b6 (prod) / c169f08c8efc6295 true2_new (DMG OR double-apply fixed)
  - BG_MAP: 8c1130014edb087e vs 496ce7a79f66f3a1 (both)
  - WIN_MAP: 24cbead151a73b10 vs 1ed1d922e37c6da7 (both)

## Recent work @f6d07aa + SCY mixing

- f6d07aa: BG_EN DMG CPU intermediate no double OR, CGB double 2T old enable, CGB TILE_SEL glitch CGB-D any speed, PPU no double OR, CPU CGB LCDC handling per SameBoy 172-201/219-280
- SCY mixing: DMG LOW_T1 strict < (old), HIGH_T1 inclusive <= (new) via getScyDirect(dot, forceInclusive) allowing old/new byte mix when write lands between, scyDmgOffset 2 faithful prod dot+2, scyCompareMode 1 inclusive DMG, CGB strict <
- TILE_SEL live at LOW_T1/HIGH_T1 +2/+5 faithful 3T spacing LOW->HIGH, BG_MAP/WIN_MAP live at GET_TILE_T1 80+mode3Cycles offset 0 no fetcher_y invalidation (only SCY)
- Preserves 8/8 focused PASS, 80/80 bun test, 5 workspaces tsc clean pending
- Prod 6 FAIL stable abb060/8860/8846/11e00/8c11/24cb, true2 6 FAIL stable abb060/be4e/063e/c169/8c11/24cb (SCY now same prod/true2 after mixing fix)

## Verified state

- bun test: 80/80 PASS (12 files, 194 expects), 8/8 focused PASS preserved prod and true2_new
- tsc: 5 workspaces PASS (core/cli/web/test/debugger) — pending rebuild after SCY mixing
- Typecheck clean after BG_EN fix and SCY mixing

## Remaining 6 fails — faithful requirements

- SCY mixing: implemented DMG LOW strict / HIGH inclusive but hash still abb060 vs abb21c, need SameBoy trace for same ROM to compare fetcher dots and Y values — LY0 first diff 4581 suggests frame-start timing or LY39->LY0 carry still off
- TILE_SEL: live at LOW_T1/HIGH_T1 CGB-D glitch only no window exclusion — 8860 vs b327
- BG_EN: DMG OR via CPU intermediate PPU no double, CGB double 2T — 11e00 vs 1e91 suggests FIFO clear timing or pos handling at dot 103->104 LY20
- BG_MAP/WIN_MAP: live at GET_TILE_T1 no latch no Y inv — 8c11 vs 496c, 24cb vs 1ed1
- pos -16/-15 no fetcher_x reset — done
- Mode3 order window->winInsert->objects->render->fetcher->break->cycleInc — done

## Next steps

1. Instrument SameBoy display.c to dump T1/LOW/HIGH dots and SCY for m3_scy_change LY2 vs our trace (cacc4ea trace ready)
2. Compare SameBoy fetcher timing vs pocketwright true2_new to find 1-2 dot offset (our T1 84 LOW86 HIGH88 vs SameBoy?)
3. Fix BG_EN FIFO clear timing (does BG_EN off clear FIFO immediately at output dot or fetcher dot?) — verify getLcdcBgEnEffAt outputDot 80+mode3+outDelay bgEnOffset 0
4. Fix TILE_SEL/BG_MAP/WIN_MAP timing with live T1 sampling
5. Re-run 6 failing canonical hashes with useTrue2New:true after each fix
6. Commit small verified improvements, rebuild dist, update metrics and goal

## Milestone M5 IN_PROGRESS — Target 258+ tests and #1 on GBEmulatorShootout

- Leaderboard 22 Aug 2026: docboy 258/261, Emulicious 254/261, SameBoy 253/264, BDM 247/264
- Pocketwright: 144/167 (86.2%) canonical, 80/80 unit tests
- Tool: ppu_accuracy checker for 31 mealybug tests (prod 8/6/17, true2 8/6/17)
- Build: 5 workspaces tsc clean, bun 80/80 PASS
