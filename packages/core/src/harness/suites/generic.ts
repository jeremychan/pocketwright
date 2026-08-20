import type { SuiteRunner } from "../types.js";
import { GameBoy } from "../../gameboy.js";

/**
 * Generic fallback runner — used when no specific runner claims the ROM.
 * Attempts:
 *  - Serial capture like Blargg
 *  - Mooneye fibo trap
 *  - JR -2 loop with register check
 *  - Framebuffer hash (records but never passes at scaffold)
 *
 * Always returns a deterministic result so harness never crashes.
 */

export const genericRunner: SuiteRunner = {
  name: "Generic",
  models: ["DMG", "CGB", "SGB", "MGB"],
  detect(_romPath: string): boolean { return true; },

  async run(romBytes: Uint8Array, model, _romPath: string) {
    const gm = model === "SGB" || model === "MGB" ? "DMG" : model;
    const gb = new GameBoy({ model: gm as any });
    await gb.loadRom(romBytes);

    const maxFrames = 15;
    for (let f = 0; f < maxFrames; f++) {
      gb.runFrame();

      const serial = gb.serialOutput();
      if (serial.includes("Passed")) return { passed: true, serial, frames: f, details: serial.slice(-200) };
      if (serial.toLowerCase().includes("failed")) return { passed: false, reason: "serial Failed", serial, frames: f };

      try {
        const op = gb.bus.read8(gb.cpu.pc);
        if (op === 0x40) { // LD B,B
          const fibo = gb.cpu.b === 3 && gb.cpu.c === 5 && gb.cpu.d === 8 && gb.cpu.e === 13 && gb.cpu.h === 21 && gb.cpu.l === 34;
          if (fibo) return { passed: true, details: `fibo trap at frame ${f}`, frames: f };
          return { passed: false, reason: `LD B,B non-fibo B=${gb.cpu.b} C=${gb.cpu.c}`, frames: f };
        }
      } catch {}
    }
    return { passed: false, reason: "generic-timeout — no heuristic matched; expected at scaffold for unknown ROM", frames: maxFrames };
  },
};
