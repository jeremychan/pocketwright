# Timer Edge & Overflow — Verified (2026-08-20)

Sources: Pan Docs Timer, Mooneye `acceptance/timer/*`, `tima_write_reloading`, `tma_write_reloading`, `tima_reload`, Blargg cpu_instrs 02-interrupts, Boot DIV tests.

## Model (T-cycle base)

- Internal 16-bit DIV counter increments **every T-cycle** (4194304 Hz).
  - `DIV` IO (0xFF04) = `div>>8` (16384 Hz increment for upper byte).
  - This matches bit positions 9,3,5,7 for timer frequencies (Pan Docs).
- TAC (0xFF07): `bit2` = enable, `bits1-0` = clock select:
  - `00` 4096 Hz → DIV bit 9 (falling edge every 1024 T).
  - `01` 262144 Hz → bit 3 (every 16 T).
  - `10` 65536 Hz → bit 5 (every 64 T).
  - `11` 16384 Hz → bit 7 (every 256 T).
- `andResult = enable ? DIV[bit] : 0`.
- `fallingEdge = prevAndResult==1 && andResult==0` → TIMA increment.

## Writes creating TID

- **DIV write (0xFF04)**: resets DIV=0. If `prevAndResult==1`, now `andResult==0` → spurious TIMA inc (Mooneye `div_write`).
- **TAC write**: Changing enable or clock may cause `1->0` transition on `andResult` → spurious TIMA inc (Mooneye `rapid_toggle`, `timXX_div_trigger`). Must compute edge on TAC change.
- **Edge during overflow delay**: While `timaOverflowDelay` 1..4, further falling edges should be ignored (TIMA stays 0 until reload). Real HW pauses timer during reload.

## Overflow

- When TIMA=0xFF increments, it becomes 0x00 and starts `overflowDelay=4` T-cycles.
- After 4 T, TIMA=TMA (current TMA value, so TMA write during window takes effect) and Timer interrupt (IF bit2) requested.
- **TIMA write during delay** (0xFF05) cancels delay and pending interrupt, TIMA becomes written value, no reload (Mooneye `tima_write_reloading` expects cancel).
- **TMA write during delay**: Should affect reload value (Mooneye `tma_write_reloading`). If interrupt already fired and TIMA reloaded, TMA write does NOT change TIMA immediately (hw keeps old reload value).
- **Interrupt**: IF bit2 requested after 4 T. IF write high bits always read `111` (0xE0 mask). Bus stores only lower 5 bits.

## Serialization

- Must persist `div`, `tima`, `tma`, `tac`, `prevAndResult`, `timaOverflowDelay`, `interruptPending`.

## CGB Double-Speed

- TODO: In CGB double-speed, DIV timer frequencies are halved? Actually DIV still increments at same rate? Pan Docs: CGB double-speed affects CPU clock doubling, but timer runs at same 4MHz-derived? Need to verify with `tools/shootout-reference/testroms/daid/speed_switch_timing_div`. For now DMG model, stub double-speed as same; will be adjusted after failing CGB div tests.

## Tests passing 2026-08-20

- `timer.test.ts` 7 tests: falling edge, DIV spurious, TIMA overflow delay 4 T, TIMA write cancel, TMA write uses new value, TAC glitch, DIV no-edge.
- Integration in GameBoy: `gameboy.ts` ticks timer then `bus.requestInterrupt(2)` when `timer.popInterrupt()`.

## Remaining

- CGB speed switch timing
- DIV initial 0xABCC vs 0xAC00 – Boot ROM tests expect specific DIV after boot? DMG boot DIV = 0xAB?? (0xABCC scaffold). Need to verify against `boot_div-dmg0` acceptance.
