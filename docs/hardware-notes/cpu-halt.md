# HALT Bug & EI Delay

- HALT bug (DMG): when IME=0 and IE&IF !=0, HALT does *not* enter low-power, but fails to increment PC on next fetch. Effectively CPU continues with two-times PC? Actually opcode after HALT executed twice. Manifests as test `halt_bug.gb`.

- EI delay: EI sets internal flag so IME becomes 1 *after next instruction*. EI EI sequence: first EI pending, second EI overwrites? Real: first EI's delay field must allow interrupts one instruction after second EI. Implement `eiDelay: 0..2`.

- DI immediate.

- STOP in DMG halts until button, CGB STOP switches speed when KEY1 bit0 set.

TODO: STOP mid-VB etc.
