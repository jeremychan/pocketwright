import type { SuiteRunner } from "../types.js";
import { GameBoy } from "../../gameboy.js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function hashFb(fb: Uint8Array): string {
  return crypto.createHash("sha1").update(fb).digest("hex").slice(0, 16);
}

function getExpectedHashFromJson(romPath: string): string | null {
  try {
    const jsonPath = path.resolve("tests/accuracy/snapshots/mealybug-expected.json");
    if (!fs.existsSync(jsonPath)) return null;
    const json = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    const base = path.basename(romPath, path.extname(romPath));
    const candidates = [
      `${base}_dmg_blob.png`,
      `${base}_cgb_c.png`,
      `${base}_cgb_d.png`,
      `${base}.png`,
      `${base}_dmg.png`,
      `${base}_cgb.png`,
      path.basename(romPath).replace(".gb", "_dmg_blob.png"),
      path.basename(romPath).replace(".gb", "_cgb_c.png"),
    ];
    for (const c of candidates) if (json[c]) return json[c];
    if (json[base]) return json[base];
    return null;
  } catch {
    return null;
  }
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

    gb.runFrames(10);
    const fb = gb.framebuffer();
    const h = hashFb(fb);
    const expected = getExpectedHashFromJson(romPath);

    if (!expected) {
      return {
        passed: false,
        reason: "no-reference",
        details: `fb hash ${h}, no expected for ${path.basename(romPath)}`,
        framebufferHash: h,
        frames: 10,
      };
    }

    const passed = h === expected;
    return {
      passed,
      reason: passed ? "match" : `fb ${h} vs expected ${expected}`,
      details: passed ? `match ${h}` : `fb ${h} vs expected ${expected} ${path.basename(romPath)}`,
      framebufferHash: h,
      frames: 10,
    };
  },
};
