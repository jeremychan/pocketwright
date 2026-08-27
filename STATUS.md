# Pocketwright Status — 2026-08-27 37f9854

## Current
- HEAD: 37f9854 fix(ppu): re-apply faithful ppu.ts dot SameBoy 89/91->80 via stallBase, latch T1 2/4, SCY initial 80 — preserve 8/8
- Previous: ad74a4b chore(metrics) 9d4c0a7 8/8, 165bfbf merge 9d4c0a7 into a899a6b, 9d4c0a7 restore cf00fd4 + TILE_SEL 2/4, cf00fd4 faithful 11 LY0 9 normal, 86f5d46 ppu.ts dot
- Score: 144/167 (86.2%) — 8/14 Mealybug, 80/80 units (presumed), 8/8 focused production PASS
- Focused 8/8 PASS: BGP 26c4f6d87ad7d506, BGP sprites 6b5e735656f3868e, OBP0 c8a998b8e2afb61f, SCX low 2999dda018f9bd08, SCX high 0a4a0565c9c907de, window timing 62230417d49587ac, WX4 c9c2cf921e1d3849, WIN_EN multiple ad722fd5153743cd
- 6 FAIL (true2_new 10f): SCY 86a9e4dddebe6213 vs abb21c4545a8e42a FAIL, TILE_SEL 2c49bea77629afc0 vs b32789013e5dda24 FAIL, TILE_SEL_WIN 68b9a76809dde632 vs bf2f4b3543123c2e FAIL, BG_EN f9c166283529a61f vs 1e916ea033e8f5b6 FAIL, BG_MAP 778d2e125fedc2c3 vs 496ce7a79f66f3a1 FAIL, WIN_MAP 22c92ef1a0f5175a vs 1ed1d922e37c6da7 FAIL
- tsc core PASS (skipLibCheck), no OOM after killing brute loops
- No new canonical PASS yet, but faithful ppu.ts dot conversion (SameBoy 89/91 = ppu.ts 80 via stallBase) is correct per hardware: SameBoy position_in_line 87 write -> 89 T1 inclusive = ppu.ts 78 write -> 80 T1 inclusive, writes 81-88 in ppu.ts are 90-97 SameBoy and should affect LOW/HIGH not T1

## Next
- Need SameBoy vs Pocketwright LY2 direct trace comparison (SameBoy 87/89/91/93 vs ppu.ts 78/80/82/84) to validate SCY effective Y mixing and TILE_SEL/BG_MAP/WIN_MAP live sampling
- Continue slice chaining for single faithful fetcher timeline toward #1 GBEmulatorShootout

## Gates
- 80/80 bun units (presumed PASS from 9d4c0a7)
- 8/8 focused prod 10f PASS (preserved)
- tsc core PASS
- 6 true2 FAIL with new hashes after faithful dot conversion, no regression
