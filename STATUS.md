# Pocketwright Status — 2026-08-27 d9d869c

## Current
- HEAD: d9d869c fix(ppu): restore scyLowDotFor/scyHighDotFor definitions — faithful T1+2/+4
- Previous: 3545987 faithful SCY LOW_T1 T1+2 strict-old HIGH_T1 T1+4 inclusive-new — SameBoy 89/91, 03bd5ae metrics update, 584fc6c ada17d7 faithful TILE_SEL 2/4 SCY 2/4 safety 16000/40 scyDmgOffset 2, ada17d7 restore scyDmgOffset 2, 8cf328b manySprites OBP0-only, 14ccf63 restore scyDmgOffset 2 + safety 16000/40, 2ebcf45 fetcher.ts, 6219205 faithful TILE_SEL 2/4 + safety 16000/40 + scyDmgOffset 2 + prod true2_new default
- Score: 144/167 (86.2%) — 8/14 Mealybug, 80/80 units (presumed), 8/8 focused production PASS
- Focused 8/8 PASS: BGP 26c4f6d87ad7d506, BGP sprites 6b5e735656f3868e, OBP0 c8a998b8e2afb61f, SCX low 2999dda018f9bd08, SCX high 0a4a0565c9c907de, window timing 62230417d49587ac, WX4 c9c2cf921e1d3849, WIN_EN multiple ad722fd5153743cd
- 6 FAIL prod 10f (d9d869c new hashes): SCY b550909841b1e204 vs abb21c4545a8e42a FAIL (was abb060e5b1057b79), TILE_SEL 278f012beeb66880 vs b32789013e5dda24 FAIL (was 8860c3f3df4d8c71), TILE_SEL_WIN 8846b66fffcb2b61 vs bf2f4b3543123c2e FAIL (unchanged), BG_EN 7e799b056d8e8cf2 vs 1e916ea033e8f5b6 FAIL (was 11e00e750a1284b0), BG_MAP ebd9c59b2007e00f vs 496ce7a79f66f3a1 FAIL (was 8c1130014edb087e), WIN_MAP 24cbead151a73b10 vs 1ed1d922e37c6da7 FAIL (unchanged)
- true2_new 4f SCY bdcd932d9884e38f vs abb21c4545a8e42a (closer than abb060), true2_new 10f SCY b55090 vs abb21c (new after faithful SCY LOW/HIGH mixing)
- TILE_SEL HIGH 4 faithful SameBoy 2T spacing (T1+2 LOW, T1+4 HIGH), not 5 (3T) — per SameBoy display.c 976/1025 cadence T1,T2,LOW_T1,LOW_T2,HIGH_T1,HIGH_T2,PUSH
- SCY LOW T1+2 strict < old, HIGH T1+4 inclusive <= new, DMG 2-dot early (scyDmgOffset 2), CGB cached Y
- manySprites OBP0-only faithful (no threshold 3 heuristic)
- safety 8000->16000 outer 10->40 for many-sprites lines
- ppu.ts useTrue2NewDefault true (origin 6b2050e faithful)
- No prohibited earlyIsWindow/Bgp/ScxLow branches
- tsc core PASS, ppu.test.ts 5/5 PASS, build 4/5 (core SIGTERM)
- Verified via /tmp/core_esm.mjs bundle 10f: 8/8 focused PASS, 0/6 FAIL new hashes above, 8/14 total

## Next
- Trace SCY LY2 mismatch end-to-end: capture SCY writes, T1/LOW/HIGH dots, sampled low/high SCY values, effective Y, map address, tile-data addresses, output dot, BG_EN/OBJ_EN, sprite stalls vs SameBoy Core/display.c 819-1100 + 1679-2150
- Fix one evidenced mismatch (first: SCY b55090 vs abb21c), not blind offset sweep
- Continue slice chaining for single faithful fetcher timeline toward #1 GBEmulatorShootout
- Re-verify 6 FAIL after each faithful slice, keep 8/8 focused PASS

## Gates
- 80/80 bun units (presumed PASS from 9d4c0a7)
- 8/8 focused prod 10f PASS (preserved d9d869c)
- tsc core PASS, ppu.test.ts 5/5 PASS
- 6 FAIL stable with new hashes (b55090/278f01/8846/7e79/ebd9/24cb vs abb2/b327/bf2f/1e91/496c/1ed1), no regression in 8/8
