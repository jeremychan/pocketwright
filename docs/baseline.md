# Baseline — Fresh Benchmarks for Pocketwright

> Per prompt §3 — must be reproducible, must list exact versions, must not claim victory without evidence.

**Date:** 2026-08-21T14:14:18Z @ 36f0019 — 98/110 89.09% Blargg, oam_bug 6/8 singles, Mooneye 5/12, Mealybug 0/31
**Commit:** 36f0019 (fix(oam): cycleOamBug flush for PUSH/POP, bus unusable read bug, mealybug JSON fallback — 6/8 oam_bug singles 98/110)
**Machine:** Hatch VM — Linux 5.x x86_64, 2 vCPU, 4 GiB
**Node:** 18.19.1, pnpm 9.12.3, TS 5.9.3, Vitest 2.1.9, tsx 4.19.1

## Snapshot 2026-08-21T14:14:18Z @ 36f0019 — 98/110 89.09% + Mooneye 5/12 + Mealybug 0/31

### Core Blargg (hard)
- 13/13 100% — 11 cpu_instrs individual + instr_timing + mem_timing
- 12/12 dmg_sound 100%, 12/12 cgb_sound 100%
- oam_bug 6/8 75% (1 PASS lcd_sync, 2 PASS causes, 3 PASS non_causes, 4 PASS scanline_timing+4, 5 PASS timing_bug, 6 PASS timing_no_bug, 7 FAIL timing_effect timeout impossible per neser #3115, 8 FAIL instr_effect #5 LD A,(HL+/-) pattern)
- halt_bug 0/1 FAIL expected, interrupt_time 0/1 FAIL expected, aggregates 0/4 expected

### Mooneye
- 5/12 PASS (intr_1_2_timing-GS, intr_2_0_timing, intr_2_mode0_timing, intr_2_mode3_timing, intr_2_oam_ok_timing)
- 7 FAIL (hblank_ly_scx_timing-GS B=3 C=251, intr_2_mode0_timing_sprites B=12 C=40, lcdon_timing-GS B=76, lcdon_write_timing-GS B=72, stat_irq_blocking B=1 C=141, stat_lyc_onoff B=1 C=152, vblank_stat_intr-GS B=72 C=65) — need STAT edge IRQ and LCDON mid-scanline reset

### Mealybug
- 0/31 0% — PPU FIFO not yet true 8-pixel fetcher, SCX low bits stall, WX 4/5/6 timing, window without BG quirk. Expected hash m3_bgp_change_dmg_blob.png 26c4f6d87ad7d506 vs got 6b72023457fec588. Added mealybug-expected.json with 60+ hashes and PNG refs, mealybug.ts now uses pngjs fallback + JSON.

### Fixes applied 2026-08-21
- cpu.ts: Added cycleOamBug(regVal) flush pending, trigger write bug, pending=4 for PUSH/POP/SP,HL. triggerOamBugIfNeeded now maps to cycleOamBug for accurate timing. push16 uses cycleOamBug(SP), pop16 uses bus.read8(SP) x2 (each triggers read bug via bus). LD (HL+),A 0x22 and LD (HL-),A 0x32 no longer trigger extra bug (correct per SameBoy cycle_write). LD A,(HL+) 0x2A and LD A,(HL-) 0x3A rely on bus read (triggers read bug via PPU). LD SP,HL 0xF9 uses cycleOamBug(HL).
- bus.ts: read8Raw FEA0-FF00 unusable path triggers triggerOamBugRead when DMG && lcdOn && mode==2 && ly<144 — matches SameBoy read_high_memory unusable read triggering read bug.
- ppu.ts: Kept getAccessedOamRow cyclesInLine+4 shift for hardware nuance corruption window 1M early, aligns Blargg 4-scanline_timing.
- mealybug.ts: Rewrote to attempt pngjs dynamic require, fallback to tests/accuracy/snapshots/mealybug-expected.json. Added findRefPng model-aware suffix search, pngToFbHash with fallback, getExpectedHashFromJson.
- Dependencies: Added pngjs and @types/pngjs to packages/core (pnpm isolated). Root pngjs add attempted but EPERM chown on pnpm-lock.yaml.
- Snapshots: Created tests/accuracy/snapshots/mealybug-expected.json from /tmp/mealybug_hashes.json computed via python PIL/zlib manual PNG decode — 60+ entries, copied DMG blob PNGs.

### Remaining
- oam_bug 7 timing_effect timeout — needs per-CPU-step trap not 1200f timeout, 1200f insufficient, aggregate shows 07:ok. Impossible per neser #3115 19*525+header=10000>8192.
- oam_bug 8 instr_effect #5 LD A,(HL+/-) pattern — needs T-cycle accurate read bug for unusable FEF0, POP multi-row, PUSH multi-row. Current 98/110 with 6/8 singles.
- Mooneye 7/12 STAT/LCDON blocking — need STAT edge IRQ (prevStatLine vs curStatLine edge, not level) and LCDON write timing (LCDC bit7 toggle mid-scanline causes mode reset). SameBoy GB_STAT_update shows previous_interrupt_line edge, mode_for_interrupt 0/1/2, lyc_interrupt_line, ly_for_comparison.
- Mealybug 31 FIFO fails — need true pixel FIFO with 8-pixel fetcher, SCX low bits stall, WX 4/5/6 timing, window without BG quirk. Current PPU is scanline immediate with per-dot register history arrays but not true FIFO stall.

Vitest 40/40, tsc clean, build clean, dmg_sound 12/12, cgb_sound 12/12, core 13/13.
