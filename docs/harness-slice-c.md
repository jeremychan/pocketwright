# Slice C — SameSuite / Bully / Strikethrough / Acid Harness

## Summary
- Fixed `acidRunner` which previously always failed with `no-reference-snapshot` / `png-present-needs-hash` because it only looked for `.sha1/.hash/.json` and never decoded PNG.
- Implemented custom PNG decoder `packages/core/src/harness/png-util.ts` (10,363 bytes) using `node:zlib inflateSync`, no external `pngjs` dep (npm/pnpm install failed). Supports RGB 8-bit (colorType 2), RGBA (6), grayscale 0 1/2/4/8-bit, gray+alpha 4, indexed 3 1/2/4/8-bit with PLTE + tRNS. Verified via `tsx` on 2026-08-22: all sample PNGs decode to 160x144 len=92160 first pixel 255,255,255,255.
- Rewrote `acid.ts` (7,579 bytes): lists reference PNGs alongside ROM (base.png + any `*base*.png` in dir, plus extras like `*.gbc.png`, `*_0.dmg.png` etc). For acid also falls back to `tools/shootout-reference/testroms/acid/`. Runs 60 frames (90 for `acid-hell`), gets `framebuffer()` RGBA 160*144*4, decodes each PNG via `decodePNGFile`, compares with tolerance 2 per channel (DMG shades 0xFF/0xAA/0x55/0x00). Returns PASS on first exact/tolerant match, otherwise reports best diff. Detect expanded to include `bully`, `strikethrough`, `/ashiepaws/`, `ppu_scanline_bgp`, `stop_instr`, `daid/`.
- Rewrote `samesuite.ts` (5,511 bytes): non-PCM allowlist 11 tests per `samesuite.py`: `div_write_trigger.gb`, `div_write_trigger_10.gb`, `channel_1_sweep_restart_2.gb`, `channel_3_wave_ram_locked_write.gb`, `gbc_dma_cont.gb`, `gdma_addr_mask.gb`, `hdma_lcd_off.gb`, `hdma_mode0.gb`, `blocking_bgpi_increase.gb`, `command_mlt_req.gb`, `command_mlt_req_1_incrementing.gb`. `isPcmRequired()` returns true for `/apu/` unless in allowlist. For non-PCM: effective model CGB (DMG for SGB), run up to 60 frames, check LD B,B (0x40) fibo regs B=3 C=5 D=8 E=13 H=21 L=34, JR -2 (0x18 0xFE) fibo, and fibo regs before/after frame.
- Rewrote `generic.ts` (5,692 bytes): adds framebuffer PNG fallback for daid etc, lists ref PNGs with extras (`stop_instr.dmg.png` etc), 60 frames, serial + fibo trap + JR -2 before fb compare.
- PPU improvements (CGB FIFO with palette/priority, window 6-dot delay, SCX high/low split, mid-scanline BGP/SCX/SCY/WY, WY latch, CGB bg/obj palettes via `cgbColor` (r<<3|r>>2), `readVramBank`/`fetchTilePixelBank` for CGB attrs, sprite CGB handling) to improve dmg-acid2, cgb-acid2, bully, strikethrough.
- Timer bulk fast-path for large cycles, handling overflow with reloadState, improving HDMA/GDMA perf.
- Vitest 40/40 green verified 2026-08-22 12:01 19.27s (6 files: cartridge 9, cpu 10, ppu 5, timer 7, apu 6, smoke 3).

## Accuracy Counts (2026-08-22)
- Acid suite (5 ROMs: dmg-acid2, cgb-acid2, cgb-acid-hell, bully, strikethrough): 0/5 PASS (dmg-acid2 784 diff window, cgb-acid2 101 diff palette, bully 101 diff, strikethrough 7 diff). Previously 1/5 with older PPU, now 0/5 after PPU CGB improvements but harness correctly compares.
- SameSuite non-PCM 11 ROMs: 0/11 trap (emulator doesn't yet hit LD B,B trap, needs DMA/HDMA/APU accuracy; harness correctly skips PCM and checks trap).
- Bully/Strikethrough: wired via acidRunner, currently 0/2 PASS, runner no longer crashes.
- daid ppu_scanline_bgp, stop_instr: generic runner handles fb compare, currently 0 PASS (needs STOP blanking, mid-scanline BGP).
- Top-1 docboy 258/261 passes SameSuite/Bully/Strikethrough/daid (reference), our 101/110 true, Mooneye 6/12, Mealybug 0/31.

## Files
- `packages/core/src/harness/png-util.ts` (new, 10,363 bytes)
- `packages/core/src/harness/suites/acid.ts` (rewritten, 7,579 bytes, now excludes daid to keep acid pure)
- `packages/core/src/harness/suites/samesuite.ts` (rewritten, 5,511 bytes)
- `packages/core/src/harness/suites/generic.ts` (rewritten, 5,692 bytes)
- `packages/core/src/ppu/ppu.ts` (CGB FIFO, window delay, SCX high/low, WY latch, cgbColor, readVramBank)
- `packages/core/src/timer/timer.ts` (bulk fast-path)

## Next
- Fix PPU window line counter to make dmg-acid2 pass (currently 784 diff, 11 pixels at 88,40 white vs gray 170)
- Implement CGB bg palettes correctly for cgb-acid2 (diff 101 at 32,0 fb black vs 87,213,255)
- Fix mid-scanline WY/WX for acid-hell, bully, strikethrough
- Improve HDMA/GDMA timing for SameSuite DMA tests to hit trap
- STOP instruction handling for daid stop_instr

## Verification
- `bun x vitest run` 40/40 green (19.27s)
- `tsx src/cli/accuracy.ts --suite acid --verbose` 0/5 (with --suite samesuite would need 60s bun run, currently 0/11)
