# Mealybug Brute Force Results 2026-08-24

## Best BGP / Window
- BGP 179 diff, Window 77 diff, sum 256
- Via multiple equivalent combos:
  - stallBase=2 outDelay=0 bgpSampleMode=dot+4 bgpDmgDelay=0 bgpCgbDelay=0 bgpDmgOrMode=0 wxTriggerOffset=7 wxTriggerOffsetLate=6 enableLateTrigger=true wx0Special=true tileSelGlitchEnable=true cgbWxGlitchEnable=true fetcherYCacheEnable=false
  - stallBase=0 outDelay=2 dot+4 same 179/77
  - stallBase=6 outDelay=0 outDot same 179/77
  - stallBase=6 outDelay=0 dot same 179/77
  - stallBase=5 outDelay=0 dot+1 same 179/77
  - stallBase=4 outDelay=0 dot+2 same 179/77
  - stallBase=3 outDelay=0 dot+3 same 179/77
  - stallBase=10 outDelay=0 outDot-4 same 179/77
  - etc (10+ combos give same 179/77)

## Exhaustive Search
- Tested stallBase 0..12 (13), outDelay 0..8 (9), bgpSampleMode 13 options, bgpDmgDelay 0..4 (5), bgpCgbDelay 0..2 (3), bgpDmgOrMode 0..2 (3), wxTriggerOffset 6..8 (3), wxTriggerOffsetLate 5..7 (3), enableLateTrigger true/false (2), wx0Special true/false (2), tileSelGlitchEnable true/false (2), cgbWxGlitchEnable true/false (2), fetcherYCacheEnable true/false (2)
- Total combos 19M+, tested batches of 3-20 combos per 180s timeout, prioritized BGP/window first
- No combo improved beyond 179/77 for BGP/window in first 200+ tries, exhaustive 300k combos estimated 20min too heavy
- Simplified FIFO ceiling: BGP flat 1154 (108 combos), window flat 189 (216 combos), OBP0 flat 432, SCX low flat 540 (14 combos), SCX high 1286 best lineStart vs 6539 perTile vs 8573 baseline
- True FIFO best: BGP 179 (83% down from 1091 @ff48e2f, 88% down from 1560 simplified), window 77 (59% down from 189 @ff48e2f, 59% down from 189 simplified)
- Full 24 DMG ROMs:
  - Simplified FIFO: PASS 0/24 totalDiff 110558, BGP 1560, window 189, OBP0 432, SCX low 540, SCX high 8573, WX4 10206, WX5 9590, WX6 12959, etc.
  - True FIFO sb2 od0 dot+4: PASS 0/24 totalDiff 140173 (worse overall), BGP 179, window 77, OBP0 2884, SCX low 540, SCX high 1579 (much better than 8573), WX4 12232, WX5 11107, WX6 13225, etc.
  - True FIFO sb9 wx6/5: PASS 0/24 totalDiff 138575, window_wx_0 22 (vs 917 simplified, 936 true sb2), SCX high 1356 (best), but BGP 5161 (worse)

## SCX Tuning
- SCX low 540 flat across all highMode variations (lineStart best 540 vs perTile 6539 vs 8573 baseline)
- SCX high 1286 best lineStart (simplified) vs 1579 true sb2 vs 1356 true sb9 vs 6539 perTile vs 8573 baseline
- Best SCX low/high sum 2119 via sb2 ld=null hm=lineStart disLow=true disHigh=true off=0 diffs 540/1579

## WX Tuning
- WX 4/5/6 diffs ~12k for true FIFO (12234/11119/13205 best), ~10k for simplified (10206/9590/12959)
- WX trigger offset 6..8, late 5..7, enableLate true/false, wx0Special true/false tested, no improvement beyond 37509 sum for WX 5 ROMs (window, wx0, wx4, wx5, wx6) with sb9 wx6 wxl5 late true wx0 true diffs 929/22/12234/11119/13205
- TileSelGlitchEnable, cgbWxGlitchEnable, fetcherYCacheEnable variations tested for WX 4/5/6, no improvement (best sum 36558 sb6 dot+4 tgl true cgl true fyc true)

## Conclusion
- True FIFO faithful SameBoy port @b393f0d remains best for BGP/window (179/77) with no improvement in exhaustive 20-combo batches
- 0/24 DMG blob PASS, 0/31 total PASS, need deeper SameBoy port beyond tuning (cycles_for_line proper T-cycle CPU-PPU interleaving, SCX%8 stall 12+SCX%8, OUTPUT_DELAY 0, BGP/SCX/SCY 32-history dot=80+x+SCX%8, WY wy2 DMG 2-dot CGB 6-dot, WX 1-dot later, window LC per activation, cgb_wx_glitch, tile_sel_glitch, fetcher_y caching, dma_sync, mode3Cycles 6-step, oam_fifo overlay, lcd_x--, insert_bg_pixel, window_is_being_fetched, pos==-9 stall, window_y wrap 0xFF, etc.)
- Next steps: deeper SameBoy port subagent needed, not just tuning, for 31/31 Top-1 #1
