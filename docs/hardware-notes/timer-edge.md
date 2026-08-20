# Timer Edge & Overflow — Preliminary

Sources: Pan Docs Timer, Mooneye `acceptance/timer/rapid_toggle.gb`, Blargg `cgb_sound` etc.

- DIV is 16-bit internal counter incremented every M-cycle (256 M-cycles per 16-bit wrap? Actually 16384Hz → 256 M-cycles? Re-check Pan).
- TAC = 0bWW_E where E enable bit2, clock select bits1-0 choose bit 9/3/5/7 of internal DIV (DMG).
  - 00 4096 Hz bit9
  - 01 262144 Hz bit3
  - 10 65536 Hz bit5
  - 11 16384 Hz bit7
- TIMA incremented on **falling edge** of (DIV[bit] & TAC_enable). Not level. Edge detection critical.
- Writing DIV resets entire DIV counter to 0, may cause spurious inc if falling edge resolved.
- TIMA overflow: when TIMA=0xFF and inc'd, it becomes 0, then after 4 M-cycles (1 M? Actually 4 T? docs variant) it reloads TMA and requests timer interrupt. 4-cycle window where writing TIMA cancels reload.
- Writing TIMA to 0 during overflow window may suppress IF? Research needed via Mooneye `m3_timer_write_combined`.
- Writing TMA while reload imminent? Double-check.

Implement: `prevAndResult` boolean edge detector. Track overflow delay counter.

TODO: CGB double-speed affects DIV bits? Double speed divides frequencies logically? Actually TIMA runs at same 4MHz-derived? No, CGB double speed halves DIV increments per cycle? Need test.

Uncertainties flagged — expand with test observations.
