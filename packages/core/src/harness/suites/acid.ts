import type { SuiteRunner } from "../types.js";
import { GameBoy } from "../../gameboy.js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { decodePNGFile } from "../png-util.js";

/**
 * Acid + Bully + Strikethrough + Daid framebuffer runner.
 *
 * These ROMs render a reference image after a few seconds; test passes if framebuffer matches expected PNG.
 * Sources:
 *  - acid/dmg-acid2.gb, cgb-acid2.gbc, cgb-acid-hell.gbc
 *  - ashiepaws/bully.gb, strikethrough.gb
 *  - daid/ppu_scanline_bgp.gb, stop_instr.gb, stop_instr_gbc_mode3.gb, speed_switch_* etc (framebuffer)
 *
 * Implementation:
 *  - Run N frames (acid needs ~60 frames to stabilize)
 *  - Find reference PNG(s) alongside ROM (same dir, same base*.png)
 *  - Decode PNG via custom png-util (no external dep) to RGBA 160*144*4
 *  - Compare framebuffer RGBA byte-for-byte with tolerance for DMG shades.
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
  const dirsToTry = [dir, absDir];

  for (const d of dirsToTry) {
    const p = path.join(d, `${base}.png`);
    if (!tried.has(p) && fs.existsSync(p)) { tried.add(p); results.push(p); }
  }

  for (const d of dirsToTry) {
    if (!fs.existsSync(d)) continue;
    try {
      const files = fs.readdirSync(d);
      for (const f of files) {
        if (!f.toLowerCase().endsWith('.png')) continue;
        if (!f.toLowerCase().includes(base.toLowerCase()) && !base.toLowerCase().includes(f.toLowerCase().replace('.png',''))) {
          continue;
        }
        const full = path.join(d, f);
        if (tried.has(full)) continue;
        if (!fs.existsSync(full)) continue;
        tried.add(full);
        results.push(full);
      }
    } catch {}
  }

  const extraPatterns = [
    `${base}.gbc.png`,
    `${base}.dmg.png`,
    `${base}_0.dmg.png`,
    `${base}_1.dmg.png`,
    `${base}_2.dmg.png`,
    `${base}_cgb_c.png`,
    `${base}_cgb_d.png`,
  ];
  for (const pat of extraPatterns) {
    for (const d of dirsToTry) {
      const p = path.join(d, pat);
      if (!tried.has(p) && fs.existsSync(p)) { tried.add(p); results.push(p); }
    }
  }

  if (romPath.toLowerCase().includes('acid')) {
    const fallbackDirs = [
      path.resolve('tools/shootout-reference/testroms/acid'),
      path.resolve('packages/core/../../tools/shootout-reference/testroms/acid'),
    ];
    for (const fd of fallbackDirs) {
      if (!fs.existsSync(fd)) continue;
      try {
        const files = fs.readdirSync(fd);
        for (const f of files) {
          if (!f.toLowerCase().endsWith('.png')) continue;
          if (!f.toLowerCase().includes(base.toLowerCase())) continue;
          const full = path.join(fd, f);
          if (tried.has(full)) continue;
          if (fs.existsSync(full)) { tried.add(full); results.push(full); }
        }
      } catch {}
    }
  }

  return results;
}

function compareWithTolerance(fb: Uint8Array, ref: Uint8Array): { equal: boolean; diffPixels: number; details?: string } {
  if (fb.length !== ref.length) return { equal: false, diffPixels: -1, details: `len mismatch ${fb.length} vs ${ref.length}` };
  let diff = 0;
  let first: any = null;
  const width = 160;
  for (let i = 0; i < fb.length; i += 4) {
    const fr = fb[i], fg = fb[i + 1], fbB = fb[i + 2];
    const rr = ref[i], rg = ref[i + 1], rb = ref[i + 2];
    const tol = 2;
    if (Math.abs(fr - rr) > tol || Math.abs(fg - rg) > tol || Math.abs(fbB - rb) > tol) {
      diff++;
      if (!first) {
        const pix = i / 4;
        const x = pix % width;
        const y = Math.floor(pix / width);
        first = { x, y, fb: [fr, fg, fbB], ref: [rr, rg, rb] };
      }
      if (diff > 100) break;
    }
  }
  if (diff === 0) return { equal: true, diffPixels: 0 };
  return { equal: false, diffPixels: diff, details: first ? `first diff at ${first.x},${first.y} fb=${first.fb} ref=${first.ref} diff~${diff}` : `diff ${diff}` };
}

export const acidRunner: SuiteRunner = {
  name: "Acid",
  models: ["DMG", "CGB"],
  detect(romPath: string): boolean {
    const p = romPath.toLowerCase();
    return p.includes("acid2") || p.includes("acid-hell") || p.includes("dmg-acid") || p.includes("cgb-acid") ||
           p.includes("bully") || p.includes("strikethrough") ||
           p.includes("/ashiepaws/") ||
           p.includes("ppu_scanline_bgp") || p.includes("stop_instr") || p.includes("daid/");
  },

  async run(romBytes: Uint8Array, model, romPath: string) {
    const gm = model === "DMG" ? "DMG" : "CGB";
    const gb = new GameBoy({ model: gm as any });
    await gb.loadRom(romBytes);

    const framesToStabilize = romPath.toLowerCase().includes("acid-hell") ? 90 : 60;
    gb.runFrames(framesToStabilize);

    const fb = gb.framebuffer();
    const fbHash = hashFb(fb);

    const refPngs = listRefPngs(romPath);

    if (refPngs.length === 0) {
      try {
        const op = gb.bus.read8(gb.cpu.pc);
        if (op === 0x40) {
          const fibo = gb.cpu.b === 3 && gb.cpu.c === 5 && gb.cpu.d === 8 && gb.cpu.e === 13 && gb.cpu.h === 21 && gb.cpu.l === 34;
          if (fibo) return { passed: true, details: `LD B,B fibo pass (no PNG) at ${framesToStabilize}f`, framebufferHash: fbHash, frames: framesToStabilize };
        }
        if (op === 0x18) {
          const op2 = gb.bus.read8((gb.cpu.pc + 1) & 0xffff);
          if (op2 === 0xFE) {
            const fibo = gb.cpu.b === 3 && gb.cpu.c === 5 && gb.cpu.d === 8 && gb.cpu.e === 13 && gb.cpu.h === 21 && gb.cpu.l === 34;
            if (fibo) return { passed: true, details: `JR -2 fibo pass (no PNG)`, framebufferHash: fbHash, frames: framesToStabilize };
          }
        }
      } catch {}

      return {
        passed: false,
        reason: "no-reference-png",
        details: `no PNG found for ${path.basename(romPath)} model=${gm} computed fb hash ${fbHash} (len ${fb.length})`,
        framebufferHash: fbHash,
        frames: framesToStabilize,
      };
    }

    let best: { png: string; diff: number; details?: string } | null = null;
    for (const pngPath of refPngs) {
      try {
        const decoded = decodePNGFile(pngPath);
        if (decoded.width !== 160 || decoded.height !== 144) continue;
        const ref = decoded.data;
        const cmp = compareWithTolerance(fb, ref);
        if (cmp.equal) {
          return {
            passed: true,
            details: `fb matches ${path.basename(pngPath)} model=${gm} hash=${fbHash}`,
            framebufferHash: fbHash,
            frames: framesToStabilize,
          };
        }
        if (!best || cmp.diffPixels < best.diff) {
          best = { png: pngPath, diff: cmp.diffPixels, details: cmp.details };
        }
      } catch (e: any) {
        if (!best) best = { png: pngPath, diff: 999999, details: `decode err ${e.message}` };
        continue;
      }
    }

    const bestInfo = best ? `best ${path.basename(best.png)} diff=${best.diff} ${best.details ?? ''}` : 'no decode';
    return {
      passed: false,
      reason: `fb mismatch vs ${refPngs.length} ref PNG(s)`,
      details: `computed fb hash ${fbHash} model=${gm} ${bestInfo} refs=[${refPngs.map(p=>path.basename(p)).join(',')}]`,
      framebufferHash: fbHash,
      frames: framesToStabilize,
    };
  },
};
