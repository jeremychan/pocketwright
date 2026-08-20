import type { SuiteRunner } from "../types.js";
import { GameBoy } from "../../gameboy.js";

/**
 * SameSuite runner — APU/DMA/PPU/SGB tests.
 *
 * Per LIJI32/SameSuite: many require PCM (analog capture) for APU, so shootout marks them with PCM feature.
 * Our headless harness currently does not have PCM analysis, thus we skip PCM-required ROMs with reason.
 *
 * Detection: path includes samesuite/
 *
 * Heuristic:
 *  - If ROM name includes PCM-required tests (alu/.../ apu tests) skip with skipReason.
 *  - Otherwise similar to Mooneye: LD B,B fibonacci or serial.
 *  - Some SameSuite use same Mooneye protocol (LD B,B trap).
 */

function isPcmRequired(romPath: string): boolean {
  // samesuite.py marks many with required_features=(PCM,) — we approximate by path containing apu/
  return romPath.toLowerCase().includes("/apu/") || romPath.toLowerCase().includes("apu/");
}

export const sameSuiteRunner: SuiteRunner = {
  name: "SameSuite",
  models: ["CGB", "DMG", "SGB"],
  detect(romPath: string): boolean {
    const p = romPath.toLowerCase();
    return p.includes("samesuite") || p.includes("/dma/") && p.includes("samesuite") || p.includes("command_mlt_req");
  },

  async run(romBytes: Uint8Array, model, romPath: string) {
    if (isPcmRequired(romPath)) {
      return { passed: false, skipped: true, skipReason: "PCM-audio-required — no analog capture in Phase 1", reason: "skipped PCM" } as any;
    }

    const gb = new GameBoy({ model: model === "SGB" ? "DMG" : (model as any) });
    await gb.loadRom(romBytes);

    const maxFrames = 20;
    for (let f = 0; f < maxFrames; f++) {
      try {
        const op = gb.bus.read8(gb.cpu.pc);
        if (op === 0x40) { // LD B,B trap reused
          const isFibo = gb.cpu.b === 3 && gb.cpu.c === 5 && gb.cpu.d === 8 && gb.cpu.e === 13 && gb.cpu.h === 21 && gb.cpu.l === 34;
          if (isFibo) return { passed: true, details: `SameSuite LD B,B fibo pass at frame ${f}`, frames: f };
          return { passed: false, reason: `LD B,B non-fibo regs B=${gb.cpu.b} C=${gb.cpu.c}`, frames: f };
        }
      } catch {}
      gb.runFrame();
    }

    return { passed: false, reason: "no-trap — stub CPU, or test requires DMA timing not yet implemented", frames: maxFrames };
  },
};
