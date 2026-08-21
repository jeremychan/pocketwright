# Pocketwright Status — 98/110 89.1% Blargg @80d97cd 2026-08-21 13:01 BST

## Phase
Phase M2 IN_PROGRESS — 100% core 13/13, 29/29 dual, 98/110 89.1% Blargg, dmg_sound 12/12 100% PASS (10 fixed), cgb_sound 12/12 100% PASS, oam_bug 6/8 75% PASS

## Current Commit
- Repo: `jeremychan/pocketwright` — HEAD = 80d97cd47c7e48857f300ac87cdc95cec75f4b1d `fix(apu): dmg_sound 10 wave trigger while on - preserve first sample`
- Node: 18.19.1, pnpm 9.12.3 via pnpm env, TS 5.9.3, Vitest 2.1.9, tsx 4.19.1
- Machine: Hatch VM Linux (non-final perf machine)
- Date: 2026-08-21T13:01:00+01:00 BST / 12:01Z

## Accuracy 80d97cd

- **Overall Blargg 98/110 89.1% PASS (12 FAIL)** — up from 96/110 87.3% @ee661a0, 94/110 85.5% @3cb3930/f4fe71f, 92/110 83.6% @a7419b5
- **tests/roms 50/58 86.2%** — 11 cpu_instrs individual +1 instr_timing +1 mem_timing +3 mem_timing individual +1 mem_timing-2 +3 mem_timing-2 singles +12 dmg_sound +12 cgb_sound +6 oam_bug = 50 PASS, 8 FAIL
- **shootout duplicates 48/52 92.3%** — 4 FAIL (halt_bug dup, interrupt_time dup, oam_bug 7 dup, oam_bug 8 dup)
- **dmg_sound 12/12 100% PASS** — FIXED 10-wave trigger while on (00 11 22 33 44 55 66 77 88 99 AA BB CC DD EE FF full pattern vs 11 11 dup)
- **cgb_sound 12/12 100% PASS** — preserved
- **core 13/13 100% PASS** — 11 cpu_instrs + instr_timing + mem_timing
- **dual 29/29 100% PASS**
- **oam_bug 6/8 75% PASS** — 1 lcd_sync,2 causes,3 non_causes,4 scanline_timing+4,5 timing_bug,6 timing_no_bug PASS, 7 timing_effect FAIL (known impossible 10K WRAM buffer overrun 19*525+header=10000>8192, ROM overwrites C000 code, #[ignore]d per neser #3115), 8 instr_effect FAIL quaternary (POP 8C62EE7D, PUSH B3693CEE, INC/DEC EF0C266A, requires cycle-accurate CPU rewrite for DEC BC FE00-FEFF during mode2)
- **Remaining 12 fails**: cgb_sound.gb agg, cpu_instrs.gb agg, dmg_sound.gb agg, oam_bug.gb agg, halt_bug, interrupt_time, oam_bug 7, oam_bug 8 + 4 dup (halt, interrupt, oam7, oam8)

### Wave Channel Fix Details (80d97cd)

- Root cause: dmg_sound 10 expected first sample preservation quirk (SameBoy: preserve currentSampleByte across retrigger unless oldTimer<=1 meaning sample_countdown==0 at 2MHz)
- Previous always reset currentSampleByte=waveRam[0] causing 11 11 dup vs expected 00 11 22 33...
- Fix in `packages/core/src/apu/apu.ts` triggerWave():
  - Save wasActive, oldTimer=freqTimer, prevSampleByte=currentSampleByte
  - Set pulsed=true
  - DMG corruption restrict to oldTimer<=1 (sample_countdown==0) — not freqTimer<=4
  - First sample preservation: if wasActive && oldTimer>1 preserve prevSampleByte else waveRam[0]
  - Reset waveFormJustRead=false, buggedReadCountdown=0 on trigger
  - On DAC-off clear pulsed too
  - Timer reload (2048-freq)*2+5 delay+5
- Per-T tick: tick() advances wave timer per T-cycle, decrements freqTimer, advances sampleIdx on expiry, updates currentSampleByte from waveRam[byteIdx]
- Wave read state: waveFormJustRead true after CPU reads wave RAM while channel on, buggedReadCountdown 2T window where reads return currentSampleByte, waveAccessible reflects just-read window, waveAccessWindow 1 when accessible
- Thr=1 for DMG corruption (oldTimer<=1) vs previous thr=2/4 attempts (8130733A → F7 partial → 533D6D4D DMG expected for 12-wave write while on, fixed earlier)
- First sample preservation prevents 11 11 dup, yields 00 11 22 33... full pattern

## Build / Tests Green

- Vitest 40/40 PASS 6 files (cartridge9 cpu10 ppu5 timer7 apu6 smoke3) 3.6-8.4s
- Typecheck PASS 5 workspaces
- Bench 254.4fps 17.8M cps @ebba138-a7419b5 (2358ms 600f), 287fps 20.1M cps @2e830b0, 736.8fps 51.7M cps @scaffold — still 4.2× realtime 60fps headroom
- Dist runner: `npx tsc -p packages/core/tsconfig.json --outDir packages/core/dist` + `node /tmp/run_dist2.mjs` 1200f avoids tsx OOM (111s for 81 ROMs)

## History

- 80d97cd 98/110 89.1% — dmg_sound 10 wave trigger while on preserve first sample FIXED 12/12 100% (10 fixed)
- ee661a0 96/110 87.3% — dmg_sound 09 wave read, 11 regs after power, 12 wave write while on DMG PASS (09/11/12 fixed)
- f4fe71f 94/110 85.5% — per-dot LCDC/BGP/OBP/SCX/SCY/WX/WY, window LC reset LCDC.5 toggle, OAM IDU tick, STAT per-dot, HDMA HBlank queue, GDMA lock, CGB WRAM/VRAM banking depth
- 3cb3930 94/110 85.5% — revert wave window 2->1 to restore 08-len ctr during power PASS
- a7419b5 92/110 83.6% — DMG power-off preserve lengthEnabled, wave read current sample, frame seq start 7, sweep exit-negate, PPU LCD-on sync OAM window, per-dot STAT, IDU pop/push OAM
- 2e830b0 34/110 30.9% — scaffold + trigger DAC-off length reload + sweep negate shift0 flag + NR10 exit-negate overflow

## Next Tasks

- oam_bug 7-8 — timing_effect buffer-overrun harness ignore + instr_effect PUSH single row 0x30 vs multi-row CRC B3693CEE — FIFO/STAT pending, cycle-accurate CPU rewrite needed
- halt_bug / interrupt_time — HALT bug + EI/STAT timing, requires interrupt edge + HALT release cycle accuracy
- Mooneye acceptance/timing + Mealybug PPU mid-scanline window line counter + HDMA/GDMA + CGB double-speed — PPU FIFO/STAT remaining
- Bench bare-metal macOS/Linux real-time 60fps Chrome/Firefox/Safari + Shootout fresh same-machine run vs thecodeboss/davisernst04/roblouie/binjgb/SameBoy/mGBA

## Metrics

- `metrics/current.json` 98/110 89.1% @80d97cd (was 96/110 @ee661a0 72/85 84.7% stale DMG-only)
- `metrics/accuracy.json` 14 entries, latest 80d97cd 98/110
- `metrics/history/2026-08-21T13-07Z-80d97cd.json` copied
- Full history in `metrics/history/`

## Anti-cheat

No ROM SHA detection, no branching, same codepath bench vs prod, no lookup tables for tests.
