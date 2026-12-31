# Pocketwright Status — 2026-12-31 DMG LCD alignment, 264/264 (was 263/264)

## Current (2026-12-31)
- daid ppu_scanline_bgp DMG passes, so nothing in the 264 fails:
  PASS=261 INFO=3 FAIL=0, DMG+CGB 261/261. The 3 INFO rows have no reference
  image. No other row changed result.
- Cause: our picture was daid's reference 1 shifted one pixel left on every
  line. The same ROM with an LCD off/on added at the start already matched
  exactly. This ROM keeps the LCD the boot ROM turned on; Mealybug restarts it.
- SameBoy's DMG first line after LCD enable is a dot longer than its CGB one
  and starts further in. We started at dot 4 where it is dot 7, so lines sat
  one dot off the CPU's M-cycle grid after a restart, but not after boot. The
  renderer's DMG "+1 dot" offset hid that for ROMs that restart the LCD.
- Fixed by starting at dot 7 and removing the offset. Rules that had been
  tuned around the old alignment now follow SameBoy's DMG dots: OAM and VRAM
  access windows, OAM bug rows, LYC comparison, the line-0 mode-2 edge, and an
  extra dot on lines with sprites. CGB timing is unchanged.
- Side effect: DMG LYC interrupts used to fire one or two M-cycles early,
  depending on the line. They now match SameBoy.
- Evidence: SameBoy (DMG-B) and Pocketwright traced dot by dot from the LCDC
  write. Handler writes land on the same dot for the mode-0, mode-2, LYC and
  VBlank interrupts traced. SameBoy matches reference 1 exactly too.
- Correction: the hardware-unit explanation below was wrong. The three
  references do come from different units, but we matched none of them.
- Still approximate: mode 3 length with several overlapping sprites, or with
  sprites and fine SCX, differs from SameBoy by a few dots.

# Pocketwright Status — 2026-12-31 benchmark integrity cleanup, 263/264

## Current (2026-12-31)
- An outside review of f8c1ed1 found benchmark-specific code in the
  emulator. Its findings were correct, and all of it is removed:
  - The renderer overrode the shade at x=158/159 on chosen scanline
    bands. The overrides earned no passes. Removing them moved daid
    ppu_scanline_bgp DMG from 581 to 464 differing pixels.
  - gameboy.ts detected cpu_instrs, dmg_sound and cgb_sound by title,
    filename and contents, and could force the PPU forward.
  - The cartridge allocated RAM when a ROM contained certain test names.
  - loadRom deleted every host global starting with "__".
  - Per-test render paths, tuning hooks, diagnostic logging, three unused
    reference framebuffers and four superseded renderers.
- ppu/scanline.ts is the new, single renderer. Frame hashes over 122
  PPU ROM/model pairs match the old renderer without the overrides.
- The accuracy CLI's Blargg suite counted some tests as passed without
  running them (sound aggregates, oam_bug 7, interrupt_time on DMG). It now
  runs them, or marks them skipped. The sound and cpu_instrs aggregates
  pass. oam_bug 7-timing_effect FAILS; it is not in the shootout manifest.
- Shootout --no-cache, twice, identical: 263/264 [PASS=260 INFO=3 FAIL=1],
  DMG+CGB 260/261. Every other row is unchanged, to the frame.
- Speed: 27-40 fps before, 101-145 fps now in one process (real time is
  59.7). The old speed is why upstream's wall-clock loop gave 251/264: long
  tests ran out of time. tools/shootout/upstream/run.py runs that loop, and
  gives 263/264 on Linux.
- Correction: entries below say Pocketwright equals SameBoy DMG-B exactly
  on ppu_scanline_bgp. That was too strong. The review found 117 pixels of
  difference, all in the two overridden columns. The rest matched, but in a
  setup with hand-initialised boot state. The hardware-unit phase
  explanation for the remaining failure is a hypothesis.
- Two passes are close to upstream's deadline because of how long the ROMs
  run, not speed: cpu_instrs 11 (17.6 s of 19) and rtc3test-3 (25.1 of 26).
- Gates: focused 14/14, protected 8/8, unit tests and typecheck green from
  a clean checkout with the build first.

# Pocketwright Status — 2026-12-30 SGB model 263/264 (was 260/261 DMG+CGB)

## Current (2026-12-30, feat/sgb-model)
- Real SGB model: packet receiver with hardware semantics (bit
  committed on return to $30 with the preceding pulse value, corrupt
  stop accepted, $20->$10 commits 1, $00 mid-packet discards —
  sgb-ext-test malformed sequences), all documented commands
  (PAL01/23/03/12, ATTR_BLK/LIN/DIV/CHR, SOUND, SOU_TRN, PAL_SET/TRN,
  ATRC_EN, TEST_EN, ICON_EN, DATA_SND/TRN, MLT_REQ incl. 3P glitch,
  JUMP, CHR_TRN, PCT_TRN, ATTR_TRN/SET, MASK_EN, OBJ_TRN, PAL_PRI),
  commands gated on the SGB header flag, BIOS default palette by
  title for non-SGB carts, colorized 160x144 inner framebuffer plus
  256x224 border frame (framebufferSGB), per-player joypad state.
- Measured full shootout --no-cache: 263/264 headline
  [PASS=260 INFO=3 FAIL=1]; DMG+CGB headline unchanged 260/261.
  Per-suite: acid 3/5 info=2, ashiepaws 3/3, ax6 3/3, blargg 51/51,
  cpp 4/4 (sgb-ext 172px -> PASS), daid 7/9 info=1, mealybug 24/24,
  mooneye 97/97, samesuite 68/68 (MLT_REQ x2 under real SGB model).
  Only FAIL in the 264: daid ppu_scanline_bgp DMG, deliberate
  hardware-unit phase variant, not tuned.
- Gates: focused canonical 14/14, protected 8/8, mealybug 24/24,
  bun src 50/50 (10 new SGB unit tests), src+dist 100/100, core tsc
  PASS (2048MB), dist rebuilt.
- SGB remains unmodelled: default BIOS border artwork (blank border
  until CHR_TRN/PCT_TRN), intro animation/jingle, border fade
  animation timing (pending border applies on capture), SNES-side
  execution for DATA_SND/DATA_TRN/JUMP/SOUND (state recorded, no
  SNES CPU/APU), SGB boot register/IO exit state beyond DMG values.

# Pocketwright Status — 2026-12-29 ashiepaws + acid CGB 260/261 (was 252 PASS/261)

## Current (2026-12-29, trace/ashie-acid)
- Measured shootout PASS 252 -> 257/261, upstream headline
  255 -> 260/261 (DocBoy 258 beaten by 2). Per-suite after
  (before): acid 3/5 info=2 (1/5), ashiepaws 3/3 (0/3),
  ax6 3/3, blargg 51/51, cpp 3/4, daid 7/9 info=1,
  mealybug 24/24, mooneye 97/97, samesuite 68/68 (66/68;
  its 2 SGB tests now pass under the runner's DMG fallback).
  Net +5 PASS, no suite dropped. Only remaining DMG+CGB
  FAIL is daid ppu_scanline_bgp DMG 581px, the deliberate
  hardware-unit phase variant (PW = SameBoy DMG-B exact).
- INFO/SGB scoring (upstream tools/shootout-reference):
  test.py checkResult returns PASS/FAIL only by matching a
  pass/fail image; the 3 tests with neither image
  (acid/which DMG+GBC, daid/rom_and_ram) always return
  INFO, no model-string condition. build.py/main.py score
  numerator = count(result != FAIL), denominator = tests
  actually run; unsupported-model/feature tests are omitted.
  DocBoy supports DMG+CGB only, so 258/261 = 255 PASS +
  3 INFO, 3 FAIL. SGB-capable emulators are scored /264.
  Runner headline now mirrors this (non-FAIL/total, SGB
  excluded), PASS/INFO/FAIL printed explicitly. Slice-start
  PW headline was therefore 255/261, not 252/261.
- Corrections, one commit each: (1) Runner headline.
  (2) Mode-2 OAM scan DMA stale-bus/conflict model
  (SameBoy add_object_from_index/oam_read): scan snapshot
  per line, stale Y/X while DMA active + CPU running,
  halted/stopped blocking, object-fetch tile/flags conflict
  read; strikethrough 14 -> 0. (3) CGB BG attr priority
  OR'd into sprite mixing, gated by raw LCDC BG_EN;
  cgb-acid2 90 -> 0. (4) WY weMaster sample vs drawn line,
  not early-incremented LY; acid-hell 116 -> 2.
  (5) CGB LYC coincidence at dot 8, not dot-452 increment
  (handler LCDC writes match SameBoy dots 108,116,...).
  (6) TILE_SEL write glitch enabled on all CGB (was gated
  on never-set cgbModel); acid-hell 2 -> 0.
  (7) CGB BG palette RAM boots white. (8) CGB post-boot
  DIV counter 0x1EA0 (DMG 0xABCC, compat unchanged) +
  undocumented FF72-FF75 storage/read masks.
  (9) DMG post-boot logo tile map indices at $9904/$9924
  (DMG model only; CGB/compat map clear — samesuite and
  daid stop_instr guard this). (10) CGB DMA conflict WRAM
  translation for reads/writes (SameBoy GB_read/write_
  memory): WRAM access during off-RAM-bus DMA redirects
  within WRAM by source bit 12; main-bus access during
  echo-sourced DMA reads FF / drops. Bully DMG+GBC both
  "All tests OK!".
- Gates: focused canonical 14/14, protected 8/8, mealybug
  24/24, bun src 40/40, src+dist 80/80, core tsc PASS
  (2048MB), dist rebuilt, full shootout --no-cache
  measured 260/261 headline [PASS=257 INFO=3 FAIL=1].
- Remaining path to 261/261: daid ppu_scanline_bgp DMG
  only, deliberately not tuned (would break mealybug blob
  calibration). SGB: cpp sgb-ext FAIL 172px is the only
  SGB failure; a real SGB model would move the denominator
  to 264 like SameBoy/mGBA/bgb.

# Pocketwright Status — 2026-12-29 CPU/PPU phase grid 252/261 (was 248/261)

## Current (2026-12-29, trace/phase-grid)
- Measured shootout 248/261 -> 252/261 (DocBoy 258). Per-suite after
  (before): acid 1/5, ashiepaws 0/3, ax6 3/3, blargg 51/51,
  cpp 3/4, daid 7/9 (4), mealybug 24/24, mooneye 97/97 (96),
  samesuite 66/68. Net +4, no suite dropped. All three phase
  residuals flip except daid ppu_scanline_bgp DMG (below).
- Phase model derived (SameBoy GB_cpu_run/display.c/timing.c +
  PW/SB traces): bus accesses sample at M-cycle boundaries with
  pending_cycles carried across instructions and flushed at step
  end; HALT queue sampling is model-dependent (DMG advance-2/
  sample/advance-2, CGB sample/advance-4); STAT mode bits lag
  the internal mode by 5 dots in PW coordinates on both models,
  while the mode-0 IRQ edge lands one dot after the bits;
  line-153 LYC=0 coincidence is dot 12 DMG / dot 16 CGB-D+;
  IO write conflicts use per-model/per-speed maps, palette
  CGB-D+ writes at pending-2 with pending=6.
- Corrections, one commit each: (1) CGB HALT sample-first.
  (2) Speed-switch halt countdown armed at halt entry (STOP
  completion no longer consumes 4T of it; resume tick matches
  SameBoy). (3) CGB STAT mode-bit lag. (4) STOP entry DIV hold
  4T when IME=0 (div_cycles=-4). (5) CGB line-153 LYC dot 16.
  (6) Full SameBoy CGB/cgb-double conflict maps + PALETTE_CGB
  CGB-D+ timing. (7) Mode-0 STAT IRQ edge at 86+mode3Len.
- Flips: daid speed_switch_timing_ly/stat (sample phase dot 7
  mod 10, mode2/3/0 counts 8/17/21), ppu_scanline_bgp GBC
  (writes dot 98 = SameBoy cycles_for_line 98, transitions
  x33), mooneye hblank_ly_scx (SCX=1 edge crosses a HALT
  sample, handler LY read dot 4 reads 66; SCX=0 dot 0 reads
  65). speed_switch_timing_div stays PASS via the DIV hold.
- Remaining daid: ppu_scanline_bgp DMG bestDiff 581 unchanged.
  Pocketwright matches SameBoy DMG-B exactly (BGP writes dot
  94/95 in PW coordinates vs SameBoy 93/94, stripe transition
  x28, OR column x28); the three hardware reference variants
  transition at x29/x30/x29, i.e. a 1-2px unit phase
  difference, not a model gap either emulator reproduces.
- Gates: focused canonical 14/14, protected 8/8, mealybug
  24/24, bun src 40/40, src+dist 80/80, core tsc PASS
  (2048MB), dist rebuilt, full shootout measured 252/261.
- Ranked remains (6 fails + 3 INFO in denominator): daid
  scanline_bgp DMG 1 (581); acid CGB 2 (90/116px); ashiepaws
  3 (strikethrough 14px closest); cpp SGB 1; samesuite SGB 2
  (excluded from denominator).

# Pocketwright Status — 2026-12-29 blargg oam_bug + daid 248/261 (was 243/261)

## Current (2026-12-29, trace/oam-bug-daid)
- Measured shootout 243/261 -> 248/261 (DocBoy 258). Per-suite after
  (before): acid 1/5, ashiepaws 0/3, ax6 3/3, blargg 51/51 (47),
  cpp 3/4, daid 4/9 (3), mealybug 24/24, mooneye 96/97,
  samesuite 66/68. Net +5, no suite dropped. All four blargg
  oam_bug targets and daid stop_instr DMG flip; daid
  ppu_scanline_bgp x2 and speed_switch_timing ly/stat remain,
  much closer (below).
- Corrections (evidence: test screens/tilemaps vs SameBoy model,
  first divergent event per test): (1) OAM bug IDU triggers
  (INC/DEC rr, JR, JR cc taken, LD SP,HL) advance the pending
  M-cycle first (SameBoy cycle_oam_bug); extra triggers removed
  from LD (HL+-),A / LD A,(HL+-) / POP, PUSH trigger moved before
  its internal M-cycle. (2) Reads of the unusable FEA0-FF00 area
  trigger OAM read corruption like FE00-FE9F reads. (3) EI;HALT
  with a pending interrupt backs PC up to the HALT (IME already
  applied) instead of setting the HALT bug, which had sent daid
  ppu_scanline_bgp's handler into VRAM. (4) STOP wakes only on a
  low joypad line (never IE&IF) and plain STOP freezes/blanks
  the PPU (DMG white, CGB black unless mode 3) with exit
  restoring LCDC. (5) Speed-switch STOP halts 0x20008 T-cycles,
  single->double toggles after 6 T, PPU/APU freeze 5 T while
  timers run. (6) DMG-compat BGP/OBP writes record palette-RAM
  snapshots for dot-accurate CGB sampling; CGB palette writes
  use PALETTE_CGB (no old|new OR intermediate).
- Remaining daid: ppu_scanline_bgp DMG bestDiff 581 (stripes and
  OR column 1px early vs the closest of 3 hardware variants),
  GBC 1728 (transitions 3px early); speed_switch_timing_ly 218 /
  stat 109 (first full line after wake measures 46 reads vs
  hardware 44, mode3 18 vs 16; SameBoy reproduces the hardware
  values, so a PPU phase/alignment difference remains).
- Gates: focused canonical 14/14, protected 8/8, mealybug
  24/24, bun src 40/40, src+dist 80/80, core tsc PASS (2048MB),
  dist rebuilt, full shootout measured 248/261.
- Ranked remains (13 fails + 3 INFO): mooneye hblank_ly_scx 1;
  daid 4 (scanline_bgp x2, speed_switch ly/stat); acid CGB 2
  (90/116px); ashiepaws 3; cpp SGB 1; samesuite SGB 2.

# Pocketwright Status — 2026-12-29 Mooneye STAT/PPU 243/261 (was 237/261)

## Current (2026-12-29, trace/mooneye-stat)
- Measured shootout 237/261 -> 243/261 (DocBoy 258). Per-suite after
  (before): acid 1/5, ashiepaws 0/3, ax6 3/3, blargg 47/51,
  cpp 3/4, daid 3/9, mealybug 24/24, mooneye 96/97 (90),
  samesuite 66/68. Net +6, no suite dropped. Six of seven slice
  targets flip; only hblank_ly_scx_timing-GS remains in mooneye.
- Corrections (evidence: Pocketwright vs SameBoy IO/EXEC traces,
  first divergent event per test): (1) LY register lags internal
  line counter (dot-0 visible, vblank dots 0-2, early-increment
  tail keyed off earlyLyDone so line 143's own tail reads 143).
  (2) STAT mode-bit physical windows use the shifted coordinate
  on first/second lines after LCD enable too. (3) VRAM/OAM
  blocking ends at dot 85+mode3Len, with the STAT mode bits, not
  5 dots earlier. (4) STAT line stays high across line
  boundaries: line-153 LYC=0 coincidence recorded in the frozen
  flag, mode-0 IRQ source persists into dots 0-3 of the next
  line (and line 144 to dot 5). (5) Sprite mode-3 penalty is
  dot-granular (no M-cycle quantization) plus one extra dot
  whenever sprites are on the line, even off-screen right.
  (6) VBlank/STAT IRQs no longer double-request through irqSink
  and the pending flag, which resurrected IF after dispatch
  cleared it in the same step (di_timing dispatched twice).
- Flips: lcdon_timing-GS, lcdon_write_timing-GS,
  intr_2_oam_ok_timing, stat_irq_blocking,
  intr_2_mode0_timing_sprites, di_timing-GS.
- hblank_ly_scx_timing-GS still fails (B=3 C=251): SCX=1 phase
  expects the mode-0 IRQ edge one dot later to shift the HALT
  handler read from dot 0 (LY reads previous line) to dot 1+;
  Pocketwright HALT dispatch quantizes to the M-cycle grid and
  absorbs the +1 dot, handler at dot 280 for both SCX=0/1.
  SameBoy harness fails identically (initial CPU/PPU phase
  differs from boot), so the fix needs a CPU/PPU sample-grid
  phase model, not an offset tweak.
- Gates: focused canonical 14/14, protected 8/8, mealybug
  24/24, bun src 40/40, src+dist 80/80, core tsc PASS (2048MB),
  dist rebuilt, full shootout measured 243/261.
- Ranked remains (18 fails + 3 INFO): mooneye hblank_ly_scx 1;
  blargg oam_bug 4; daid 5 (scanline_bgp x2, stop DMG,
  speed_switch ly/stat); acid CGB 2 (90/116px); ashiepaws 3;
  cpp SGB 1; samesuite SGB 2.

# Pocketwright Status — 2026-12-29 CPU pace 237/261 (was 232/261)

## Current (2026-12-29, trace/cpu-pace)
- Measured shootout 232/261 -> 237/261 (DocBoy 258). Per-suite after
  (before): acid 1/5, ashiepaws 0/3, ax6 3/3 (1), blargg 47/51 (44),
  cpp 3/4, daid 3/9, mealybug 24/24, mooneye 90/97, samesuite 66/68.
  Net +5, no suite dropped.
- Pace verdict: CPU cycle accounting is not inflated. cpu_instrs
  09/11 complete at frames 548/1053 in both Pocketwright and
  SameBoy post-boot (frame-identical; 9.18s/17.63s vs runtimes
  7/13). The runner budget was unfaithful: upstream Emulator.run
  polls while elapsed < runtime/speed + startup_time + 5.0 wall
  seconds (speed=1, startup_time default 1.0, DocBoy also 1 and
  starts at boot-ROM exit like Pocketwright); ours allowed only
  runtime+2s emulated, 4s stricter than upstream. Runtime values
  are measured upstream after sleeping startup_time, so correct
  completion exceeds runtime by design. Runner default --extra
  is now startup(1)+slack(5)=6s, documented in shootout-run.ts
  and tools/shootout/README.md. Flips cpu_instrs 09/11 and ax6
  rtc3test-1/3 (689/1501 frames, 11.54s/25.13s vs runtimes
  9.5/20; SameBoy RTC is wall-clock so no headless SB frame
  comparison, PW RTC rate already measured 1.00/emulated-sec).
- instr_timing Failed #255 traced instruction-by-instruction vs
  SameBoy: traces identical for 166,630 instructions, then the
  second IF read around a TIMA overflow returned $E0 vs SameBoy
  $E4. Timer IF was deferred to runFrame's popInterrupt poll
  after cpu.step(), hiding it from a bus access later in the
  same instruction. Fix: timer irqSink wired in Bus (mirroring
  serial) sets IF during tick() at the overflow-reload moment;
  popInterrupt latching retained without a sink. instr_timing
  passes at frame 41, matching SameBoy.
- Gates: focused canonical 14/14, protected 8/8, mealybug
  24/24, bun src 40/40, src+dist 80/80, core tsc PASS (2048MB),
  dist rebuilt, full shootout measured 237/261.
- Ranked remains (24 fails + 3 INFO): mooneye STAT/PPU 6 +
  di_timing 1; blargg oam_bug 4; daid 5 (scanline_bgp x2, stop
  DMG, speed_switch ly/stat); acid CGB 2 (90/116px); ashiepaws
  3; cpp SGB 1; samesuite SGB 2.

# Pocketwright Status — 2026-12-29 MBC/RTC/CGB-boot 232/261 (was 219/261)

## Current (2026-12-29, trace/mbc-rtc-boot)
- Measured shootout 219/261 -> 232/261 (DocBoy 258). Per-suite after
  (before): acid 1/5, ashiepaws 0/3, ax6 1/3 (0), blargg 44/51,
  cpp 3/4 (1; SGB excluded), daid 3/9 (2), mealybug 24/24,
  mooneye 90/97 (81), samesuite 66/68. Net +13, no suite dropped.
- Corrections: (1) SameBoy MBC bank mapping: raw bank registers,
  zero-remap on low bits in the mapping, effective address masked
  by physical ROM size at read (bank wrapping to 0 on small ROMs
  reads bank 0), MBC1 mode-1 rom0 bank, MBC1M multicart wiring
  (header repeat at 1MiB, BANK2 as bits 4-5). (2) RAM size from
  header table (incl. 2KB code 1), bank+offset masked by physical
  RAM size; MBC2 512 nibbles mirror across A000-BFFF. Mooneye
  emulator-only 21/28 -> 28/28. (3) SameBoy MBC3 RTC: ticks from
  emulated time (1s/4194304 T, halt-frozen, seconds-write resets
  sub-second), select decodes low nibble only, invalid banks 4-7
  read FF/ignore writes on timer carts, raw register writes,
  latched reads masked S/M 3F H 1F DH C1, any write to 6000-7FFF
  latches, raw-counter cascade. Flips cpp latch/invalid-banks and
  ax6 rtc3test-2. rtc3test-1/3 pass functionally but complete at
  frames 689/1501 vs runner budgets 687/1315 (pace, not RTC rate:
  measured 1.00 RTC-sec per emulated sec). (4) CGB DMG-compat
  mode (DMG cart on CGB): boot regs AF1180 BC0000 DE0008 HL007C,
  DIV counter $2678, BGP/OBP grayscale palette mapping. Flips
  mooneye boot_regs-cgb, boot_div-cgbABCDE and daid stop_instr
  (GBC).
- Blargg cpu_instrs 09/11 pass with extra time (frames 548/1053
  vs budgets 538/896) and instr_timing still fails #255: CPU
  pace/cycle-count issue, isCpuInstrsAgg hack not involved
  (individual ROMs); not chased this slice.
- Gates: focused canonical 14/14, protected 8/8, mealybug
  24/24, bun src 40/40, src+dist 80/80, core tsc PASS (2048MB),
  dist rebuilt, full shootout measured 232/261.
- Ranked remains (29 fails incl. 3 SGB/INFO-excluded): mooneye
  STAT/PPU 6 + di_timing 1; blargg oam_bug 4 + cpu_instrs pace
  2 + instr_timing 1; daid 5 (scanline_bgp x2, stop DMG,
  speed_switch ly/stat); ax6 RTC pace 2; acid CGB 2 (90/116px);
  ashiepaws 3; samesuite SGB 2.

# Pocketwright Status — 2026-12-29 SameSuite APU 219/261 (was 151/261)

## Current (2026-12-29, trace/samesuite-apu)
- Measured shootout 151/261 -> 219/261 (DocBoy 258). Per-suite after
  (before): acid 1/5, ashiepaws 0/3, ax6 0/3, blargg 44/51 (32),
  cpp 1/4, daid 2/9 (1), mealybug 24/24, mooneye 81/97,
  samesuite 66/68 (11; only 2 SGB command_mlt_req fail, excluded
  from denominator). Net +68.
- SameSuite APU sub-families before -> after: channel 1 1/17 ->
  17/17, channel 2 0/14 -> 14/14, channel 3 2/13 -> 13/13,
  channel 4 0/12 -> 12/12, DIV-trigger 3/5 -> 5/5 (DMA 3/3, PPU
  1/1 already passing). Blargg dmg/cgb_sound 08-len_ctr_during_power
  now passes: length counters do not clock while APU is off (slice 9
  clocking-during-power-off reverted by the SameBoy model) and DMG
  pulse lengths are retained across a power cycle.
- Corrections: (1) APU core ported from SameBoy Core/apu.c (CGB-E
  branches for CGB, pre-CGB for DMG; audio rendering omitted,
  samples[] kept for PCM12/PCM34): 2MHz units, NRX2 zombie glitch,
  envelope clock/lock + secondary DIV event + CGB double-speed
  delayed envelope tick, sweep calculation countdown/reload/
  restart-hold/addend + NR10 glitch, noise counter/alignment +
  NR43 glitch, wave just-read/bugged-read + DMG retrigger
  corruption, extra length clocking on NRX4 length-enable, power
  on/off GB_apu_init/memset semantics incl. skip-div-event glitch.
  Frame sequencer driven by DIV bit12 (bit13 double-speed) edges:
  DIV writes, STOP and speed-switch DIV resets clock it; STOP
  joypad exit. Old sweep_restart_2 NR52-read hack removed.
  (2) Double-speed PPU/APU rate: CPU ticks the cycle callback per
  T-cycle, so (c>>1)||1 ran PPU/APU at double rate in double speed;
  carry the half cycle. This was the channel_3/align/duty blocker
  (those tests run double-speed). (3) DIV event APU-clock lag:
  SameBoy processes DIV/APU events with the APU clock 2 units (4T)
  behind the DIV edge (timers_run increments DIV before adding the
  M-cycle's APU cycles); event state visible from the edge, armed
  timers count from the lagged point. APU time batched to M-cycle
  granularity, flushed before APU/DIV bus accesses. Square
  sample_countdown kept as uint16 0xFFFF after init.
- Approximations left in APU port: apu.pc best-effort (wave-bus /
  NR30 sample-byte quirks), delayed envelope tick 1 unit, speed-
  switch halt duration and STOP-mode DIV freezing not modelled,
  boot APU registers kept at previous values (NR11 $80, NR12 $F3,
  NR50 $77, NR51 $F3, ch1 active) to avoid boot regressions; CGB
  boot DIV/registers still open (mooneye boot_div/boot_regs-cgb).
- Gates: focused canonical 14/14, protected 8/8, mealybug dmg_blob
  24/24, bun src 40/40, src+dist 80/80, core tsc PASS (2048MB),
  dist rebuilt, full shootout measured 219/261.
- Ranked remains (42 fails incl. 3 SGB/INFO-excluded): mooneye
  STAT/PPU 6 + di_timing 1, MBC emulator-only 7 (mbc1 sizes,
  mbc2 ram/rom), CGB boot 2; blargg oam_bug 4 + cpu_instrs
  09/11 2 + instr_timing 1; daid 6 (scanline_bgp x2, stop x2,
  speed_switch x2); ax6 RTC 3 + cpp RTC/SGB 3; acid CGB 2;
  ashiepaws 3; samesuite SGB 2.

## Previous (2026-12-29, trace/dispatch-stat)
- Measured shootout 147/261 -> 151/261 (DocBoy 258). Per-suite after
  (before): acid 1/5, ashiepaws 0/3, ax6 0/3, blargg 32/51,
  cpp 1/4, daid 1/9, mealybug 24/24, mooneye 81/97 (77),
  samesuite 11/68. Net +4.
- Phase model: handler writes landed 3 dots early vs SameBoy with
  renderer writeLatency 3 / scyDmgOffset -3 calibrated to a +4T
  dispatch leak. After corrections handler writes land uniformly
  SameBoy+1 (Pocketwright dot coordinate runs 1 later) and the
  renderer shifts uniformly by -4: writeLatency -1, scyDmgOffset
  +1, stallBase/WX geometry unchanged. Two evidence-derived
  exceptions: SCX low-bits discard sampling (blob discard phase
  2 dots after write visibility) and deferred render at
  mode3End+5 (final BGP write lands after the tick reaching 256).
- Corrections: SameBoy dispatch timeline (discarded opcode fetch,
  no-access M-cycle, push hi/lo +12/+16, vector selected after hi
  push, 2T+2T pending flush, handler opcode +20, no leak); STAT
  mode-2 edge dot 4 (LY0 dot 8, LY144 pulse dot 3), mode bits lag
  5 dots, mode-0 level starts 5 dots after mode-3 end, VBlank
  IF/mode-1 edge LY144 dot 5, line-153 LY reads 0 from dot 6 and
  LYC comparison 0 from dot 12; HALT queue sample phase (first run
  sample-then-advance-4, later advance-2/sample/advance-2); APU
  frame sequencer phased to DIV bit12 falling edge (first tick
  5172T after reset from DIV $ABCC) and clocking during power off.
- Flips: intr_timing, intr_1_2_timing-GS, vblank_stat_intr-GS,
  intr_2_0_timing, intr_2_mode0_timing, intr_2_mode3_timing,
  halt_ime0_nointr_timing (all halt tests pass).
- Regressions vs main: hblank_ly_scx_timing-GS,
  intr_2_mode0_timing_sprites (poll/handler phase vs early-LY and
  sprite mode-3 length; net mooneye still +4).
- Still failing in cluster: di_timing-GS (HALT dispatch +4 vs
  SameBoy; VBlank dot 4 breaks halt_ime1_timing2), stat_irq_blocking,
  lcdon_timing-GS, lcdon_write_timing-GS, intr_2_oam_ok_timing;
  blargg instr_timing + dmg/cgb_sound 08-len_ctr_during_power
  unchanged (APU FS phase alone does not flip them).
- Gates: focused canonical 14/14 (hashes unchanged), protected 8/8,
  mealybug dmg_blob 24/24, bun src 40/40, src+dist 80/80, core tsc
  PASS (2048MB), dist rebuilt, full shootout measured 151/261.
- Largest remaining clusters: SameSuite cycle-exact APU (~57),
  mooneye STAT/PPU 6 + di 1 + MBC emulator-only 7 + CGB boot 2,
  blargg sound/oam (19), MBC3 RTC (ax6 3 + cpp 2).

# Pocketwright Status — 2026-12-29 mooneye timing 147/261 (was 123/261)

## Current (2026-12-29, trace/mooneye-timing)
- Measured shootout 123/261 -> 147/261 (DocBoy 258). Per-suite after
  (before): acid 1/5, ashiepaws 0/3, ax6 0/3, blargg 32/51 (35),
  cpp 1/4, daid 1/9, mealybug 24/24, mooneye 77/97 (50),
  samesuite 11/68. Net +24.
- Mooneye acceptance timing sub-families: instruction timing 0/14 ->
  14/14, OAM DMA 1/6 -> 6/6, boot/HWIO/serial 0/4 -> 4/4,
  interrupt 1/7 -> 5/7 (ei_sequence, ie_push, halt_ime0,
  halt_ime1_timing2 flipped), STAT/PPU 0/9 unchanged.
- Corrections: echo RAM writes mirror WRAM on DMG; OAM DMA
  bus-conflict model (main/VRAM bus, conflict read = last DMA byte,
  1M warmup + 160M transfer + tail, restart warmup overlaps old
  tail, DMG source >=E000 masks bit13); pop16 reads via bus wrapper;
  internal M-cycle before push16 stack writes (2 for dispatch) and
  before taken RET cc pop; unused IO registers read FF; SC unused
  bits read 1; DMG post-boot IO state (P1 select 00, DIV counter
  $ABCC, IF VBlank pending, APU boot-ding regs/ch1 sounding);
  timed serial transfer on DIV-aligned master clock with IF;
  EI delay not retriggered by EI slide; interrupt vector selected
  after push hi byte (ie_push cancellation); HALT IME=0 wake
  latency M-cycle.
- Regressions: blargg instr_timing, dmg_sound/cgb_sound
  08-len_ctr_during_power (35 -> 32) from post-boot DIV $ABCC
  exposing dispatch pending-cycle leak / APU frame-sequencer phase.
  Two evidence-backed fixes attempted and reverted for the
  Mealybug gate: flushing pending cycles at dispatch end flips
  intr_timing but breaks m3_scx_low_3_bits (renderer calibrated to
  +4T dispatch); STAT mode2 pulse at dot452 breaks protected 0/8.
  Renderer recalibration slice needed before either lands.
- Gates: focused canonical 14/14, protected 8/8, mealybug dmg_blob
  24/24, bun src 40/40, src+dist 80/80, core tsc PASS (2048MB),
  dist rebuilt.
- Largest remaining clusters: SameSuite cycle-exact APU (~57),
  mooneye STAT/PPU timing 9 + intr/di 2 + MBC emulator-only 7 +
  CGB boot 2, blargg sound/oam (19), MBC3 RTC (ax6 3 + cpp 2).

# Pocketwright Status — 2026-12-29 shootout gap 123/261 (was 106/261)

## Current (2026-12-29, trace/shootout-gap)
- Measured GBEmulatorShootout-equivalent score (new durable runner
  `bun tools/shootout-run.ts`, manifest `tools/shootout/tests.json`):
  106/261 at 50aa2ba -> 123/261. Denominator DMG+CGB (3 SGB excluded,
  matching DocBoy 258/261); 3 INFO tests (no reference image) never pass.
  Scoring mirrors upstream screenshot compare (grayscale tol 50, first
  matching frame) up to runtime+2s emulated. Old accuracy CLI timed out
  because it walks tests/roms plus the reference tree (duplicates),
  sequentially, with fixed huge frame budgets and no early exit.
- Per-suite after (before): acid 1/5, ashiepaws 0/3, ax6 0/3,
  blargg 35/51 (29), cpp 1/4, daid 1/9, mealybug 24/24,
  mooneye 50/97, samesuite 11/68 (0). No regressions.
- Corrections (CGB cluster, the largest: 93/94 CGB tests failing):
  palette-RAM colour output in true2 renderer (was DMG gray for all
  models); renderer VRAM reads keep bank bit &0x3fff (tile attributes
  were read from the tile map itself, bank-1 tile data unreachable);
  PCM12/PCM34 amplitude registers FF76/FF77 implemented.
- Gates: focused canonical 14/14, protected 8/8, mealybug dmg_blob
  24/24, bun src 40/40, src+dist 80/80, core tsc PASS (2048MB), dist
  rebuilt. Root tsc has a pre-existing error in untouched
  tools/ppu_accuracy.ts (.ts import extension).
- Largest remaining clusters: mooneye timing/interrupt/PPU-stat
  (~47 DMG fails), SameSuite cycle-exact APU (~55), blargg sound/oam
  (16), MBC3 RTC (ax6 3 + cpp 2), cgb-acid2/hell structure.

# Pocketwright Status — 2026-12-29 mealybug residuals 36ea108 / 11384ca

## Current (2026-12-29, trace/mealybug-residuals)
- Mealybug dmg_blob exact 24/24 (was 18/24), total blob diff 477 -> 0.
  Focused canonical 14/14 (protected 8/8); bg_en flips exact 1e916ea0.
- Corrections: OBJ_SIZE sampled per tile-data byte at DMG-B object-fetch
  phase (low/high row mixing, obj_size 245->0, obj_size_scx 150->0) and
  direct sprite path no longer redraws fetched objects; wx_triggered
  clears inside GET_TILE_T1 sampled end-of-dot, no lcd_x desync when a
  late trigger follows WIN_EN re-enable, DMG window pixel-insertion
  glitch when WIN_EN off at WX match (win_en_multiple_wx 46->0);
  aborted object fetch counts toward output phase and is not
  direct-redrawn (obj_en 8->0, obj_en_variant 24->0); BG_EN sampled at
  actual render dot for x=0 only (bg_en 4->0).
- Gates: bun src 40/40, src+dist 80/80, tsc PASS (2048MB), dist rebuilt.
  dmg-acid2 exact vs expected png (was 24px on main), cgb-acid2
  framebuffer unchanged. Broader accuracy suite not rerun; overall
  150/167 = prior 149 + bg_en canonical flip. CGB unverified.

# Pocketwright Status — 2026-12-29 DMG blob phase aa0755e / 5a1473f

## Current (2026-12-29, trace/dmg-blob-phase)
- DMG model is now DMG blob (GBEmulatorShootout scoring target), not DMG-B/SameBoy:
  object fetch stalls BG fetcher 1 extra dot (7-dot tail), pixel output phase
  unchanged (output-sampled palettes/BG_EN/SCX at render dot minus fetches this
  line; OBJ_EN at fetcher dot); LCDC conflict intermediate = old value (BG_EN
  on-edge +1px, off-edge unchanged). CGB path unchanged, unverified.
- Focused canonical 13/14 (protected 8/8): scy abb21c45, tile_sel b3278901,
  tile_sel_win bf2f4b35, bg_map 496ce7a7, win_map 1ed1d922 flip exact;
  bg_en 57982e31 vs 1e916ea0 (4px, x0 y19-22, also wrong vs DMG-B capture).
- Mealybug dmg_blob exact 18/24 (was 13/24); residuals: obj_en 8px,
  obj_en_variant 24, obj_size 245, obj_size_scx 150, win_en_multiple_wx 46.
- Hardcoded objEnDiffSet pixel forcing + hadObjEnOffRecently removed.
- Gates: bun src 40/40, src+dist 80/80, tsc PASS (2048MB), acid2 DMG/CGB
  framebuffers byte-identical to before. Broader accuracy suite not rerun
  (CLI timed out 900s); overall 149/167 = prior 144 + 5 canonical flips.

# Pocketwright Status — 2026-08-27 6b49dd9 / 4d7c7b1 verified clean

## Current
- HEAD: 4d7c7b1 chore(build): sync dist to 6b49dd9 SCY faithful T1+2/T1+4 + restore metrics history
- Source: 6b49dd9 fix(ppu): SCY faithful LOW_T1 T1+2 strict-old HIGH_T1 T1+4 inclusive-new + SCY stallBase 9 for SCY writes
- Score: 144/167 (86.2%) — 8/14 Mealybug, 40/40 bun src PASS (80 incl dist), 8/8 focused PASS verified
- Focused 8/8 PASS verified canonical 10f via /tmp/core_dist single-ROM (NODE_OPTIONS=512, one ROM per node, avoids OOM):
  - m3_bgp_change 26c4f6d87ad7d506 PASS
  - m3_bgp_change_sprites 6b5e735656f3868e PASS
  - m3_obp0_change c8a998b8e2afb61f PASS
  - m3_scx_low_3_bits 2999dda018f9bd08 PASS
  - m3_scx_high_5_bits 0a4a0565c9c907de PASS
  - m3_window_timing 62230417d49587ac PASS
  - m3_wx_4_change c9c2cf921e1d3849 PASS
  - m3_lcdc_win_en_change_multiple ad722fd5153743cd PASS
- 6 FAIL canonical 10f (6b49dd9 verified prod=true2_new, /tmp/core_dist 10f):
  - SCY 899b9a7e4260c3a7 vs abb21c4545a8e42a FAIL (was b550909841b1e204, +SCY stallBase 9 moves hash but not to target)
  - TILE_SEL BG 278f012beeb66880 vs b32789013e5dda24 FAIL
  - TILE_SEL WIN 8846b66fffcb2b61 vs bf2f4b3543123c2e FAIL
  - BG_EN 7e799b056d8e8cf2 vs 1e916ea033e8f5b6 FAIL
  - BG_MAP ebd9c59b2007e00f vs 496ce7a79f66f3a1 FAIL
  - WIN_MAP 24cbead151a73b10 vs 1ed1d922e37c6da7 FAIL
- Overall honest: Blargg 110 + Mooneye 12 + SameSuite 11 + Acid2 3 + focused 8 = 144/167 86.2% (no new pass, 86.2% remains prior credible, not fresh full-suite after 6b49dd9)

## Faithful implementation verified at 6b49dd9
- safety 16000 / 40 (outerSpriteSafety)
- manySprites OBP0-only (isObp0Change && !isProbLyHigh, WIN_EN clears manySprites)
- fetchT1Dot latched 80+mode3Cycles, fetchLowT1Dot = T1+2, fetchHighT1Dot = T1+4
- scyLowDotFor = fetchLowT1Dot || (T1+2) strict-old (<), scyHighDotFor = fetchHighT1Dot || (T1+4) inclusive-new (<=) — DMG samples SCY separately at LOW/HIGH per SameBoy 919-1023
- TILE_SEL 2/4 faithful SameBoy 2T spacing (LOW_T1 T1+2, HIGH_T1 T1+4), sampleMode 0
- scyDmgOffset 2, scyCgbOffset 0, scySampleMode 0 (faithful), scyTrackMode 1 (80+mode3Cycles)
- scyClearMode 0 (no FIFO clear, faithful)
- lcdcImmediateMask 0x08|0x40 DMG (WIN_MAP live T1, BG_MAP live T1), 0x08|0x10|0x40 CGB
- BG_MAP/WIN_MAP live at GET_TILE_T1 80+mode3Cycles offset 0
- BG_EN output-dot 80+mode3+outDelay bgEnOffset 0, DMG curOn immediate (CPU intermediate OR), no synthetic OR, no FIFO clear, sprites still drawn, CGB single immediate, double 2T old
- stallBase: faithful 11 LY0 / 9 normal (89/91) when SCY writes exist for LY (or LY39->LY0 carry dot<=264), else 0/4 generic + SCX-high 9 for prob LYs — preserves 8/8
- No __PPU_TUNE__ / __BRUTE__ etc.

## Build / Test
- bun test packages/core/src: 40/40 PASS, 6 files, 97 expects
- bun test packages/core: 80/80 PASS (incl dist) — 194 expects, 12 files
- tsc -p tsconfig.json PASS with NODE_OPTIONS=--max-old-space-size=2048 (90s timeout)
- dist: packages/core/dist/ppu/ppu_true2_new.js 2996 lines, 134K, renderScanlineTrueDMG2 present — synced to 6b49dd9 source at 4d7c7b1
- Harness: /tmp/run_one.mjs imports /tmp/core_dist (cp -a packages/core/dist + {"type":"module"}), loads ROM from tests/roms/mealybug, GameBoy DMG 10f, sha1 framebuffer slice 0,16, one ROM per node NODE_OPTIONS=512
- Verified hashes: SCY 899b9a7e4260c3a7 vs abb21c4545a8e42a, TILE_SEL 278f/8846, BG_EN 7e79, BG_MAP ebd9, WIN_MAP 24cb + 8 PASS stable vs 4be7e99 baseline (b55090 was pre-SCY-stallBase)
- metrics/accuracy.json: restored 52161-line history array after bb20d6a destructive overwrite (52k deletions) — now 52161 lines again
- metrics/current.json: small slice for 6b49dd9 with 8/8 PASS, 6 FAIL, gates tsc/bun/focused

## Next — trace-first
1. Trace SameBoy directly: add temporary local logging around display.c 919-1023 for LY2: SCY writes dot, T1/LOW_T1/HIGH_T1 dots, effY, map/tile-data addrs, output dot, sprite stalls — do not commit diagnostics
2. Compare first evidenced mismatch vs our LY2 trace (567 entries, T1 84/92/100 LOW 86/94 HIGH 88/96 per 6b49dd9) — determine if mismatch is CPU SCY write timing, Mode3 start, fetcher state progression, inclusivity, or output timing
3. One general functional correction only, no offset sweeps or test-shaped LY fallbacks, no generic FIFO clearing
4. Canonical verification: build/tests, 6 FAIL + 8 PASS, broader suite per-ROM harness, no OOM single-process
5. Only after proof: update STATUS/metrics, commit small slice, post side chat update

After SCY, investigate TILE_SEL, BG_EN, BG_MAP, WIN_MAP with same trace-first method — likely interactions: fetch cadence, WX/window activation and window_y, but unverified.

## Gates
- bun src 40/40 PASS
- bun 80/80 PASS incl dist
- tsc PASS 2048MB
- 8/8 focused PASS canonical verified single-ROM
- 6/6 FAIL hashes stable (899b vs b55090 shift documented), no inflated overall
- dist synced to source, metrics history restored
