#!/usr/bin/env tsx
/**
 * Durable single-ROM framebuffer hash runner.
 *
 * Usage:
 *   npx tsx tools/run-rom-hash.ts <rom.gb> [more.gb ...] [--frames N] [--model DMG|CGB]
 *   npx tsx tools/run-rom-hash.ts --focused
 *
 * Hash: first 16 hex chars of SHA-1 over the raw framebuffer after N frames
 * (default 10), matching packages/core/src/harness/suites/mealybug.ts.
 * --focused runs the 14 focused Mealybug tests from
 * docs/PAUSED_CHECKPOINT_2026-08-28.md and checks the 8 protected hashes.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GameBoy } from "../packages/core/src/gameboy.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const FOCUSED: Record<string, { rom: string; expected?: string; target?: string }> = {
  bgp_change: { rom: "m3_bgp_change.gb", expected: "26c4f6d87ad7d506" },
  bgp_change_sprites: { rom: "m3_bgp_change_sprites.gb", expected: "6b5e735656f3868e" },
  obp0_change: { rom: "m3_obp0_change.gb", expected: "c8a998b8e2afb61f" },
  scx_low_3_bits: { rom: "m3_scx_low_3_bits.gb", expected: "2999dda018f9bd08" },
  scx_high_5_bits: { rom: "m3_scx_high_5_bits.gb", expected: "0a4a0565c9c907de" },
  window_timing: { rom: "m3_window_timing.gb", expected: "62230417d49587ac" },
  wx_4_change: { rom: "m3_wx_4_change.gb", expected: "c9c2cf921e1d3849" },
  win_en_multiple: { rom: "m3_lcdc_win_en_change_multiple.gb", expected: "ad722fd5153743cd" },
  scy_change: { rom: "m3_scy_change.gb", target: "abb21c4545a8e42a" },
  tile_sel: { rom: "m3_lcdc_tile_sel_change.gb", target: "b32789013e5dda24" },
  tile_sel_win: { rom: "m3_lcdc_tile_sel_win_change.gb", target: "bf2f4b3543123c2e" },
  bg_en: { rom: "m3_lcdc_bg_en_change.gb", target: "1e916ea033e8f5b6" },
  bg_map: { rom: "m3_lcdc_bg_map_change.gb", target: "496ce7a79f66f3a1" },
  win_map: { rom: "m3_lcdc_win_map_change.gb", target: "1ed1d922e37c6da7" },
};

export async function hashRom(romPath: string, frames = 10, model = "DMG"): Promise<string> {
  const bytes = new Uint8Array(fs.readFileSync(romPath));
  const gb = new GameBoy({ model: model as never });
  await gb.loadRom(bytes, romPath);
  gb.runFrames(frames);
  return crypto.createHash("sha1").update(gb.framebuffer()).digest("hex").slice(0, 16);
}

async function main() {
  const args = process.argv.slice(2);
  let frames = 10;
  let model = "DMG";
  const roms: string[] = [];
  let focused = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--frames") frames = Number(args[++i]);
    else if (args[i] === "--model") model = args[++i];
    else if (args[i] === "--focused") focused = true;
    else roms.push(args[i]);
  }
  if (focused) {
    let protectedPass = 0;
    let protectedTotal = 0;
    for (const [name, spec] of Object.entries(FOCUSED)) {
      const romPath = path.join(root, "tests/roms/mealybug", spec.rom);
      const h = await hashRom(romPath, frames, model);
      if (spec.expected) {
        protectedTotal++;
        const ok = h === spec.expected;
        if (ok) protectedPass++;
        console.log(`${ok ? "PASS" : "FAIL"} ${name} ${h} expected ${spec.expected}`);
      } else {
        console.log(`${h === spec.target ? "PASS" : "fail"} ${name} ${h} target ${spec.target}`);
      }
    }
    console.log(`protected ${protectedPass}/${protectedTotal}`);
    process.exit(protectedPass === protectedTotal ? 0 : 1);
  }
  if (!roms.length) {
    console.error("usage: run-rom-hash.ts <rom.gb> [...] | --focused [--frames N] [--model DMG|CGB]");
    process.exit(2);
  }
  for (const rom of roms) {
    console.log(`${await hashRom(path.resolve(rom), frames, model)}  ${rom}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
