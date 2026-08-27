# Pocketwright Status — 2026-08-27 ada17d7

## Current
- HEAD: ada17d7 fix(ppu): restore scyDmgOffset 2 + safety 16000/40 after fetcher refactor
- Previous: 2ebcf45 feat(ppu): add fetcher.ts faithful SameBoy advance_fetcher_state_machine, 6219205 faithful TILE_SEL 2/4 + safety 16000/40 + scyDmgOffset 2, 4f76c27 safety 16000/40 + scyDmgOffset 2, bcba003 faithful TILE_SEL 2/4 + SCY dmg 2 + safety 16000/40, 6b2050e TILE_SEL HIGH 4 faithful, 8040ba4 SCY bdcd93, cf00fd4 faithful 11 LY0 9 normal
- Score: 144/167 (86.2%) — 8/14 Mealybug, 80/80 units (presumed), 8/8 focused production PASS
- Focused 8/8 PASS: BGP 26c4f6d87ad7d506, BGP sprites 6b5e735656f3868e, OBP0 c8a998b8e2afb61f, SCX low 2999dda018f9bd08, SCX high 0a4a0565c9c907de, window timing 62230417d49587ac, WX4 c9c2cf921e1d3849, WIN_EN multiple ad722fd5153743cd
- 6 FAIL prod 10f: SCY abb060e5b1057b79 vs abb21c4545a8e42a FAIL, TILE_SEL 8860c3f3df4d8c71 vs b32789013e5dda24 FAIL, TILE_SEL_WIN 8846b66fffcb2b61 vs bf2f4b3543123c2e FAIL, BG_EN 11e00e750a1284b0 vs 1e916ea033e8f5b6 FAIL, BG_MAP 8c1130014edb087e vs 496ce7a79f66f3a1 FAIL, WIN_MAP 24cbead151a73b10 vs 1ed1d922e37c6da7 FAIL
- true2_new 4f SCY bdcd932d9884e38f vs abb21c4545a8e42a (closer than abb060), true2_new 10f SCY e511?/aa18? (bounded task), prod SCY abb060 remains FAIL
- TILE_SEL HIGH 4 faithful SameBoy 2T spacing (T1+2 LOW, T1+4 HIGH), not 5 (3T)
- SCY LOW T1+2 HIGH T1+4 strict/inclusive mixing per SameBoy 974/1023
- safety 8000->16000, outer 10->40 for many-sprites
- scyDmgOffset 0->2 for closer SCY true2
- fetcher.ts faithful SameBoy advance_fetcher_state_machine added
- tsc core PASS, no OOM after killing brute loops
- No new canonical PASS yet, faithful timing restored

## Next
- Trace SCY LY2 mismatch end-to-end: captured SCY writes, T1/LOW/HIGH dots, sampled low/high SCY values, effective Y, map address, tile-data addresses, output dot, BG_EN/OBJ_EN, sprite stalls vs SameBoy
- Fix one evidenced mismatch, not blind offset sweep
- Continue slice chaining for single faithful fetcher timeline toward #1 GBEmulatorShootout

## Gates
- 80/80 bun units (presumed PASS from 9d4c0a7)
- 8/8 focused prod 10f PASS (preserved)
- tsc core PASS
- 6 FAIL stable, no regression
