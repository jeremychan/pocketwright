# Accuracy

The score Pocketwright reports is its result on the
[GBEmulatorShootout](https://github.com/gbdev/GBEmulatorShootout) test list:
264 ROM and model pairs (167 DMG, 94 CGB, 3 SGB). `STATUS.md` has the current
number and its history.

## Setup

The ROMs and reference images are not committed. Clone upstream into the
gitignored path the runners expect:

```bash
git clone https://github.com/gbdev/GBEmulatorShootout tools/shootout-reference
```

`tools/shootout/tests.json` is the committed list of tests. Regenerate it with
`python3 tools/shootout/gen-manifest.py`.

## How a test is scored

A test passes when the 160x144 screen matches a reference image: both are
converted to grayscale, and every pixel must be within 50 of the reference.
There is no other pass condition.

- **PASS**: the screen matched before the time limit (the test's runtime plus
  6 seconds).
- **FAIL**: it did not.
- **INFO**: upstream has no reference image for the test, so it can neither
  pass nor fail. There are 3.

The headline counts PASS and INFO over all tests run, as upstream does.

## Runners

| Runner | Time limit | Use it for |
|---|---|---|
| `bun tools/shootout-run.ts --no-cache` | Emulated frames, every frame checked | Accuracy work. Fast, and gives the same result on any machine |
| `python tools/shootout/upstream/run.py --shootout tools/shootout-reference` | Wall clock, one check every 0.1 s, using upstream's own code | Checking the emulator is also fast enough |
| `npx tsx tools/run-rom-hash.ts --focused` | 10 frames | Quick check of 14 Mealybug frame hashes. Needs the ROMs in `tests/roms/mealybug` |

CI runs the second one on Windows and Linux for pull requests that touch the
core (`.github/workflows/shootout.yml`). It fails only if a test crashes, so
read the headline in the log.

`pnpm test:accuracy` is an older, separate harness. It also reads serial output
and CPU registers, covers ROMs outside the shootout list, and reports its own
totals. Those totals are not the shootout score. Skipped tests are never
counted as passed.

## Known failures

- **daid `ppu_scanline_bgp` (DMG)** is the only failure in the shootout list,
  464 pixels from the closest reference image. Hardware units differ in when
  palette changes land, which may explain it, but that is not proven.
- **Blargg `oam_bug/7-timing_effect`** is not in the shootout list. See below.

## Historical notes: Blargg oam_bug

Today 1-6 and 8 pass and 7 fails. These notes are from an earlier stage, when 8
still failed. Their claims about other emulators were not rechecked.

- **7-timing_effect** — FAIL, known impossible on hardware/emulator without self-modifying crash. Test allocates 19×525 + header ≈ 10,000 bytes WRAM buffer for OAM capture but WRAM is only 8,192 bytes (0xC000–0xDFFF). ROM overwrites its own code at C000, buffer overrun impossible, PC ends at 0xC40C (or 0xC0DD/0xC007 depending on WRAM protection). Upstream #[ignore]d per neser #3115 — same reasoning (10K > 8192 WRAM, C000 overwrite). No emulator passes it honestly; SameBoy, mGBA, binjgb all fail/ignore. Documented as wontfix unless test harness rewritten.

- **8-instr_effect** — FAIL, quaternary OAM bug. Tests POP (CRC 8C62EE7D), PUSH (B3693CEE), INC/DEC (EF0C266A). PUSH with SP=0xFEF0 does two IDU decrements 1 M-cycle apart (M2 and M3 share write). To get multi-row CRC B3693CEE we need tertiary/quaternary emulation: row 0x40 quaternary corrupts row 0x38 and copies to 0x30/0x20. Current implementation dual-trigger IDU decrements with both read and write corruption (triggerOamBugWrite + triggerOamBugReadFromInc) to emulate tertiary/quaternary, but still single-row 0x30 (2A 2B 2C 2D 2E 2F) vs expected multi-row. INC/DEC BC passing FE00–FEFF during mode2 requires cycle-accurate IDU (DEC BC from FE00→FDFF passes through FEFF intermediate) — requires full cycle-accurate CPU rewrite. Current 6/8 is SameBoy-accurate secondary (bitwiseGlitch, Secondary, Tertiary1/2/3, QuaternaryDmg) + DMG palette/LCDC/STAT conflict map.

- **1-lcd_sync, 2-causes, 3-non_causes, 4-scanline_timing, 5-timing_bug, 6-timing_no_bug** — PASS (6/8). 4 requires `getAccessedOamRow` with `cyclesInLine+4` shift (otherwise off by 4, "INC DE just before first corruption" Failed #2). Removing shift breaks lcd_sync ("Turning LCD on starts too late" Failed #2). 6/8 baseline preserved across true FIFO + STAT edge + LY 452 experiments (which regress 1–3).
