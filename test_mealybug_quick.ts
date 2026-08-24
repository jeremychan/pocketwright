import { GameBoy } from "./packages/core/src/gameboy.ts";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
function hashFb(fb: Uint8Array): string { return crypto.createHash("sha1").update(fb).digest("hex").slice(0,16); }
function getExpected(romPath: string): string | null {
  const jsonPath = "tests/accuracy/snapshots/mealybug-expected.json";
  if (!fs.existsSync(jsonPath)) return null;
  const json = JSON.parse(fs.readFileSync(jsonPath,"utf8"));
  const base = path.basename(romPath, path.extname(romPath));
  for (const c of [`${base}_dmg_blob.png`, `${base}_cgb_c.png`]) if (json[c]) return json[c];
  return null;
}
const roms = [
  "tests/roms/mealybug/m3_scx_high_5_bits.gb",
  "tests/roms/mealybug/m3_lcdc_bg_en_change.gb",
  "tests/roms/mealybug/m3_lcdc_obj_en_change.gb",
  "tests/roms/mealybug/m3_lcdc_win_en_change_multiple.gb",
  "tests/roms/mealybug/m3_lcdc_tile_sel_change.gb",
  "tests/roms/mealybug/m3_scx_low_3_bits.gb",
  "tests/roms/mealybug/m3_window_timing.gb",
  "tests/roms/mealybug/m3_wx_4_change.gb",
  "tests/roms/mealybug/m3_bgp_change.gb",
  "tests/roms/mealybug/m3_obp0_change.gb",
];
for (const rp of roms) {
  if (!fs.existsSync(rp)) { console.log(rp,"missing"); continue; }
  const bytes = new Uint8Array(fs.readFileSync(rp));
  const gb = new GameBoy({model:"DMG"} as any);
  await gb.loadRom(bytes);
  gb.runFrames(10);
  const fb = gb.framebuffer();
  const h = hashFb(fb);
  const exp = getExpected(rp);
  console.log(`${path.basename(rp)} ${h} vs ${exp} ${h===exp?"PASS":"FAIL"}`);
}
