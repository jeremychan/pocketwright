import type { SuiteRunner } from "../types.js";
import { GameBoy } from "../../gameboy.js";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { decodePNGFile } from "../png-util.js";

/**
 * Generic fallback runner — used when no specific runner claims the ROM.
 * Attempts:
 *  - Serial capture like Blargg
 *  - Mooneye fibo trap (LD B,B)
 *  - JR -2 loop with register check
 *  - Framebuffer PNG comparison for daid/*, stop_instr, ppu_scanline_bgp etc (if reference PNG exists)
 *
 * Always returns a deterministic result so harness never crashes.
 */

function hashFb(fb: Uint8Array): string {
  return crypto.createHash("sha1").update(fb).digest("hex").slice(0, 16);
}

function listRefPngs(romPath: string): string[] {
  const results: string[] = [];
  const tried = new Set<string>();
  const base = path.basename(romPath, path.extname(romPath));
  const dir = path.dirname(romPath);
  const absDir = path.isAbsolute(dir) ? dir : path.resolve(dir);
  for (const d of [dir, absDir]) {
    if (!fs.existsSync(d)) continue;
    const direct = path.join(d, `${base}.png`);
    if (!tried.has(direct) && fs.existsSync(direct)) { tried.add(direct); results.push(direct); }
    try {
      const files = fs.readdirSync(d);
      for (const f of files) {
        if (!f.toLowerCase().endsWith('.png')) continue;
        if (!f.toLowerCase().includes(base.toLowerCase())) continue;
        const full = path.join(d, f);
        if (tried.has(full)) continue;
        if (fs.existsSync(full)) { tried.add(full); results.push(full); }
      }
    } catch {}
  }
  const extras = [
    `${base}.gbc.png`, `${base}.dmg.png`,
    `${base}_0.dmg.png`, `${base}_1.dmg.png`, `${base}_2.dmg.png`,
    `${base}_cgb_c.png`, `${base}_cgb_d.png`,
    `stop_instr.dmg.png`, `stop_instr.gbc.png`, `stop_instr_gbc_mode3.png`,
  ];
  for (const pat of extras) {
    for (const d of [dir, absDir]) {
      const p = path.join(d, pat);
      if (!tried.has(p) && fs.existsSync(p)) { tried.add(p); results.push(p); }
    }
  }
  return results;
}

function compareFb(fb: Uint8Array, ref: Uint8Array): { equal: boolean; diff: number; details?: string } {
  if (fb.length !== ref.length) return { equal: false, diff: -1, details: `len ${fb.length} vs ${ref.length}` };
  let diff = 0;
  let first: any = null;
  const w = 160;
  for (let i = 0; i < fb.length; i += 4) {
    const fr = fb[i], fg = fb[i + 1], fbB = fb[i + 2];
    const rr = ref[i], rg = ref[i + 1], rb = ref[i + 2];
    const tol = 2;
    if (Math.abs(fr - rr) > tol || Math.abs(fg - rg) > tol || Math.abs(fbB - rb) > tol) {
      diff++;
      if (!first) {
        const pix = i / 4;
        first = { x: pix % w, y: Math.floor(pix / w), fb: [fr, fg, fbB], ref: [rr, rg, rb] };
      }
      if (diff > 100) break;
    }
  }
  if (diff === 0) return { equal: true, diff: 0 };
  return { equal: false, diff, details: first ? `first diff ${first.x},${first.y} fb=${first.fb} ref=${first.ref} diff~${diff}` : `diff ${diff}` };
}

export const genericRunner: SuiteRunner = {
  name: "Generic",
  models: ["DMG", "CGB", "SGB", "MGB"],
  detect(_romPath: string): boolean { return true; },

  async run(romBytes: Uint8Array, model, romPath: string) {
    const gm = model === "SGB" || model === "MGB" ? "DMG" : model;
    const gb = new GameBoy({ model: gm as any });
    await gb.loadRom(romBytes);

    const maxFrames = 60;
    for (let f = 0; f < maxFrames; f++) {
      gb.runFrame();

      const serial = gb.serialOutput();
      if (serial.includes("Passed")) return { passed: true, serial, frames: f, details: serial.slice(-200) };
      if (serial.toLowerCase().includes("failed")) return { passed: false, reason: "serial Failed", serial, frames: f };

      try {
        const op = gb.bus.read8(gb.cpu.pc);
        if (op === 0x40) {
          const fibo = gb.cpu.b === 3 && gb.cpu.c === 5 && gb.cpu.d === 8 && gb.cpu.e === 13 && gb.cpu.h === 21 && gb.cpu.l === 34;
          if (fibo) return { passed: true, details: `fibo trap at frame ${f}`, frames: f, registers: { b: gb.cpu.b, c: gb.cpu.c, d: gb.cpu.d, e: gb.cpu.e, h: gb.cpu.h, l: gb.cpu.l } };
          return { passed: false, reason: `LD B,B non-fibo B=${gb.cpu.b} C=${gb.cpu.c} D=${gb.cpu.d} E=${gb.cpu.e} H=${gb.cpu.h} L=${gb.cpu.l}`, frames: f };
        }
        if (op === 0x18) {
          const op2 = gb.bus.read8((gb.cpu.pc + 1) & 0xffff);
          if (op2 === 0xFE) {
            const fibo = gb.cpu.b === 3 && gb.cpu.c === 5 && gb.cpu.d === 8 && gb.cpu.e === 13 && gb.cpu.h === 21 && gb.cpu.l === 34;
            if (fibo) return { passed: true, details: `JR -2 fibo at frame ${f}`, frames: f };
          }
        }
      } catch {}
    }

    try {
      const fb = gb.framebuffer();
      const fbHash = hashFb(fb);
      const pngs = listRefPngs(romPath);
      if (pngs.length > 0) {
        for (const pngPath of pngs) {
          try {
            const decoded = decodePNGFile(pngPath);
            if (decoded.width !== 160 || decoded.height !== 144) continue;
            const cmp = compareFb(fb, decoded.data);
            if (cmp.equal) {
              return { passed: true, details: `fb matches ${path.basename(pngPath)}`, framebufferHash: fbHash, frames: maxFrames };
            }
          } catch {}
        }
        return { passed: false, reason: `fb mismatch vs ${pngs.length} ref(s)`, details: `fb hash ${fbHash} refs=[${pngs.map(p=>path.basename(p)).join(',')}]`, framebufferHash: fbHash, frames: maxFrames };
      }
    } catch {}

    return { passed: false, reason: "generic-timeout — no trap/serial/framebuffer matched; expected at scaffold for unknown ROM", frames: maxFrames };
  },
};
