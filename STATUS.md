# Pocketwright Status — 144/167 86.2% @7ac08f5 — 8/14 focused PASS

## Current Commit

- HEAD: 7ac08f5 `feat(ppu): faithful scy hblank carry ly39->ly0 dot264 persisted, immediate push high_t2->push, win_map live t1` @2026-08-26
- Previous: 4d81196 (strict < SCY sampling), d0ba051 docs refresh
- Overall: 144/167 86.2% (Blargg 110/110, Mooneye 12/12, SameSuite 11/11, Acid2 3/3, Mealybug 8/18 focused, 10/31 DMG)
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
  - SCY: abb060e5b1057b79 vs abb21c4545a8e42a
  - TILE_SEL: 8860c3f3df4d8c71 vs b32789013e5dda24 (baseline) / c5a3993a53574f4f true2_new
  - TILE_SEL_WIN: 61e206ee6353c965 vs bf2f4b3543123c2e
  - BG_EN: 3e13a0e87fcf2d60 vs 1e916ea033e8f5b6
  - BG_MAP: 8c1130014edb087e vs 496ce7a79f66f3a1
  - WIN_MAP: 24cbead151a73b10 vs 1ed1d922e37c6da7

## Recent faithful fixes @7ac08f5

- scyLineStart latch HBlank dot264 carry LY39->LY0 when no LY0 write overriding, only if write persisted
- getScyDirect scans prev LY when ly==0 only if persisted
- keep LY39 scyWrites for LY0 (dot<=264) in ppu.ts Mode2 filter to preserve carry
- HIGH_T2 immediate PUSH when fifo empty (6T cadence) else 1T stall HIGH, faithful SameBoy fallthrough
- WIN_MAP live T1, no latchMode1, no Y invalidation
- preserves 80/80, 8 focused passes, baseline unchanged

## Remaining 6 fails — 8 faithful requirements from task

- scyLineStart latch HBlank dot264 carry LY39->LY0 ✓ done
- getScyDirect scan prev LY when ly==0 only if write persisted ✓ done
- TILE_SEL window live LOW/HIGH no fetcher reset no window exclusion ✓ (live, no reset, no exclusion)
- BG_MAP/WIN_MAP live GET_TILE_T1 latchMode1 no Y inv ✓ (WIN_MAP live done, BG_MAP already live)
- pos -16/-15 no fetcher_x reset ✓ (no reset, live recompute x from SCX+pos)
- Mode3 order window->winInsert->objects->render->fetcher->break->cycleInc per 1830-2150 ✓ (order matches)
- 8T tile 2T each PUSH immediate HIGH_T2->PUSH fifo<=8 else 1T stall HIGH ✓ done
- mode3Cycles0 start ✓ done

Still 6 fails — need deeper SCY/TILE_SEL/BG_EN/BG_MAP/WIN_MAP timing. Next: trace each tile's GET_TILE_T1 dot and SCY, LOW_T1 dot and SCY, HIGH_T1 dot and SCY, resulting map address and low/high data addresses per task.

## Next steps

1. Trace SCY per tile for m3_scy_change to see why mixing not producing target hash
2. Fix BG_EN DMG OR 1T, CGB double BG_EN 2T old, TILE_SEL CGB-D only glitch
3. Verify BG_MAP/WIN_MAP live T1 with no Y inv and no latchMode1
4. Re-run 6 failing canonical hashes with useTrue2New:true after each fix
5. Commit small verified improvements, rebuild dist, update metrics and goal

## Milestone M5 IN_PROGRESS — Target 258+ tests and #1 on GBEmulatorShootout

- Leaderboard 22 Aug 2026: docboy 258/261, Emulicious 254/261, SameBoy 253/264, BDM 247/264
- Pocketwright: 144/167 (86.2%) canonical, 80/80 unit tests
