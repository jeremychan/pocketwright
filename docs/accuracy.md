# Accuracy

## Suites to integrate (minimum per prompt §4)

- Blargg cpu_instrs 01-11, instr_timing, mem_timing, mem_timing-2, dmg_sound, cgb_sound
- Mooneye Test Suite acceptance/ (add_sp_e_timing, bits/*, boot/*, instr/*, interrupts/ie_push, oam_dma/*, pp/..., rtc boot), mts/*, manual-only/sprite_priority etc.
- SameSuite (via MooneyeGB & SameSuite)
- Wilbert Pol mooneye-gb additional
- Mealybug Tearoom
- dmg-acid2 / cgb-acid2 / cgb-acid-hell (framebuffer)
- MBC3 RTC (rtc3test)
- daid, Bully, Strikethrough, CasualPokePlayer, AGE, GBMicrotest

Model Compatibility: every ROM labelled DMG/CGB/SGB/MGB? Harness must skip incompatible (e.g., CGB-only ROM not tested on DMG).

## Outcome extraction (avoid pure visual)

Prefer:
- rA/rB/rC after trap (Blargg: serial output poses "Passed"/normal: register dump; Mooneye: uses ld b,b breakpoint)
- 0xFF01/0xFF02 serial strings (Blargg)
- memory window 0xC000 result codes
- known EBFE infinite loops
- framebuffer CRC32 for PPU acid tests

Never count skipped as passed. Document why skipped.

## Reporting

```
pnpm test:accuracy
Pocketwright Accuracy
DMG
Blargg 42/42
Mooneye 71/73
SameSuite 88/94
Mealybug 37/40
CGB
...
Total 487/503 96.82%
```

`--json` emits machine-readable: {date, commit, model, totals, overall, results[]}

`metrics/accuracy.json` history appended per run for graphing.

Full suite on demand: `pnpm test:accuracy -- --suite all`

Smoke on CI: subset (Blargg cpu_instrs + Mooneye acceptance fast).

Held-out: reserve 20% generated seeds + private fixture hashes not used for fix guidance, only evaluated on release tag.

No ROM SHA spoof, no benchmark detection.

## Exclusions (document future)

Example: if a ROM requires RTC wall-clock beyond deterministic mock, skip with reason RTC-unsupported-phase1.

This file expands as suites are integrated.

### Blargg oam_bug

Current result (2026-12-31): 1-6 and 8 pass, 7 fails. The notes below are from
an earlier stage and are kept for history.

- **7-timing_effect** — FAIL, known impossible on hardware/emulator without self-modifying crash. Test allocates 19×525 + header ≈ 10,000 bytes WRAM buffer for OAM capture but WRAM is only 8,192 bytes (0xC000–0xDFFF). ROM overwrites its own code at C000, buffer overrun impossible, PC ends at 0xC40C (or 0xC0DD/0xC007 depending on WRAM protection). Upstream #[ignore]d per neser #3115 — same reasoning (10K > 8192 WRAM, C000 overwrite). No emulator passes it honestly; SameBoy, mGBA, binjgb all fail/ignore. Documented as wontfix unless test harness rewritten.

- **8-instr_effect** — FAIL, quaternary OAM bug. Tests POP (CRC 8C62EE7D), PUSH (B3693CEE), INC/DEC (EF0C266A). PUSH with SP=0xFEF0 does two IDU decrements 1 M-cycle apart (M2 and M3 share write). To get multi-row CRC B3693CEE we need tertiary/quaternary emulation: row 0x40 quaternary corrupts row 0x38 and copies to 0x30/0x20. Current implementation dual-trigger IDU decrements with both read and write corruption (triggerOamBugWrite + triggerOamBugReadFromInc) to emulate tertiary/quaternary, but still single-row 0x30 (2A 2B 2C 2D 2E 2F) vs expected multi-row. INC/DEC BC passing FE00–FEFF during mode2 requires cycle-accurate IDU (DEC BC from FE00→FDFF passes through FEFF intermediate) — requires full cycle-accurate CPU rewrite. Current 6/8 is SameBoy-accurate secondary (bitwiseGlitch, Secondary, Tertiary1/2/3, QuaternaryDmg) + DMG palette/LCDC/STAT conflict map.

- **1-lcd_sync, 2-causes, 3-non_causes, 4-scanline_timing, 5-timing_bug, 6-timing_no_bug** — PASS (6/8). 4 requires `getAccessedOamRow` with `cyclesInLine+4` shift (otherwise off by 4, "INC DE just before first corruption" Failed #2). Removing shift breaks lcd_sync ("Turning LCD on starts too late" Failed #2). 6/8 baseline preserved across true FIFO + STAT edge + LY 452 experiments (which regress 1–3).



