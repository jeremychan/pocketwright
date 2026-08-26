#!/usr/bin/env bun
// PPU accuracy checker for mealybug m3_* tests
// Runs all 31 DMG mealybug ROMs and reports hash vs expected (from STATUS.md or manifest)
// Usage: bun tools/ppu_accuracy.ts [--true2]

import { GameBoy } from '../packages/core/src/index.ts';
import fs from 'fs';
import crypto from 'crypto';
import path from 'path';

const useTrue2 = process.argv.includes('--true2');

const expected: Record<string,string> = {
  // from STATUS.md and earlier checkpoint
  'm3_scy_change': 'abb21c4545a8e42a',
  'm3_lcdc_tile_sel_change': 'b32789013e5dda24',
  'm3_lcdc_tile_sel_win_change': 'bf2f4b3543123c2e',
  'm3_lcdc_bg_en_change': '1e916ea033e8f5b6',
  'm3_lcdc_bg_map_change': '496ce7a79f66f3a1',
  'm3_lcdc_win_map_change': '1ed1d922e37c6da7',
  // focused PASS (should stay PASS)
  'm3_bgp_change': '26c4f6d87ad7d506',
  'm3_bgp_change_sprites': '6b5e735656f3868e',
  'm3_obp0_change': 'c8a998b8e2afb61f',
  'm3_scx_low_3_bits': '2999dda018f9bd08',
  'm3_scx_high_5_bits': '0a4a0565c9c907de',
  'm3_window_timing': '62230417d49587ac',
  'm3_wx_4_change': 'c9c2cf921e1d3849',
  'm3_lcdc_win_en_change_multiple': 'ad722fd5153743cd',
};

const romDir = 'tests/roms/mealybug';
const files = fs.readdirSync(romDir).filter(f=>f.endsWith('.gb')).sort();

let pass=0, fail=0, unknown=0;
console.log(`Running ${files.length} mealybug tests (useTrue2=${useTrue2})`);
for(const file of files){
  const name = file.replace('.gb','');
  const rom = fs.readFileSync(path.join(romDir,file));
  const gb = new GameBoy({model:'DMG'} as any);
  if(useTrue2) (gb.ppu as any).ppuTune = {useTrue2New:true};
  await gb.loadRom(rom);
  gb.runFrames(10);
  const h = crypto.createHash('sha1').update(gb.framebuffer()).digest('hex').slice(0,16);
  const exp = expected[name];
  if(exp){
    if(h===exp){ pass++; console.log(`PASS ${name} ${h}`); }
    else { fail++; console.log(`FAIL ${name} got ${h} exp ${exp}`); }
  } else {
    unknown++;
    console.log(`UNKWN ${name} ${h} (no expected)`);
  }
}
console.log(`\nSummary: ${pass} PASS, ${fail} FAIL, ${unknown} unknown (of ${files.length})`);
if(useTrue2) console.log('Gated true2_new run');
else console.log('Production run');
