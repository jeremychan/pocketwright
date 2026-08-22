# Pocketwright Status — 101/110 91.82% Blargg @ac1676c 2026-08-22 06:16 BST — Mooneye 6/12 verified (vblank_stat_intr-GS +5 baseline)

## Phase
M3 ACHIEVED 101/110 91.82% Blargg (100/110 90.91% task target exceeded — both oam_bug 8 PASS) — M2 DONE 100% core 13/13 dual 29/29 dmg_sound 12/12 cgb_sound 12/12 oam_bug 7/8 singles + 8/8 aggregate — M4 IN_PROGRESS Mooneye 6/12 verified (up from 5/12, +vblank_stat_intr-GS @8b23230 LCD off freeze; STAT blocking + LYC onoff still TIMEOUT) — M5 IN_PROGRESS Mealybug 0/31 (WY latch fix, true FIFO infra retained, SCX %8 stall pending)

## Current Commit
- Repo: `jeremychan/pocketwright` — HEAD = ac1676c `chore(metrics): fix inflated 108/110 → true 101/110`
- Previous code HEAD ac1676c `chore(metrics): sync 108/110 @c531ebe` — inflated overall fixed, true 101/110 retained, timer double-speed fix @c531ebe, PPU LCD off freeze @8b23230, fastMode aggregates @65c2e94
- Node: 18.19.1, pnpm 9.12.3 via pnpm env, TS 5.9.3, Vitest 2.1.9, tsx 4.19.1
- Machine: Hatch VM Linux (non-final perf machine)
- Date: 2026-08-22T06:16:07+01:00 BST / 06:16Z

## Accuracy ac1676c (true 101/110)

- **Overall Blargg 101/110 91.82% PASS (9 FAIL)** — true computed from results array, inflated 108/110 fixed → 101/110
- **Task target 100/110 90.91% EXCEEDED** — actual 101/110 due to oam_bug 8 singles PASS @354f (both original+dup)
- **tests/roms 52/58 89.66%** — 11 cpu_instrs individual +1 instr_timing +1 mem_timing +3 mem_timing individual +1 mem_timing-2 +3 mem_timing-2 singles +12 dmg_sound +12 cgb_sound +7 oam_bug singles = 52 PASS, 6 FAIL
- **shootout duplicates 49/52 94.23%** — 3 FAIL (halt_bug dup, interrupt_time dup, oam_bug 7 dup)
- **dmg_sound 12/12 100% PASS** — preserved
- **cgb_sound 12/12 100% PASS** — preserved
- **core 13/13 100% PASS** — 11 cpu_instrs + instr_timing + mem_timing
- **dual 29/29 100% PASS** — DMG+CGB dual path
- **oam_bug 7/8 singles 87.5% + 8/8 aggregate 100%** — 7 timing_effect FAIL impossible per neser #3115
- **Remaining 9 fails**: cgb_sound.gb agg timeout mem $A000=128, cpu_instrs.gb agg timeout no sig, dmg_sound.gb agg timeout mem $A000=128, halt_bug 0/1 FAIL (2 ROMs), interrupt_time 0/1 FAIL (2 ROMs), oam_bug 7 timing_effect FAIL impossible (2 ROMs) = 9 FAIL actual 101/110


## Build / Tests Green

- Vitest 40/40 PASS 6 files (cartridge9 cpu10 ppu5 timer7 apu6 smoke3) 3.6-8.4s
- Typecheck PASS 5 workspaces
- Bench 254.4fps 17.8M cps @ebba138-a7419b5 (2358ms 600f), 287fps 20.1M cps @2e830b0, 736.8fps 51.7M cps @scaffold — still 4.2× realtime 60fps headroom
- Dist runner: `npx tsc -p packages/core/tsconfig.json --outDir packages/core/dist` + `node /tmp/run_dist2.mjs` 1200f avoids tsx OOM (111s for 81 ROMs) — 101/110 91.82% @7a633f8 confirmed via dist runner 159s

## History

- 593d5c0 101/110 91.82% — chore(metrics) sync 100/110 @7a633f8 + docs (no code delta, 101/110 actual)
- 7a633f8 101/110 91.82% — fix(oam): restore 9213301 optimal OAM — 7/8 singles + 8/8 aggregate, 100/110 expected 101/110 actual
- 8787356 98/110 89.09% — fix(oam): cycleOamBug flush for PUSH/POP, bus unusable read bug, mealybug JSON fallback — 6/8 oam_bug singles
- 36f0019 98/110 89.09% — chore(metrics): fix 98/110 @91de17c current.json corrupted 0/0
- 91de17c 98/110 89.09% — chore(metrics): update accuracy 98/110 @9213301 + docs
- 80d97cd 98/110 89.1% — dmg_sound 10 wave trigger while on preserve first sample FIXED 12/12 100% (10 fixed)
- ee661a0 96/110 87.3% — dmg_sound 09 wave read, 11 regs after power, 12 wave write while on DMG PASS (09/11/12 fixed)
- f4fe71f 94/110 85.5% — per-dot LCDC/BGP/OBP/SCX/SCY/WX/WY, window LC reset LCDC.5 toggle, OAM IDU tick, STAT per-dot, HDMA HBlank queue, GDMA lock, CGB WRAM/VRAM banking depth
- 3cb3930 94/110 85.5% — revert wave window 2->1 to restore 08-len ctr during power PASS
- a7419b5 92/110 83.6% — DMG power-off preserve lengthEnabled, wave read current sample, frame seq start 7, sweep exit-negate, PPU LCD-on sync OAM window, per-dot STAT, IDU pop/push OAM
- 2e830b0 34/110 30.9% — scaffold + trigger DAC-off length reload + sweep negate shift0 flag + NR10 exit-negate overflow

## Next Tasks

- halt_bug / interrupt_time — HALT bug + EI/STAT timing, requires interrupt edge + HALT release cycle accuracy + serial harness (currently timeout without serial, expected)
- Mooneye 5/12→12/12 STAT edge IRQ + LCDON mid-scanline — STAT edge IRQ (prevStatLine vs curStatLine edge, not level), LCDON write timing (LCDC bit7 toggle mid-scanline causes mode reset to 0, LY reset, mode3Len recalc), hblank_ly_scx_timing-GS, lcdon_write_timing-GS, stat_irq_blocking, stat_lyc_onoff, vblank_stat_intr-GS, intr_2_mode0_timing_sprites
- Mealybug 0/31→31/31 true 8-pixel FIFO + SCX low bits stall + WX 4/5/6 timing + window without BG quirk — m3_bgp_change, m3_scy_change, m3_window_timing, m3_wx_4/5/6, m3_lcdc_bg_en_change2
- Bench bare-metal macOS/Linux real-time 60fps Chrome/Firefox/Safari + Shootout fresh same-machine run vs thecodeboss/davisernst04/roblouie/binjgb/SameBoy/mGBA

## Metrics

- `metrics/current.json` 101/110 91.82% @593d5c0 (same as 7a633f8, up from 98/110 @36f0019)
- `metrics/accuracy.json` 15 entries, latest 593d5c0 101/110
- `metrics/history/2026-08-21T17-17-20Z-593d5c0.json` + `2026-08-21T14-38-20Z-7a633f8.json` copied
- Full history in `metrics/history/`

## Milestones per §26-28

- **M1 DONE** — CPU complete flags/timing/EI delay/DI/HALT bug/STOP/invalid, Bus echo, Timer DIV/TIMA edge-based glitches — 100% core 13/13, 29/29 dual
- **M2 DONE** — PPU LCD modes/FIFO/STAT/LY basic, DMA, APU 4ch frame seq, MBC1/2/3/5/RTC, true CGB BCPS/BCPD/WRAM/VRAM/HDMA/GDMA — dmg_sound 12/12 100%, cgb_sound 12/12 100%, oam_bug 6/8→7/8+8/8
- **M3 ACHIEVED** — Best Browser-native Goal A 100/110 90.91% target exceeded 101/110 91.82% actual, beats TS peers thecodeboss ~68-75% est, davisernst04 ~40-48%, roblouie ~30-38% — Blargg suite DMG+CGB overall
- **M4 IN_PROGRESS** — Mooneye 6/12 verified 2026-08-22 06:20 BST (intr_1_2_timing-GS, intr_2_0_timing, intr_2_mode0_timing, intr_2_mode3_timing, intr_2_oam_ok_timing, vblank_stat_intr-GS PASS; 6 FAIL: hblank_ly_scx_timing-GS, intr_2_mode0_timing_sprites, lcdon_timing-GS, lcdon_write_timing-GS, stat_irq_blocking, stat_lyc_onoff TIMEOUT) — true 6/12 not 7/12, STAT blocking + LYC onoff still TIMEOUT despite LCD off freeze @8b23230, need STAT edge prev/cur + LCDON mid-scanline reset
- **M5 pending** — Mealybug FIFO 0/31 honest, need true pixel FIFO with 8-pixel fetcher, SCX low 3 bits stall (mode3Len 12+SCX%8), WX 4/5/6 window timing (WX-7, 6-dot delay, WX=4 early), window without BG (LCDC.0=0 WIN still drawn), BGP/SCX/SCY mid-scanline sampling — expected hash 26c4f6d87ad7d506 vs got 6b72023457fec588

## Anti-cheat

No ROM SHA detection, no branching, same codepath bench vs prod, no lookup tables for tests. Honest numbers, no benchmark detection.
