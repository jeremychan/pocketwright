import type { SuiteRunner } from "../types.js";
import { GameBoy } from "../../gameboy.js";

/**
 * Mooneye runner — research from READMEs and GBEmulatorShootout docs.
 *
 * Mooneye tests use LD B,B (opcode 0x40 = 0x40) as a breakpoint.
 * When hit, registers encode result per Gekkio spec:
 *  - Success magic: B=3, C=5, D=8, E=13, H=21, L=34 (Fibonacci)
 *  - Failure: other patterns; commonly B=0x00 or B=0x01 with C failure code?
 *  - Some variants use infinite loop JR -2 (0x18 0xFE) at trap instead of LD B,B.
 *
 * Implementation:
 *  - Hook CPU step to detect 0x40 opcode execution or PC stalling.
 *  - Simplified: poll CPU.pc history and check if same PC repeated 10 times AND PC holds 0x18FE loop signature?
 *  - Inspect memory at PC: read byte pair to see 0x18 0xFE or opcode 0x40.
 *  - Check Fibonacci registers.
 *
 * Notes:
 *  - At scaffold CPU is stub returning 4 cycles and consuming NOP only, so we will never hit true traps.
 *  - Runner will return not-yet-integrated with details.
 */

function regsAreFibonacci(gb: GameBoy): boolean {
  return gb.cpu.b === 3 && gb.cpu.c === 5 && gb.cpu.d === 8 && gb.cpu.e === 13 && gb.cpu.h === 21 && gb.cpu.l === 34;
}

function looksLikeMooneyePassMem(gb: GameBoy): boolean {
  // Some docs say mem at 0xC000 etc; we just check fibo
  return regsAreFibonacci(gb);
}

export const mooneyeRunner: SuiteRunner = {
  name: "Mooneye",
  models: ["DMG", "CGB", "MGB", "SGB"],
  detect(romPath: string): boolean {
    const p = romPath.toLowerCase();
    return p.includes("mooneye") ||
           p.includes("/acceptance/") ||
           p.includes("add_sp_e_timing") ||
           p.includes("bits/mem_oam") ||
           p.includes("boot_div") ||
           p.includes("daa.gb") ||
           p.includes("ei_timing") ||
           p.includes("halt_") ||
           p.includes("intr_timing") ||
           p.includes("oam_dma") ||
           p.includes("ppu/") && p.includes("acceptance") ||
           p.includes("timer/");
  },

  async run(romBytes: Uint8Array, model, romPath: string) {
    const gb = new GameBoy({ model: model === "SGB" || model === "MGB" ? "DMG" : model as any });
    await gb.loadRom(romBytes);

    const maxFrames = 60;
    const pcHistory: number[] = [];
    let hitLdBB = false;
    let lastPc = gb.cpu.pc;

    for (let f = 0; f < maxFrames; f++) {
      // Check fibonacci before frame (trap may have been hit in previous frame's last step)
      if (regsAreFibonacci(gb)) {
        return { passed: true, details: `fibo regs detected before frame ${f} PC=0x${gb.cpu.pc.toString(16)}`, registers: { b: gb.cpu.b, c: gb.cpu.c, d: gb.cpu.d, e: gb.cpu.e, h: gb.cpu.h, l: gb.cpu.l, a: gb.cpu.a }, frames: f, cycles: gb.cyclesCount };
      }

      // Before frame, attempt to detect LD B,B by peeking opcode at PC via bus
      try {
        const opcode = gb.bus.read8(gb.cpu.pc);
        if (opcode === 0x40) { // LD B,B — magic breakpoint
          hitLdBB = true;
          // Allow one more step to set registers, then evaluate
          const regs = { b: gb.cpu.b, c: gb.cpu.c, d: gb.cpu.d, e: gb.cpu.e, h: gb.cpu.h, l: gb.cpu.l, a: gb.cpu.a };
          if (regsAreFibonacci(gb)) {
            return { passed: true, details: `LD B,B trap fibonacci pass ${JSON.stringify(regs)}`, registers: regs, frames: f, cycles: gb.cyclesCount };
          } else {
            return { passed: false, reason: `LD B,B trap with non-fibo regs ${JSON.stringify(regs)}`, registers: regs, frames: f };
          }
        }
      } catch {}

      gb.runFrame();

      // After frame, check fibo again (LD B,B may have been executed during frame and PC advanced to NOP)
      if (regsAreFibonacci(gb)) {
        return { passed: true, details: `fibo regs detected after frame ${f} PC=0x${gb.cpu.pc.toString(16)}`, registers: { b: gb.cpu.b, c: gb.cpu.c, d: gb.cpu.d, e: gb.cpu.e, h: gb.cpu.h, l: gb.cpu.l, a: gb.cpu.a }, frames: f, cycles: gb.cyclesCount };
      }

      // JR -2 infinite loop detection: opcode 0x18 0xFE at PC and PC not advancing
      try {
        const op = gb.bus.read8(gb.cpu.pc);
        const op2 = gb.bus.read8((gb.cpu.pc + 1) & 0xffff);
        if (op === 0x18 && op2 === 0xFE) {
          // infinite loop trap — evaluate regs
          if (looksLikeMooneyePassMem(gb)) {
            return { passed: true, details: `JR -2 loop with fibo regs at PC 0x${gb.cpu.pc.toString(16)}`, frames: f };
          } else {
            // Many Mooneye tests use JR -2 as success loop without fibo? spec says fibo still used.
            // We treat non-fibo as failure for now, but record.
            return { passed: false, reason: `JR -2 loop but regs not fibo: B=${gb.cpu.b} C=${gb.cpu.c} D=${gb.cpu.d} E=${gb.cpu.e} H=${gb.cpu.h} L=${gb.cpu.l}`, frames: f, registers: { b: gb.cpu.b, c: gb.cpu.c, d: gb.cpu.d, e: gb.cpu.e, h: gb.cpu.h, l: gb.cpu.l, a: gb.cpu.a } };
          }
        }
      } catch {}

      pcHistory.push(gb.cpu.pc);
      if (pcHistory.length > 16) pcHistory.shift();
      if (pcHistory.length >= 8 && pcHistory.every(pc => pc === lastPc)) {
        // stalled
      }
      lastPc = gb.cpu.pc;
    }

    // No trap hit — expected at scaffold where CPU only NOPs
    if (!hitLdBB) {
      return {
        passed: false,
        reason: "no-mooneye-trap-detected — CPU stub unlikely to reach LD B,B; expected at scaffold",
        details: `PC=0x${gb.cpu.pc.toString(16)} after ${maxFrames} frames; mooneye requires full CPU table + EI/HALT timing`,
        frames: maxFrames,
      };
    }
    return { passed: false, reason: "timeout", frames: maxFrames };
  }
};
