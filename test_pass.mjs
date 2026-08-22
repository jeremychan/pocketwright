import { readFileSync } from 'fs';
const roms = [
 'tools/shootout-reference/testroms/samesuite/dma/gdma_addr_mask.gb',
 'tools/shootout-reference/testroms/samesuite/dma/hdma_lcd_off.gb',
 'tools/shootout-reference/testroms/samesuite/dma/hdma_mode0.gb',
 'tools/shootout-reference/testroms/samesuite/dma/gbc_dma_cont.gb',
 'tools/shootout-reference/testroms/samesuite/apu/channel_3/channel_3_wave_ram_locked_write.gb',
 'tools/shootout-reference/testroms/samesuite/ppu/blocking_bgpi_increase.gb',
];
const mod = await import('./packages/core/src/harness/suites/samesuite.ts');
const runner = mod.sameSuiteRunner;
for (const p of roms) {
  const rom = readFileSync(p);
  const res = await runner.run(rom, p, 'DMG');
  console.log(p.split('/').pop(), res.passed ? 'PASS' : 'FAIL');
}
