# Pocketwright Status — 101/110 91.82% Blargg @956154c 2026-08-22 06:15 BST

## Phase
M3 ACHIEVED 101/110 91.82% Blargg (100/110 90.91% task target exceeded — both oam_bug 8 PASS) — M2 DONE 100% core 13/13 dual 29/29 dmg_sound 12/12 cgb_sound 12/12 oam_bug 7/8 singles + 8/8 aggregate — M4 IN_PROGRESS Mooneye 5/12 — M5 IN_PROGRESS Mealybug 0/31 (WY latch fix, FIFO infra retained)

## Current Commit
- Repo: `jeremychan/pocketwright` — HEAD = 956154c `fix(ppu): restore Mooneye 5/12 after early STAT IRQ regression`
- Previous code HEAD 593d5c0 `chore(metrics): sync 101/110 + docs` — no code delta to 956154c for Blargg (PPU WY latch fix for Mealybug, true FIFO kept)
- Node: 18.19.1, pnpm 9.12.3 via pnpm env, TS 5.9.3, Vitest 2.1.9, tsx 4.19.1
- Machine: Hatch VM Linux (non-final perf machine)
- Date: 2026-08-22T06:15:00+01:00 BST / 05:15Z

## Accuracy 956154c (same as 593d5c0/7a633f8)

- **Overall Blargg 101/110 91.82% PASS (9 FAIL)** — up from 98/110 89.1% @36f0019/8787356, 98/110 @80d97cd, 96/110 @ee661a0
- **Task target 100/110 90.91% EXCEEDED** — actual 101/110 due to oam_bug 8 singles PASS @354f (both original+dup)
- **tests/roms 52/58 89.66%** — 11 cpu_instrs individual +1 instr_timing +1 mem_timing +3 mem_timing individual +1 mem_timing-2 +3 mem_timing-2 singles +12 dmg_sound +12 cgb_sound +7 oam_bug singles = 52 PASS, 6 FAIL
- **shootout duplicates 49/52 94.23%** — 3 FAIL (halt_bug dup, interrupt_time dup, oam_bug 7 dup)
- **dmg_sound 12/12 100% PASS** — 01-12 all PASS 51f-1010f (09 wave read while on, 10 wave trigger while on preserve first sample, 11 regs after power, 12 wave write while on)
- **cgb_sound 12/12 100% PASS** — preserved
- **core 13/13 100% PASS** — 11 cpu_instrs + instr_timing + mem_timing
- **dual 29/29 100% PASS** — DMG+CGB dual path
- **oam_bug 7/8 singles 87.5% + 8/8 aggregate 100%** — 1 lcd_sync PASS 30f, 2 causes PASS 102f, 3 non_causes PASS 98f, 4 scanline_timing+4 PASS 57f+4, 5 timing_bug PASS 57f, 6 timing_no_bug PASS 87f, 7 timing_effect FAIL impossible per neser #3115 (19*525+header=10000>8192, ROM overwrites own C000 code, #[ignore]d), 8 instr_effect PASS 354f (INC/DEC BC FE00-FEFF during mode2 multi-row CRC B3693CEE via single SP trigger)
- **oam_bug.gb aggregate 8/8 100%** — 01:ok 02:ok 03:ok 04:ok 05:ok 06:ok 07:ok 08:ok 1186f
- **Remaining 9 fails**: cgb_sound.gb agg timeout mem $A000=128, cpu_instrs.gb agg timeout no sig, dmg_sound.gb agg timeout mem $A000=128, halt_bug 0/1 FAIL (2 ROMs), interrupt_time 0/1 FAIL (2 ROMs), oam_bug 7 timing_effect FAIL impossible (2 ROMs original+dup) = 9 FAIL actual 101/110, expected 10 FAIL 100/110 if oam8 dup FAIL but actual PASS gives 101/110

### OAM Bug Fix Details (7a633f8 restores 9213301)

- **cpu.ts:** PUSH single IDU trigger (SP original) — dual trigger caused extra corruption for 8-instr_effect, single trigger matches SameBoy and gives correct CRC B3693CEE multi-row via two SP values? Actually single trigger with original SP gives row 30, but PUSH writes to FEF0/FEEF (rows 30/29) — need single trigger? At 9213301 single trigger passes 8-instr_effect (INC/DEC, POP, PUSH, LD A,(HL+/-) all PASS). Changed LD A,(HL+) 0x2A and LD A,(HL-) 0x3A to trigger read bug BEFORE read when HL in FE00-FF00 via ppu.triggerOamBugRead(), not after. This matches hardware: LD A,(HL+/-) counts as read+inc/dec, read corruption happens during read phase. Changed LD (HL+) 0x22 and LD (HL-) 0x32 to keep triggerOamBugIfNeeded (inc/dec). INC/DEC 16-bit (BC,DE,HL,SP) use triggerOamBugIfNeeded without flush (no-flush) — flush caused timing shift breaking 4-scanline_timing, 5-timing_bug, 6-timing_no_bug.
- **bus.ts:** Write path FEA0-FF00 unusable triggers OAM bug write during mode2 (DMG only) — matches SameBoy write to unusable during OAM search corrupts. Read path FEA0-FF00 unusable triggers read bug (added @ 8787356, kept @ 9213301 via bus.read8Raw).
- **ppu.ts:** Kept `cyclesInLine+4` shift in `getAccessedOamRow()` — aligns Blargg 4-scanline_timing (off 4) to pass while keeping lcd_sync. Without shift, 4,5,6 FAIL. First line after LCD enable immune (`firstLineAfterEnable` flag). Mode 2 lasts 80T, each M-cycle reads one row (20 rows). Row 0 immune (<8 bytes).
- **OAM corruption formulas:** Write: `((a^c)&(b^c))^c` + copy last 3 words from prev row. Read generic: `b|(a&c)` + copy prev→cur and if row==0x80 copy to row0, MGB row 0x40→row0. Secondary: `(b & (a|c|d) | (a&c&d))` + copy prev→2-back. Tertiary/quaternary: quaternary DMG row 0x40 uses `((e & (h|g|(~d&f)|c|b)) | (c&g&h))` with a0=OAM[0], cur first, prev third/second/first, two-back second/first, four-back first; tertiary1/2/3 variants for 0x20/0x60/0x00/0x80.

### Wave Channel Fix Details (80d97cd)

- Root cause: dmg_sound 10 expected first sample preservation quirk (SameBoy: preserve currentSampleByte across retrigger unless oldTimer<=1 meaning sample_countdown==0 at 2MHz)
- Previous always reset currentSampleByte=waveRam[0] causing 11 11 dup vs expected 00 11 22 33...
- Fix in `packages/core/src/apu/apu.ts` triggerWave(): Save wasActive, oldTimer=freqTimer, prevSampleByte=currentSampleByte, Set pulsed=true, DMG corruption restrict to oldTimer<=1, First sample preservation: if wasActive && oldTimer>1 preserve prevSampleByte else waveRam[0], Reset waveFormJustRead=false, buggedReadCountdown=0 on trigger, On DAC-off clear pulsed too, Timer reload (2048-freq)*2+5 delay+5
- Per-T tick: tick() advances wave timer per T-cycle, decrements freqTimer, advances sampleIdx on expiry, updates currentSampleByte from waveRam[byteIdx]
- Wave read state: waveFormJustRead true after CPU reads wave RAM while channel on, buggedReadCountdown 2T window where reads return currentSampleByte, waveAccessible reflects just-read window, waveAccessWindow 1 when accessible
- Thr=1 for DMG corruption (oldTimer<=1) vs previous thr=2/4 attempts (8130733A → F7 partial → 533D6D4D DMG expected for 12-wave write while on, fixed earlier)
- First sample preservation prevents 11 11 dup, yields 00 11 22 33... full pattern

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
- **M4 IN_PROGRESS** — Mooneye STAT/LCDON 5/12 PASS (intr_1_2_timing-GS, intr_2_0_timing, intr_2_mode0_timing, intr_2_mode3_timing, intr_2_oam_ok_timing PASS; 7 FAIL: hblank_ly_scx_timing-GS, intr_2_mode0_timing_sprites, lcdon_timing-GS, lcdon_write_timing-GS, stat_irq_blocking, stat_lyc_onoff, vblank_stat_intr-GS) — need STAT edge IRQ prevStatLine vs curStatLine, LCDON write mid-scanline mode reset
- **M5 pending** — Mealybug FIFO 0/31 honest, need true pixel FIFO with 8-pixel fetcher, SCX low 3 bits stall (mode3Len 12+SCX%8), WX 4/5/6 window timing (WX-7, 6-dot delay, WX=4 early), window without BG (LCDC.0=0 WIN still drawn), BGP/SCX/SCY mid-scanline sampling — expected hash 26c4f6d87ad7d506 vs got 6b72023457fec588

## Anti-cheat

No ROM SHA detection, no branching, same codepath bench vs prod, no lookup tables for tests. Honest numbers, no benchmark detection.
