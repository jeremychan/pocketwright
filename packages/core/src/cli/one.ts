import { readFileSync } from "node:fs";
import crypto from "node:crypto";
import { GameBoy } from "../gameboy.js";
const romPath = process.argv[2];
if (!romPath) { console.error("usage: one.ts <rom>"); process.exit(1); }
const rom = readFileSync(romPath);
const tuneEnv = process.env.PPU_TUNE;
let tune: any = {};
if (tuneEnv) { try { tune = JSON.parse(tuneEnv); } catch {} }
const model = tune.model ? tune.model : (process.env.MODEL || "DMG");
const gb = new (GameBoy as any)({ model });
if (Object.keys(tune).length) {
  (gb as any).ppuTune = tune;
  try { (gb as any).ppu.ppuTune = tune; } catch {}
}
await gb.loadRom(new Uint8Array(rom), romPath);
if (Object.keys(tune).length) {
  try { (gb as any).ppu.ppuTune = tune; } catch {}
}
gb.runFrames(10);
const fb = gb.framebuffer();
const h = crypto.createHash("sha1").update(fb).digest("hex").slice(0,16);
console.log(h);
