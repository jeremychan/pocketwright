import type { SuiteRunner } from "../types.js";
import { GameBoy } from "../../gameboy.js";

/**
 * WilbertPol runner — extended Mooneye GB ops, timer edge quirks, etc.
 * Repo: wilbertpol/mooneye-gb
 * Uses same Mooneye LD B,B fibonacci convention in many tests, plus additional
 * custom tests for STAT/HDMA.
 *
 * Detection: path includes wilbertpol or mooneye-gb or custom timing tests.
 */

export const wilbertPolRunner: SuiteRunner = {
  name: "WilbertPol",
  models: ["DMG", "CGB"],
  detect(romPath: string): boolean {
    const p = romPath.toLowerCase();
    return p.includes("wilbertpol") || p.includes("mooneye-gb") || p.includes("gbmicrotest") || p.includes("daid") || p.includes("bully") || p.includes("strikethrough") || p.includes("scribbl") || p.includes("age-") || p.includes("rtc3test") || p.includes("casualpoke");
  },

  async run(romBytes: Uint8Array, model, romPath: string) {
    const gb = new GameBoy({ model: model as any });
    await gb.loadRom(romBytes);

    const maxFrames = 20;
    for (let f = 0; f < maxFrames; f++) {
      try {
        const op = gb.bus.read8(gb.cpu.pc);
        if (op === 0x40) {
          const fibo = gb.cpu.b === 3 && gb.cpu.c === 5 && gb.cpu.d === 8 && gb.cpu.e === 13 && gb.cpu.h === 21 && gb.cpu.l === 34;
          if (fibo) return { passed: true, details: `WilbertPol/Microtest trap fibo pass at ${f}`, frames: f };
          return { passed: false, reason: `trap regs B=${gb.cpu.b} C=${gb.cpu.c} D=${gb.cpu.d} E=${gb.cpu.e} H=${gb.cpu.h} L=${gb.cpu.l}`, frames: f };
        }
        // JR -2 loop
        if (op === 0x18) {
          const op2 = gb.bus.read8((gb.cpu.pc + 1) & 0xffff);
          if (op2 === 0xFE) {
            const fibo = gb.cpu.b === 3 && gb.cpu.c === 5 && gb.cpu.d === 8 && gb.cpu.e === 13 && gb.cpu.h === 21 && gb.cpu.l === 34;
            if (fibo) return { passed: true, frames: f };
            return { passed: false, reason: `JR -2 loop non-fibo B=${gb.cpu.b}`, frames: f };
          }
        }
      } catch {}
      gb.runFrame();
    }
    return { passed: false, reason: "no-trap-detected — CPU stub or test requires precise timer/PPU not yet implemented", frames: maxFrames };
  },
};
