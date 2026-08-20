# Accuracy harness

See docs/accuracy.md.

Wiring:
- Discovers *.gb in tests/fixtures/ + tests/roms/ if present + tools/shootout-reference/testroms/
- Sidecar JSON per suite defines pass criteria (serial contains "Passed", regA == 0x01, memory[0xC000]==0x03, etc)
- Runs via core headless GameBoy class: await gb.loadRom(rom); gb.runUntil(...); inspect result

Placeholder for Phase 1 — Phase 2 integrates first 20 Blargg ROMs.
