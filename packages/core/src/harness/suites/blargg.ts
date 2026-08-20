import type { SuiteRunner, SuiteRunResult } from "../types.js";
import { GameBoy } from "../../gameboy.js";

/**
 * Blargg runner — serial 0xFF01/0xFF02 capture.
 *
 * Classic Blargg tests (cpu_instrs 01-11, instr_timing, mem_timing, dmg_sound, cgb_sound)
 * emit human-readable strings via serial: "01-special\n\nPassed" or "Failed".
 *
 * Heuristic:
 *  - Run up to N frames (default 600 ~10s emulated)
 *  - Every frame, check bus.serial.getOutput()
 *  - If contains "Passed" => pass; "Failed" => fail with snippet
 *  - Also check rA? Some Blargg variants set rA=0 on success? We primary use serial.
 *  - If timeout with no serial, mark as fail (cpu not yet fully implemented -> expected at scaffold)
 *  - If no output but PC hits infinite loop 0x18FE (JR -2), check registers for pass patterns.
 */

function cpuIsLooping(gb: GameBoy, history: number[]): boolean {
  if (history.length < 8) return false;
  const last = history[history.length - 1];
  return history.slice(-6).every(pc => pc === last);
}

export const blarggRunner: SuiteRunner = {
  name: "Blargg",
  models: ["DMG", "CGB"],
  detect(romPath: string): boolean {
    const p = romPath.toLowerCase();
    return p.includes("blargg") ||
           p.includes("cpu_instrs") ||
           p.includes("instr_timing") ||
           p.includes("mem_timing") ||
           p.includes("dmg_sound") ||
           p.includes("cgb_sound") ||
           p.includes("oam_bug") ||
           p.includes("halt_bug") ||
           p.includes("interrupt_time");
  },

  async run(romBytes: Uint8Array, model: "DMG" | "CGB" | "SGB" | "MGB", romPath: string): Promise<SuiteRunResult> {
    const gb = new GameBoy({ model: model === "SGB" || model === "MGB" ? "DMG" : model as any });
    await gb.loadRom(romBytes);

    const maxFrames = 1200; // ~10 sec emulated (70224 cycles/frame ~2-13s on HW), cpu_instrs 01 needs ~139, 10/11 need >1000
    const pcHistory: number[] = [];
    let lastSerialLen = 0;

    for (let f = 0; f < maxFrames; f++) {
      gb.runFrame();

      // Serial check
      const serial = gb.serialOutput();
      if (serial.length > lastSerialLen) lastSerialLen = serial.length;
      if (serial.includes("Passed")) {
        return { passed: true, details: serial.slice(-200), serial, frames: f + 1, cycles: gb.cyclesCount, registers: { a: gb.cpu.a, b: gb.cpu.b, c: gb.cpu.c } };
      }
      if (serial.toLowerCase().includes("failed")) {
        return { passed: false, details: serial.slice(-300), serial, frames: f + 1, reason: "serial reported Failed" };
      }

      // PC loop detection for early exit
      pcHistory.push(gb.cpu.pc);
      if (pcHistory.length > 20) pcHistory.shift();
      // If we are in JR -2 loop and serial has content, evaluate
      if (cpuIsLooping(gb, pcHistory) && f > 30) {
        // Some Blargg tests loop infinitely after printing; re-check serial
        if (serial.length > 0) {
          if (serial.includes("Passed")) return { passed: true, serial, frames: f };
          // No Passed but looped -> treat as pending fail; give more frames for serial maybe
        }
        // Heuristic: If A == something? Blargg mem_timing uses rA to indicate?
        // Don't abort early unless we saw serial.
      }
    }

    const serial = gb.serialOutput();
    if (serial.length === 0) {
      return {
        passed: false,
        reason: "no-serial-output — CPU stub not yet executing test (expected at scaffold)",
        serial,
        details: `PC=0x${gb.cpu.pc.toString(16)} A=0x${gb.cpu.a.toString(16)} after ${maxFrames} frames; run dmg-acid2/blargg requires full CPU table`,
        frames: maxFrames,
        cycles: gb.cyclesCount,
      };
    }
    // Partial output but no Passed
    return { passed: false, reason: "timeout without Passed in serial", serial: serial.slice(-500), frames: maxFrames };
  }
};
