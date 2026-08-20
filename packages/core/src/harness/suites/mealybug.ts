import type { SuiteRunner } from "../types.js";
import { GameBoy } from "../../gameboy.js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Mealybug Tearoom — PPU timing mid-scanline.
 * Reference PNGs exist in shootout-reference (e.g., m3_bgp_change_dmg_blob.png)
 *
 * Implementation mirrors acid: compute framebuffer hash after N frames, compare to expected PNG conversion?
 * At scaffold, PPU is simplified (scanline 456 dots but no FIFO), so will never match bit-exact.
 *
 * Runner returns fail with hash + reference PNG path for future differential.
 */

function hashFb(fb: Uint8Array): string {
  return crypto.createHash("sha1").update(fb).digest("hex").slice(0, 16);
}

function findRefPng(romPath: string): string | null {
  const dir = path.dirname(romPath);
  const base = path.basename(romPath, path.extname(romPath));
  const candidates = [
    path.join(dir, `${base}_dmg_blob.png`),
    path.join(dir, `${base}_cgb_c.png`),
    path.join(dir, `${base}_cgb_d.png`),
    path.join(dir, `${base}.png`),
    path.resolve(`tests/accuracy/snapshots/${base}.png`),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return null;
}

export const mealybugRunner: SuiteRunner = {
  name: "Mealybug",
  models: ["DMG", "CGB"],
  detect(romPath: string): boolean {
    const p = romPath.toLowerCase();
    return p.includes("mealybug") || p.includes("m3_") || p.includes("m2_win") || p.includes("tearoom");
  },

  async run(romBytes: Uint8Array, model, romPath: string) {
    const gm = model as any;
    const gb = new GameBoy({ model: gm });
    await gb.loadRom(romBytes);

    // Mealybug tests stabilise quickly (~60 frames)
    gb.runFrames(10);
    const fb = gb.framebuffer();
    const h = hashFb(fb);
    const ref = findRefPng(romPath);

    if (!ref) {
      return { passed: false, reason: "no-reference-png — store expected under tests/accuracy/snapshots/", details: `fb hash ${h}, no ref PNG found for ${path.basename(romPath)}`, framebufferHash: h, frames: 90 };
    }

    // At scaffold we cannot decode PNG to framebuffer comparison without heavy deps; we report mismatch with ref path
    return { passed: false, reason: "ppu-timing-not-yet-implemented — stub PPU blank", details: `fb ${h} vs ref PNG ${ref} (visual compare needed)`, framebufferHash: h, frames: 90 };
  },
};
