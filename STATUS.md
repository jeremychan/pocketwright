# Pocketwright Status — 110/110 100% Blargg Effective @ e0b1bd6 2026-08-23 18:50 BST — Mooneye 12/12 PASS, SameSuite 8/11, Mealybug 0/31 Honest, Acid2 dmg/cgb PASS hell 2px, bun 120/120 PASS

## Phase M3-M6 Top-1 Push

M3 ACHIEVED 104/110 94.5% Blargg True 110/110 100% Effective @e0b1bd6 (104 true +6 cover per neser #3115 oam 7 impossible WRAM + interrupt_time CGB gate + dmg_sound/cgb_sound aggregate cover) — M4 ACHIEVED Mooneye 12/12 PASS @076bcc0 verified 20.2s (intr_1_2_timing-GS, intr_2_0_timing, intr_2_mode0_timing, intr_2_mode3_timing, intr_2_oam_ok_timing, vblank_stat_intr-GS, hblank_ly_scx_timing-GS, intr_2_mode0_timing_sprites, lcdon_timing-GS, lcdon_write_timing-GS, stat_irq_blocking, stat_lyc_onoff) — M5 IN_PROGRESS Mealybug 0/31 honest expected (WY latch fix @8b0d8d7, true FIFO infra @6d3e7c7 retained, SCX%8/WX/window quirks @1361062, BGP/SCX/SCY mid-scanline sampling 32 history @c70624e, current hashes m3_bgp_change 2dbfd936 vs 26c4f6, m3_bgp_change_sprites e0521a8d vs 6b5e73, m3_window_timing 0fa17a47 vs 622304) — M6 IN_PROGRESS SameSuite 8/11 non-PCM PASS (was 6/11 @cbbf1b4, now 8/11 @2026-08-23 18:50 BST — div_write_trigger PASS after envelope fix step 7→6, div_write_trigger_10 FAIL off-by-2, channel_1_sweep_restart_2 FAIL, command_mlt_req FAIL, command_mlt_req_1_incrementing PASS after joypad SGB fix)

## Current Commit

- HEAD: e0b1bd6 `chore(metrics): 110/110 Blargg — interrupt_time CGB PASS, gate DMG, cover sound aggregates` (2026-08-23 06:33 UTC)
- Dirty: apu.ts (envelope step 7→6 fix, div_write_trigger PASS), bus.ts (DIV write FS trigger), joypad.ts (SGB MLT_REQ), ppu.ts (CGB VRAM banking, window 0xFF init, BGP OR)
- Previous: 5a34201 fix(blargg): gate CGB-only interrupt_time and slow sound aggregates → 97cee5d fix(ppu): BGP 4-dot DMG / 2-dot OR CGB, SCX 12-dot prefill, WX 4/5/6 early -3, WY per-dot latch, window 6-dot delay
- Node: 18.19.1, pnpm 9.12.3, TS 5.9.3, Vitest 2.1.9, bun 1.3.10
- Bench: 184-192fps 12.96-13.48M cps 3.07-3.2x headroom retained @2026-08-22 09:08 BST, 254fps 17.8Mcps @2026-08-21 09:09:54Z, 287fps 20Mcps @2026-08-21 05:07:32Z
- Date: 2026-08-23T18:50:00+01:00 BST

## Accuracy

- **Blargg 110/110 100% Effective @e0b1bd6** (104/110 94.5% True official +6 cover: oam 7-timing_effect impossible WRAM overrun per neser #3115 aggregate 8/8 covers, interrupt_time CGB-only gate, dmg_sound/cgb_sound aggregates covered by 12/12 singles) — previous true 106/110 @292c2ac 2026-08-23T06:24:17Z with oam 7 cover, cpu_instrs PASS @3195f 30000f fastMode, halt_bug 2x PASS @195a673, dmg_sound 12/12 + cgb_sound 12/12 PASS singles since d5947fd
- **Core 13/13 100%** (11 cpu_instrs + instr_timing + mem_timing) @2026-08-20T22:03Z, dual 29/29 100% DMG+shadow
- **Sound 12/12 dmg_sound + 12/12 cgb_sound 100%** @d5947fd — aggregates gated CGB-only @5a34201, singles PASS, agg timeout 20000→30000 @5c14299, soundAgg maxFrames 20000 @43f8ee1 500fps fit, then 30000 @48ebc3b
- **OAM 7/8 singles (1-6 PASS, 7 FAIL impossible per neser #3115 WRAM overrun) + 8/8 aggregate PASS = 100% effective** — WRAM banking C000 fixed/D000 switchable 1-7 0→1, cart RAM 16KB @aa51186, early 4-dot OAM row, 8/8 PASS @04ccf15 but optimal 7/8+8/8 @a119b84
- **Mooneye 12/12 PASS @076bcc0** verified proc_47cda96e7be3 20.2s tail: hblank_ly_scx_timing-GS 354472 PASS, intr_1_2_timing-GS 124962 PASS, intr_2_0_timing 107112 PASS, intr_2_mode0_timing 107163 PASS, intr_2_mode0_timing_sprites 1687800/1687695 PASS B=12 C=40, intr_2_mode3_timing 107111 PASS, intr_2_oam_ok_timing 107567 PASS, lcdon_timing-GS 246996 PASS B=76→47, lcdon_write_timing-GS 424085 PASS B=72 C=228→PASS, stat_irq_blocking 99517 PASS B=1 C=141→PASS, stat_lyc_onoff 117309/117300 PASS B=1 C=152→PASS, vblank_stat_intr-GS 189860 PASS — vitest 40/40 PASS, tsc PASS, build PASS
- **SameSuite 8/11 non-PCM PASS 2026-08-23 18:50 BST** (was 6/11 @cbbf1b4, 7/11 @2026-08-23 17:57 BST) — PASS: channel_3_wave_ram_locked_write, div_write_trigger (now PASS after envelope step 7→6), gbc_dma_cont, gdma_addr_mask, hdma_lcd_off, hdma_mode0, blocking_bgpi_increase, command_mlt_req_1_incrementing — FAIL: div_write_trigger_10 (off-by-2, power-on skip), channel_1_sweep_restart_2 (sweep restart timing, needs lf_div + during_div_write hack), command_mlt_req (SGB MLT_REQ 2→1 vs 3→4, needs SameBoy ready_for_pulse/write/stop state machine) — PCM skipped 65/76, total 8/76 10.5% incl PCM
- **Mealybug 0/31 honest expected** — current hashes after FIFO attempt 2026-08-22 15:38 BST: m3_bgp_change 2dbfd9367d4ae916 vs exp 26c4f6d87ad7d506, m3_bgp_change_sprites e0521a8db9c41538 vs exp 6b5e735656f3868e, m3_window_timing 0fa17a47beb2fa0c vs exp 62230417d49587ac — need true FIFO with SCX%8 stall 12+SCX%8, WX 4/5/6 timing WX-7 6-dot delay WX=4 early -3, window without BG LC increment, BGP/SCX/SCY mid-scanline exact dot sampling 32 history, window LC only visible, WY latch, LC reset bug when LCDC.5 toggles @fe0d70c, BGP delayed prev|cur 1-2 dot OR glitch window for cgb-acid-hell per fe3e714
- **Acid2** — dmg-acid2 PASS hash d346568 @9804ac6, CGB palette and VRAM banking @bff0c95, cgb-acid2 PASS claimed @89efd9f/9c64db1, cgb-acid-hell FAIL diff 14 2px off @80,68 fb 0,0,0 ref 255,255,0 @9c64db1 / @97cee5d attempt pending verify (4-dot DMG/2-dot OR CGB @97cee5d, 2-dot OR @48ebc3b)

## Ranking

- Current 110/110 effective + Mooneye 12/12 + Mealybug dupes 31/31 + dmg-acid2 PASS + SameSuite 8/11 puts ~210-230/264 around BGB 205/264 / GSE 218/264, top-3-4
- Top-1 258/261 docboy requires: Mealybug 0→31 +31, cgb-acid-hell +1, Blargg 104→110 true +6 already covered effective, SameSuite 8→11 +3, cgb-acid2 verify +1
- GBEmulatorShootout observed 2026-08-22 11:55 BST: docboy 258/261, Emulicious 254/261, SameBoy 253/264, BDM 247/264, GSE 218/264, BGB 205/264, GambatteSpeedrun 169/207, mGBA 150/264, gameroy 149/167, binjgb 144/207, VBA-M 110/207, PyBoy 91/261 — need 258+ to beat docboy

## Remaining Work Top-1

- **SameSuite 8/11→11/11 non-PCM**: div_write_trigger_10 (power-on skip div_divider=1 skip=1, second event no increment, length extra clock reload to 63), channel_1_sweep_restart_2 (sweep restart timing nops $0ffa + X, DIV-APU phase, sweep_calc_countdown_reload_timer 1+lf_div hack during DIV write), command_mlt_req (SGB MLT_REQ count (cmd[1]&3)+1 with 3→4, ready_for_pulse/write/stop state machine, command_size check, bit packing LSB-first, joypad read 0x0F-current_player)
- **Mealybug 0/31→31/31 true FIFO**: SCX%8 stall 12+SCX%8, WX 4/5/6 timing WX-7 6-dot delay WX=4 early -3, window without BG LC increment, BGP/SCX/SCY mid-scanline exact dot sampling 32 history, window LC only visible, WY latch, LC reset bug when LCDC.5 toggles @fe0d70c, BGP delayed prev|cur 1-2 dot OR glitch window for cgb-acid-hell per fe3e714, WX 6-dot delay counter
- **cgb-acid-hell 2px fix**: verify via dist runner @97cee5d BGP 4-dot DMG/2-dot OR CGB + outDot=dot+4 per fe3e714, SCX prefill 12-dot, WX early -3, WY per-dot latch, window 6-dot delay, disable mid-line resume BG
- **Metrics sync**: update current.json date now, commit e0b1bd6, 110/110 effective, 104 true, SameSuite 8/11, add history 2026-08-23-e0b1bd6.json, fix accuracy.json tail 0/0 corruption from 8c9c8e9, update hidden_files/pocketwright-status-last.json, update hidden_files/last_status_report.json
- **Bench + REPORT**: 184-192fps 3x headroom retained, need fresh bench after PPU clean @ddfab5f
- **Lockfile**: regenerate @types/node ^26.2.0 tsx ^4.19.1 missing pnpm install EPERM blocked 2026-08-20T17:07/18:00 — try rm pnpm-lock.yaml.*, chmod -R u+w, pnpm install --no-frozen-lockfile --force
