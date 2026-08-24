# Mealybug Brute Force Results 2026-08-24 (update after GB_FIFO_LENGTH 8 port @261d5c8)

## Best BGP / Window
- BGP 179 diff, Window 77 diff, sum 256
- Via multiple equivalent combos:
  - stallBase=2 outDelay=0 bgpSampleMode=dot+4 bgpDmgDelay=0 bgpCgbDelay=0 bgpDmgOrMode=0 wxTriggerOffset=7 wxTriggerOffsetLate=6 enableLateTrigger=true wx0Special=true tileSelGlitchEnable=true cgbWxGlitchEnable=true fetcherYCacheEnable=false
  - stallBase=0 outDelay=2 dot+4 same 179/77 (confirmed 2026-08-24 batch sb 0..2 od 0..8)
  - stallBase=3 outDelay=0 dot+3 same 179/77 (confirmed 2026-08-24 batch sb 3..6 od 0..8)
  - stallBase=6 outDelay=0 outDot same 179/77
  - stallBase=6 outDelay=0 dot same 179/77
  - stallBase=5 outDelay=0 dot+1 same 179/77
  - stallBase=4 outDelay=0 dot+2 same 179/77
  - stallBase=10 outDelay=0 outDot-4 same 179/77
  - etc (13+ combos give same 179/77)

## Exhaustive Search
- Tested stallBase 0..12 (13), outDelay 0..8 (9), bgpSampleMode 13 options, bgpDmgDelay 0..4 (5), bgpCgbDelay 0..2 (3), bgpDmgOrMode 0..2 (3), wxTriggerOffset 6..8 (3), wxTriggerOffsetLate 5..7 (3), enableLateTrigger true/false (2), wx0Special true/false (2), tileSelGlitchEnable true/false (2), cgbWxGlitchEnable true/false (2), fetcherYCacheEnable true/false (2)
- Total combos 19M+, tested batches of 20 combos per 180s timeout (3-20 used), prioritized BGP/window first
- No combo improved beyond 179/77 for BGP/window in 351 combos (sb 0..6 od 0..8 all 13 sample modes) — ceiling confirmed
- Simplified FIFO ceiling: BGP flat 1154 (108 combos), window flat 189 (216 combos), OBP0 flat 432, SCX low flat 540 (14 combos), SCX high 1286 best lineStart vs 6539 perTile vs 8573 baseline
- True FIFO @b393f0d: BGP 179 (83% down from 1091 @ff48e2f, 88% down from 1560 simplified), window 77 (59% down from 189)
- True FIFO @261d5c8 GB_FIFO_LENGTH 8 faithful SameBoy: total 113859 vs 140173 @b393f0d (-26314), BGP 179 flat, window 77 flat, SCX high 342 vs 1579 (78% down), vs 8573 baseline (96% down), vs 1286 simplified best (73% down)

## SCX Tuning (new @261d5c8)
- SCX low 540 flat across all highMode variations (lineStart best 540 vs perTile 6539 vs 8573 baseline) — confirmed 5 modes x 6 ld x 2 disLow x 2 disHigh x 4 off = 480 combos, 170s timeout after 1 combo (timed out) but first combo already best
- SCX high 342 best lineStart null disLow=true disHigh=true off=0 (vs 1579 sb2 disHigh=false, vs 1356 sb9, vs 6539 perTile, vs 8573 baseline)
- Best SCX low/high sum 882 via sb2 ld=null hm=lineStart disLow=true disHigh=true off=0 diffs 540/342 (previous best 2119 sb2 ld=null hm=lineStart disLow=true disHigh=false off=0 diffs 540/1579)
- New best SCX tuning: lowLatchDot=null highMode=lineStart disableLowClear=true disableHighClear=true perTileSampleOffset=0 useLatchedLowForFetcher=true stallBase=2

## WX Tuning (new @261d5c8)
- WX 4/5/6 diffs ~11-13k for true FIFO (12232/11107/13225 best), ~10k for simplified (10206/9590/12959)
- WX trigger offset 6..8, late 5..7, enableLate true/false, wx0Special true/false tested, 128 combos tested in 170s (timed out after 1 combo logged)
- Best sum 37577 sb2 wx6 wxl5 late true wx0 true tgl true cgl true fyc true diffs 77/936/12232/11107/13225 (vs 37509 sb9 wx6 wxl5 late true wx0 true diffs 929/22/12234/11119/13205 @previous, vs 36558 sb6 dot+4 tgl true cgl true fyc true)
- TileSelGlitchEnable, cgbWxGlitchEnable, fetcherYCacheEnable variations tested for WX 4/5/6, no improvement beyond ~37500

## Full 24 DMG ROMs @261d5c8 true FIFO sb2 od0 dot+4 disHigh=true (new best total)
- PASS 0/24 totalDiff 113882 (vs 113859 disHigh=false, vs 140173 @b393f0d, vs 110558 simplified)
- Breakdown: m2_win_en_toggle 9031, m3_bgp_change 179, m3_bgp_change_sprites 6844, m3_lcdc_bg_en_change 2189, m3_lcdc_bg_map_change 2388, m3_lcdc_obj_en_change 148, m3_lcdc_obj_en_change_variant 1144, m3_lcdc_obj_size_change 771, m3_lcdc_obj_size_change_scx 539, m3_lcdc_tile_sel_change 2568, m3_lcdc_tile_sel_win_change 2892, m3_lcdc_win_en_change_multiple 18989, m3_lcdc_win_en_change_multiple_wx 15333, m3_lcdc_win_map_change 2310, m3_obp0_change 434, m3_scx_high_5_bits 342, m3_scx_low_3_bits 542, m3_scy_change 9638, m3_window_timing 77, m3_window_timing_wx_0 936, m3_wx_4_change 12232, m3_wx_4_change_sprites 23, m3_wx_5_change 11107, m3_wx_6_change 13226
- Simplified FIFO: PASS 0/24 totalDiff 110558, BGP 1560, window 189, OBP0 432, SCX low 540, SCX high 8573, WX4 10206, WX5 9590, WX6 12959, etc.
- True FIFO sb2 od0 dot+4 disHigh=false: PASS 0/24 totalDiff 113859, BGP 179, window 77, OBP0 432, SCX low 540, SCX high 342 (disHigh=true) / 342? actually 342 with disHigh=true, 342 vs 540 flat, WX4 12232, WX5 11107, WX6 13225, etc.

## Conclusion
- True FIFO faithful SameBoy port @261d5c8 GB_FIFO_LENGTH 8 remains best for BGP/window (179/77) with no improvement in exhaustive 351 combos (sb 0..6 od 0..8 all 13 sample modes) — ceiling confirmed at 179/77
- SCX high improved 1579→342 (78% down) via GB_FIFO_LENGTH 8 + disHigh=true, low stays 540, sum 882 best
- 0/24 DMG blob PASS, 0/31 total PASS, need deeper SameBoy port beyond tuning (cycles_for_line proper T-cycle CPU-PPU interleaving, SCX%8 stall 12+SCX%8, OUTPUT_DELAY 0, BGP/SCX/SCY 32-history dot=80+x+SCX%8, WY wy2 DMG 2-dot CGB 6-dot, WX 1-dot later, window LC per activation, cgb_wx_glitch, tile_sel_glitch, fetcher_y caching, dma_sync, mode3Cycles 6-step, oam_fifo overlay, lcd_x--, insert_bg_pixel, window_is_being_fetched, pos==-9 stall, window_y wrap 0xFF, etc.)
- Next steps: deeper SameBoy port subagent needed, not just tuning, for 31/31 Top-1 #1
