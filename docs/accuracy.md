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

