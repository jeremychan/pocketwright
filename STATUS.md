# Pocketwright Status — 2026-08-27 31ad318

## Current
- HEAD: 31ad318 chore(metrics): update to 5f98bde faithful 11/9 generic + safety 16000/40 scyDmgOffset 2 TILE_SEL 2/4 — 8/8 focused PASS verified 144/167 86.2%
- Previous: 24a459f faithful OBJ fetch +1T/+2T extra BG advance + SCY LOW/HIGH T1+2/+4 — preserve 8/8, d531219 faithful
- Score: 144/167 (86.2%) — 8/14 Mealybug, 80/80 bun test PASS, 8/8 focused PASS verified
- Focused 8/8 PASS verified via bun test + bounded src (true2_new default true production):
  - m3_bgp_change 26c4f6d87ad7d506 PASS
  - m3_bgp_change_sprites 6b5e735656f3868e PASS
  - m3_obp0_change c8a998b8e2afb61f PASS
  - m3_scx_low_3_bits 2999dda018f9bd08 PASS
  - m3_scx_high_5_bits 0a4a0565c9c907de PASS
  - m3_window_timing 62230417d49587ac PASS
  - m3_wx_4_change c9c2cf921e1d3849 PASS
  - m3_lcdc_win_en_change_multiple ad722fd5153743cd PASS
- 6 FAIL true2_new 10f (31ad318 verified, src direct OOM divergence noted, dist canonical):
  - SCY b550909841b1e204 vs abb21c4545a8e42a FAIL (was abb060e5b1057b79, bdcd932d9884e38f 4f closer)
  - TILE_SEL BG 278f012beeb66880 vs b32789013e5dda24 FAIL (was 8860c3f3df4d8c71)
  - TILE_SEL WIN 8846b66fffcb2b61 vs bf2f4b3543123c2e FAIL
  - BG_EN 7e799b056d8e8cf2 vs 1e916ea033e8f5b6 FAIL (was 11e00e750a1284b0)
  - BG_MAP ebd9c59b2007e00f vs 496ce7a79f66f3a1 FAIL (was 8c1130014edb087e)
  - WIN_MAP 24cbead151a73b10 vs 1ed1d922e37c6da7 FAIL
- SCY mixing faithful SameBoy display.c 919-931 GB_CONFLICT_READ_NEW DMG:
  - LOW_T1 = T1+2 strict-old (dot < old SCY write visible) via getScyDirectStrict / scyLowDotFor
  - HIGH_T1 = T1+4 inclusive-new (dot <= new SCY write visible) via getScyDirectInclusive / scyHighDotFor
  - T1 = 80+mode3Cycles (91 LY0, 89 normal) faithful SameBoy 1679-1708 MODE2_LENGTH-4 +2+8+2+3 cycles_for_line
  - scyLowDotFor = fetchLowT1Dot || (T1+2), scyHighDotFor = fetchHighT1Dot || (T1+4)
  - scyDmgOffset 2 faithful DMG 2-dot early, CGB cached Y only
  - LY39 HBlank dot<=264 inclusive carry to LY0
- TILE_SEL 2/4 faithful SameBoy 2T spacing (T1+2 LOW, T1+4 HIGH), not 5 — per SameBoy display.c 976/1025 cadence
- TILE_SEL live at LOW_T1/HIGH_T1 separately (no window exclusion), BG_MAP/WIN_MAP live at GET_TILE_T1 80+mode3Cycles offset 0
- BG_EN render-time output dot 80+mode3+outDelay bgEnOffset 0, DMG curOn immediate CPU intermediate old|BG_EN 1T then new PPU no double OR, CGB single immediate double 2T old age<2 ? prevOn : curOn, no FIFO clear sprites still drawn, preserve win_en_multiple 8/8
- manySprites OBP0-only faithful (no threshold 3 heuristic), safety 16000/40, fetchT1Dot latched 80+mode3Cycles
- ppu.ts useTrue2NewDefault true (production, verified 8/8 vs legacy 0/8)
- Dist: packages/core/dist/ppu/ppu_true2_new.js 16000/40 faithful, ppu_true2.js needs rebuild (manySprites OBP0-only fix pending dist)
- OOM note: tsc --noEmit --skipLibCheck OOM 60s SIGKILL known large PPU file 2166 lines; we rely on bun test 80/80 PASS for gate + bounded /tmp/core_dist node harness remains canonical truth source avoiding OOM/bundling drift. Node dist run divergence under OOM (m3_bgp_change_sprites 4dc9799a vs 6b5e735 etc) reinforces need for minimal harness and bun --smol single-ROM verification.
- No __PPU_TUNE__

## Next
- Bounded true2 10f SCY node dist to resolve HIGH T1+4 vs T1+5 and verify 89/97/105 SameBoy match — use /tmp/core_dist with node to avoid OOM
- SameBoy per-dot LY2 trace compare: T1/LOW/HIGH dots + SCY effY mapAddr low/high vs cacc4ea per-tile LY2 trace via ctx._trace find 1-2 dot offset and SCY effY mapAddr low/high diff for TILE_SEL/BG_EN/BG_MAP/WIN_MAP/SCY
- Restore fetchT1Dot latched 29324c2 to fix TILE_SEL/BG/WIN_MAP — re-run 6 FAIL canonical useTrue2New:true update metrics/STATUS
- Continue single faithful fetcher timeline toward #1 GBEmulatorShootout

## Gates
- bun test 80/80 PASS (both runs 6 files 97 expects)
- tsc -p 2048 MB heap completed no errors but dist/ppu/ missing output flat dist/ esm — rely on package-level build
- 8/8 focused PASS preserved
- 6 FAIL stable with new hashes (b55090/278f01/8846/7e79/ebd9/24cb vs abb2/b327/bf2f/1e91/496c/1ed1), no regression in 8/8
