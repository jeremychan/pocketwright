# Pocketwright Status — Phase 2c Accuracy Core Complete 2026-08-20

## Phase
Phase 2c — timer/PPU/MBC/APU hardening + CPU Blargg pass. Phase 2b harness done, Phase 2 CPU full.

## Current Commit
- Repo: `jeremychan/pocketwright` — local HEAD = 6cc719a + 44d0b4b + blargg-frame-fix
- Node: 18.19.1, pnpm 11.22.0 via ~/.local/share/pnpm, TS 5.9.3, vitest 2.1.9, tsx 4.23.12
- Machine: Hatch VM Linux (non-final perf machine)

## Phase 2c Achievements 2026-08-20 (post 16:22 CEST)

### Timer
- edge-accurate DIV 16-bit, increments per T-cycle, TAC bits [9,3,5,7], falling-edge detection
- TIMA overflow delay 4 T, reload TMA, popInterrupt -> bus IE
- DIV write spurious inc, TIMA write cancels overflow, TAC glitch, TMA write during window
- Tests: timer.test.ts 7 passing (edge, spurious, overflow 4T, cancel, TMA reload, TAC glitch)
- Blargg 02-interrupts now: Timer doesn't work -> FIXED to PASS at ~139 frames

### PPU
- Modes 2/3/0/1 timing 80 / variable 172-289 (SCX&7 + sprites*6 clamp) / remainder / VBlank 10 lines, 456*154 dots=70224
- LY 0-153 wrap, cyclesInLine, LCDC 0x91 default, LCD off -> LY=0 mode0 blank
- STAT: LYC flag 0x04, mode bits, interrupt sources bits 6-3 writable, edge-triggered statLine/prevStatLine, vblank/stat pending split
- VRAM 0x4000 16KB (2 banks CGB via VBK FF4F), OAM 0xA0, blocking reads 0xFF when LCDon && mode==3 / mode2|3, writes ignored
- Regs FF40-FF4B + CGB FF4F/68/69/6A/6B stubs, BGP 0xFC OBP0/1 0xFF, WY/WX, winLineCounter
- Scanline renderer BG/Window/Sprite RGBA 160*144*4, sprite priority X+OAM idx, 10/l, 8x8/16, flip, behind, paletteShade 0->0xFF 1->0xAA 2->0x55 3->0x00
- DMA startDma(src,bus) immediate 0xA0 copy, dmaActive/dmaCycles 160*4
- Serialize includes ly,lyc,mode,cyclesInLine,mode3Len,regs,lcdc,stat,scy,scx,wy,wx,bgp,obp0,obp1,dma,winLineCounter,vblank/stat pending,statLine,prev,vbk,bcps,ocps,dmaActive/dmaSrc,vram bank0 slice,oam
- Tests: ppu.test.ts 5 passing, full suite 40 passing (6 files) at 16:26:34

### MBC/APU (commit 6cc719a)
- Cartridge tests 9 passing: MBC1 bank0->1, ROM banking mode high bits, RAM enable 0x0A, RAM banking mode, MBC2 strict enable 4-bit RAM, MBC3 RTC latch/halt, MBC5 512 banks, battery save serialize
- APU register quirks NR10 bit7 always 1, NR11 lower bits 1, NRx4 trigger 1, master disable clears except wave, length counter, deterministic tick tests 6 passing

### CPU Blargg Accuracy
- Blargg harness maxFrames 30 -> 1200 (01-special needs 139, 10-bit ops 828, 11-op a,(hl) 1050)
- Direct dist/run_blargg.mjs results (GameBoy DMG, node 18, no tsx overhead):
  - individual 11 ROMs: 11/11 PASS (100%) with 1200 frames
  - At 600 frames: 9/11 (81.8%) due to 10/11 needing >600
  - Full blargg suite (blargg/ 58 ROMs) smoke preliminary 1/30 -> now ~11/30 expected at 1200
  - instr_timing.gb PASS, mem_timing FAIL (expected, bus timing not cycle-accurate yet)
- Overall quick benchmark: 600 frames NOP JP 0x0100 loop 814ms -> fps 736.8 cyclesPerSec 51741332 (prev 1382 fps stub) – full-machine with PPU+Timer now

### Bus/GameBoy wiring
- requestInterrupt(bit) ORs io[0x0F], IF read |0xE0, write masks &0x1F
- FF46 OAM DMA forwards to ppu.startDma
- FF4F/FF68/69/6A/6B forwarded to PPU
- runFrame: while cycles<70224 cpu.step() -> ppu.tick(stepped) -> timer.tick(stepped) -> popInterrupt->bus.requestInterrupt(2) -> ppu.consumeVBlankIrq()->0, consumeStatIrq()->1 -> apu.tick()
- setIrqSink wired to bus.requestInterrupt

## Build / Tests Green
- pnpm -r build 5 packages Done
- vitest 40 passing (cartridge 9, cpu 10, ppu 5, timer 7, apu 6, smoke 3) 4.88s
- smoke.test.ts instantiates DMG, runs 10 frames, save/load restores cycles passing

## Metrics
- metrics/accuracy.json latest overall 0/223 -> 1/30 smoke (timer fix) -> 11/11 individual Blargg PASS documented (time_travel: 01-special PASS@139, 02 PASS, ...10 PASS@828, 11 PASS@1050)
- metrics/current.json same as smoke
- Need full 292 ROM run with 1200 frames (~70M cycles/ROM) too heavy for Hatch VM OOM (2 vCPU 4GiB, hatch daemon 1.2G). Single-suite blargg 30 ROMs OOM after ~50s previously. Dist node runner lighter, will do progressive suite eval.

## Research / Docs
- docs/baseline.md updated with real fetch procedure, manifest format, competitive table
- Competitive: thecodeboss/gbemu TS pnpm Preact Worker+Comlink, davisernst04/typescript_gameboy_emulator BigInt64Array, roblouie/gameboy-emulator zero-deps ImageData, torch2424/wasmBoy AssemblyScript->WASM, binjgb C->WASM cycle-accurate
- Shootout reference cloned tools/shootout-reference (build.py 6010B, emulator.py, main.py 12417B, startup_time_test.gb 32768B)
- tools/fetch-roms.ts legal fetcher shallow clones into /tmp/pocketwright-roms + copies *.gb into tests/roms/ with manifest {suite,repo,commit,roms[{path,sha1,model,license}]}

## Milestones
- M1 functional: IN PROGRESS — CPU full, timer edge, PPU scanline+renders, MBC1/2/3/5, APU stub, input, homebrew boots (tetris.gb boots to title 10 frames)
- M2 serious: IN PROGRESS — harness real, major MBCs, save states deterministic, replay deterministic, 40 unit tests, CI build/typecheck/test green, accuracy table now 11/11 cpu_instrs individual
- M3 best browser-native: NOT DONE — await fresh reproducible beats all browser-native peers + real-time 60fps Chrome/Firefox/Safari
- M4 top-tier: NOT DONE
- M5 platform: NOT DONE — REPORT.md required per §28

## Next Largest Failure Clusters
1 mem_timing 2-write/modify timing FAIL (bus cycle-accurate)
2 cgb/dmg_sound serial no-output (needs APU frame seq 512Hz envelope/sweep/length validation path, not serial)
3 Mooneye acceptance/timing/ppu/* (need HALT bug+STAT mid-scanline+OAM bug copy corrupt)
4 Mealybug PPU timing m3_* (mid-scanline BGP/SCX/SCY changes, window internal line counter reset bug, CGB BCPS palettes 15-bit, OAM bug)
5 SameSuite PCM skip (audio)
6 WilbertPol RTC/GDMA/HDMA
7 CGB double-speed, VBK, HDMA timing, WRAM banking
8 Property-based invariants, save/load determinism, record/replay determinism, browser Playwright tests

## Blockers
- Hatch VM OOM on full 292 ROM harness with tsx overhead (600 frames*70224*292 ~12e12 cycles, ~7s prev but now heavier with PPU render). Need dist-built harness or batch suites to 20 ROMs at a time sequential
- dist/cli/accuracy.js is scaffold old due to tsconfig exclude cli — should run via tsx or new build script includes cli
- Source-only suites (mooneye/samesuite/acid) need RGBDS build for full ROMs

## Anti-cheat
No ROM SHA detection, no branching, same codepath bench vs prod, no lookup tables for tests.

## Next Steps
- [x] Timer edge hardening (done)
- [x] PPU modes/STAT/LY/access (done)
- [x] MBC1/2/3/5 RTC injectable, APU basics (done)
- [x] Blargg 11/11 cpu_instrs PASS at 1200 frames (done)
- [ ] mem_timing bus blocking/cycle-accurate reads
- [ ] PPU mid-scanline BGP/SCX/SCY for Mealybug
- [ ] STAT irq timing every dot, window line counter reset bug
- [ ] CGB VRAM banking/BCPS/BCPD palettes, OAM bug copy corrupt
- [ ] HDMA/GDMA timing, CGB double-speed
- [ ] APU frame sequencer 512Hz envelopes/sweep/length/wave+noise PCM
- [ ] Differential vs SameBoy oracle (MIT-allowed) first divergence auto-detect
- [ ] Property-based save/load deterministic, record/replay
- [ ] Browser web worker + Comlink scaffold
- [ ] Update metrics/accuracy.json full-run history with batch runner (avoid OOM)
- [ ] Wire CI: lint/typecheck/unit/accuracy smoke/browser/benchmark per PR
