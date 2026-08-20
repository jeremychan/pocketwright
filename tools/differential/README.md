# Differential testing

Goal: compare execution vs trusted reference (SameBoy MIT, mGBA) cycle-by-cycle to find first divergence.

Ideal:
```
known state → reference trace + pocketwright trace → diff
```

Implementation Plan:
- Reference trace via SameBoy debug pipe (MIT allowed, no source copying — behavioural only)
- Or mGBA GDB stub (MPL-2, inspect binary output only)
- For each step: {pc, sp, a,f,b,c,d,e,h,l, ime, ie, if, ly, stat, tim​a, div, vram hash, fb crc}
- Binary search over frame checkpoint to isolate first diverging cycle.

Placeholder. Next agent should build `diff.ts` with Node child_process spawning reference.
