# PPU STAT & LY/LYC

Scanline 0-153, 456 dots each.

- Ly==LYC bit in STAT set when Ly==LYC, interrupt requested on coinc? STAT mode: falling edge only? Actually LY==LYC interrupt fired on rising edge? Need Mealybug `m3_lcdc_win_en_change_multiple_wx` — note: DMG vs Pocket/Bug behaviour differs per issue #27 (SameBoy model-dependent). Pocketwright must document model.

- STAT interrupt sources: HBlank start (mode0), VBlank start (mode1), OAM scan (mode2), LY==LYC coincidence.

- STAT "bug": writing STAT during irq may suppress, multiple triggers per line possible if LYC==Ly and STAT write toggles bit?

- OAM scan 80 dots: 40*? 2 dots per sprite? Actually 80 dots to scan 40 entries. When SC disabled? STAT reads in mode.

Implement dot-level later. Phase1 scanline approximation acceptable but will fail Mealybug.

Edge: LY 153->0 wraps during VBlank, STAT Lyc for Ly==153 ?
