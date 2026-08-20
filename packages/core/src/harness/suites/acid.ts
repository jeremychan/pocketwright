import type { SuiteRunner } from "../types.js";
import { GameBoy } from "../../gameboy.js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Acid runner — framebuffer hash comparison for dmg-acid2, cgb-acid2, cgb-acid-hell.
 *
 * Spec per mattcurrie repos:
 *  - ROMs render a reference image after a few seconds; test passes if framebuffer matches expected PNG hash.
 *  - In GBEmulatorShootout, they compare screenshot PNGs (dmg-acid2.png etc).
 *
 * Our implementation:
 *  - Run N frames (acid needs ~ 60 frames to stabilize).
 *  - Compute hash of framebuffer (Uint8Array RGBA? current stub is 0-filled)
 *  - Look for expected snapshot under tests/accuracy/snapshots/<suite>.hash or alongside ROM as .png
 *  - If no expected snapshot, return not-yet-integrated with computed hash for future baselining.
 */

function hashFb(fb: Uint8Array): string {
  return crypto.createHash("sha1").update(fb).digest("hex").slice(0, 16);
}

function findExpectedHash(romPath: string): string | null {
  // Try: tests/accuracy/snapshots/<basename>.sha1
  const base = path.basename(romPath, path.extname(romPath));
  const candidates = [
    path.resolve(`tests/accuracy/snapshots/${base}.sha1`),
    path.resolve(`tests/accuracy/snapshots/${base}.hash`),
    path.resolve(`tests/accuracy/snapshots/${base}.json`),
    path.join(path.dirname(romPath), `${base}.png`), // reference PNG from shootout-reference exists, but we need its hash for comparison? We'll note presence.
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try {
        if (c.endsWith(".json")) {
          const j = JSON.parse(fs.readFileSync(c, "utf-8"));
          return j.hash || j.sha1 || null;
        }
        if (c.endsWith(".sha1") || c.endsWith(".hash")) return fs.readFileSync(c, "utf-8").trim();
        // PNG present — we could compute its hash but PNG encode != framebuffer; just indicate present
        return `png-present:${c}`;
      } catch { }
    }
  }
  return null;
}

export const acidRunner: SuiteRunner = {
  name: "Acid",
  models: ["DMG", "CGB"],
  detect(romPath: string): boolean {
    const p = romPath.toLowerCase();
    return p.includes("acid2") || p.includes("acid-hell") || p.includes("dmg-acid") || p.includes("cgb-acid");
  },

  async run(romBytes: Uint8Array, model, romPath: string) {
    const gm = model === "DMG" ? "DMG" : "CGB";
    const gb = new GameBoy({ model: gm as any });
    await gb.loadRom(romBytes);

    const framesToStabilize = 10; // 3 sec
    gb.runFrames(framesToStabilize);

    const fb = gb.framebuffer();
    const fbHash = hashFb(fb);

    const expected = findExpectedHash(romPath);
    if (!expected) {
      return {
        passed: false,
        reason: "no-reference-snapshot — run with real PPU then store expected hash in tests/accuracy/snapshots/",
        details: `computed fb hash ${fbHash} (len ${fb.length}), need reference. ROM=${path.basename(romPath)} model=${gm}. For scaffold, PPU is blank (0-filled) so fb hash is stable but not meaningful.`,
        framebufferHash: fbHash,
        frames: framesToStabilize,
      };
    }
    if (expected.startsWith("png-present:")) {
      // We have PNG sibling but not yet hashed framebuffer equivalent — manual inspection path
      return {
        passed: false,
        reason: "png-reference-present-needs-hash — compare framebuffer visually",
        details: `computed ${fbHash}, ref PNG at ${expected.slice("png-present:".length)}. Need converter PNG->framebuffer CRC.`,
        framebufferHash: fbHash,
        frames: framesToStabilize,
      };
    }
    if (fbHash === expected) {
      return { passed: true, details: `fb hash ${fbHash} matches expected`, framebufferHash: fbHash, frames: framesToStabilize };
    }
    return { passed: false, reason: `fb mismatch: got ${fbHash} expected ${expected}`, framebufferHash: fbHash, frames: framesToStabilize };
  },
};
