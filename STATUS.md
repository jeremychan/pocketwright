# Pocketwright Status — 2026-08-27 4be7e99 verified clean

## Current
- HEAD: 4be7e99 fix(ppu): restore faithful 11/9 generic + safety 16000/40 scyDmgOffset 2 TILE_SEL 2/4 — preserve 8/8
- Score: 144/167 (86.2%) — 8/14 Mealybug, 40/40 bun src PASS (80 incl dist), 8/8 focused PASS verified
- Focused 8/8 PASS verified canonical 10f via /tmp/pw_core_flat + /tmp/pw_harness.mjs (NODE_OPTIONS=4096, one ROM per node):
  - m3_bgp_change 26c4f6d87ad7d506 PASS
  - m3_bgp_change_sprites 6b5e735656f3868e PASS
  - m3_obp0_change c8a998b8e2afb61f PASS
  - m3_scx_low_3_bits 2999dda018f9bd08 PASS
  - m3_scx_high_5_bits 0a4a0565c9c907de PASS
  - m3_window_timing 62230417d49587ac PASS
  - m3_wx_4_change c9c2cf921e1d3849 PASS
  - m3_lcdc_win_en_change_multiple ad722fd5153743cd PASS
- 6 FAIL canonical 10f (4be7e99 verified prod=true2_new):
  - SCY b550909841b1e204 vs abb21c4545a8e42a FAIL (prod & true2 same)
  - TILE_SEL BG 278f012beeb66880 vs b32789013e5dda24 FAIL
  - TILE_SEL WIN 8846b66fffcb2b61 vs bf2f4b3543123c2e FAIL
  - BG_EN 7e799b056d8e8cf2 vs 1e916ea033e8f5b6 FAIL
  - BG_MAP ebd9c59b2007e00f vs 496ce7a79f66f3a1 FAIL
  - WIN_MAP 24cbead151a73b10 vs 1ed1d922e37c6da7 FAIL
- Overall honest: Blargg 110 + Mooneye 12 + SameSuite 11 + Acid2 3 + focused 8 = 144/167 86.2% (no new pass)

## Faithful implementation verified at 4be7e99
- safety 16000 / 40 (outerSpriteSafety)
- manySprites OBP0-only (isObp0Change && !isProbLyHigh, WIN_EN clears manySprites)
- fetchT1Dot latched 80+mode3Cycles, fetchLowT1Dot = T1+2, fetchHighT1Dot = T1+4
- scyLowDotFor = fetchLowT1Dot || (T1+2) strict-old, scyHighDotFor = fetchHighT1Dot || (T1+4) inclusive-new
- TILE_SEL 2/4 faithful SameBoy 2T spacing (LOW_T1 T1+2, HIGH_T1 T1+4), sampleMode 0
- scyDmgOffset 2, scyCgbOffset 0, scySampleMode 0 (faithful)
- lcdcImmediateMask 0x08|0x40 DMG (WIN_MAP live T1, BG_MAP live T1), 0x08|0x10|0x40 CGB
- BG_MAP/WIN_MAP live at GET_TILE_T1 80+mode3Cycles offset 0
- BG_EN output-dot 80+mode3+outDelay bgEnOffset 0, DMG curOn immediate (CPU intermediate OR), no synthetic OR, no FIFO clear, sprites still drawn, CGB single immediate, double 2T old
- stallBase 11 LY0 / 9 normal (89/91 faithful), isProbLy high!=0 low!=7 + LY1, old FIFO safety high!=0 excludes LY1
- No __PPU_TUNE__ / __BRUTE__ etc.

## Build / Test
- bun test packages/core/src: 40/40 PASS, 6 files, 97 expects
- bun test packages/core: 80/80 PASS (incl dist)
- tsc -p OOM known; used bun build --target node --format esm to /tmp/pw_core_flat/index.mjs for canonical harness (avoids OOM)
- Harness: /tmp/pw_harness.mjs imports flat build GameBoy, loads ROM, runFrames(10), sha1 framebuffer slice 0,16, one ROM per node with NODE_OPTIONS=4096 to avoid OOM truncation
- Verified stable hashes match prior checkpoint 24a459f 6-fail list

## Next
- Trace LY2 SCY write dot 139 case end-to-end: SCY writes by ly/dot, T1/LOW/HIGH dots, sampled bytes, effY, map/tile-data addr, output dot, BG_EN/OBJ_EN, sprite stalls — compare first mismatch vs SameBoy display.c
- BG_MAP/WIN_MAP/TILE_SEL/BG_EN/SCY remain faithful single fetcher timeline, no generic FIFO clear, preserve PUSH stall, positions -16/-15, live SCX-high
- Continue evidence-driven single-slice fixes toward #1 GBEmulatorShootout

## Gates
- bun src 40/40 PASS
- 8/8 focused PASS canonical verified
- 6/6 FAIL hashes stable, no inflated overall
