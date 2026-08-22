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

    const maxSteps = 10_000_000; // ~10M instructions, enough for Mooneye (60 frames ~ 1M cycles)
    let steps = 0;
    let lastPc = gb.cpu.pc;
    let samePcCount = 0;

    for (let s = 0; s < maxSteps; s++) {
      // Check fibonacci before step (in case we are already in success loop)
      if (regsAreFibonacci(gb)) {
        // Verify we are in JR -2 loop or LD B,B trap
        try {
          const op = gb.bus.read8(gb.cpu.pc);
          const op2 = gb.bus.read8((gb.cpu.pc + 1) & 0xffff);
          if (op === 0x18 && op2 === 0xFE) {
            return { passed: true, details: `fibo regs in JR -2 loop PC=0x${gb.cpu.pc.toString(16)} steps=${steps}`, frames: Math.floor(steps / 10000), cycles: gb.cyclesCount };
          }
          if (op === 0x40) {
            return { passed: true, details: `fibo regs at LD B,B PC=0x${gb.cpu.pc.toString(16)} steps=${steps}`, registers: { b: gb.cpu.b, c: gb.cpu.c, d: gb.cpu.d, e: gb.cpu.e, h: gb.cpu.h, l: gb.cpu.l, a: gb.cpu.a } as any, frames: Math.floor(steps / 10000), cycles: gb.cyclesCount };
          }
        } catch {}
        // If fibonacci but not at trap, still consider pass if we have been looping
        if (samePcCount > 10) {
          return { passed: true, details: `fibo regs detected PC=0x${gb.cpu.pc.toString(16)} steps=${steps} stalled`, registers: { b: gb.cpu.b, c: gb.cpu.c, d: gb.cpu.d, e: gb.cpu.e, h: gb.cpu.h, l: gb.cpu.l, a: gb.cpu.a } as any, frames: Math.floor(steps / 10000), cycles: gb.cyclesCount };
        }
      }

      // Peek next opcode to detect LD B,B trap execution
      let nextOpcode = -1;
      try {
        nextOpcode = gb.bus.read8(gb.cpu.pc);
      } catch {}

      // Detect JR -2 infinite loop (0x18 0xFE) — common Mooneye success/failure trap
      try {
        const op = gb.bus.read8(gb.cpu.pc);
        const op2 = gb.bus.read8((gb.cpu.pc + 1) & 0xffff);
        if (op === 0x18 && op2 === 0xFE) {
          if (regsAreFibonacci(gb)) {
            return { passed: true, details: `JR -2 loop with fibo regs PC=0x${gb.cpu.pc.toString(16)} steps=${steps}`, frames: Math.floor(steps / 10000), cycles: gb.cyclesCount };
          } else {
            // Failure trap — B=0x42 etc.
            const regs: Record<string, number> = { b: gb.cpu.b, c: gb.cpu.c, d: gb.cpu.d, e: gb.cpu.e, h: gb.cpu.h, l: gb.cpu.l, a: gb.cpu.a };
            // If B=0x42 it's failure, else maybe still failure with custom regs (like hblank)
            if (gb.cpu.b === 0x42) {
              return { passed: false, reason: `JR -2 loop failure B=0x42 regs=${JSON.stringify(regs)}`, registers: regs as any, frames: Math.floor(steps / 10000) };
            }
            // For hblank_ly_scx and others, failure regs are LY and SCX, not 0x42, but still in JR loop? Actually they use quit_failure_dump which also ends in JR -2 with B=0x42.
            // So any JR -2 without fibo is failure.
            return { passed: false, reason: `JR -2 loop non-fibo B=${gb.cpu.b} C=${gb.cpu.c} D=${gb.cpu.d} E=${gb.cpu.e} H=${gb.cpu.h} L=${gb.cpu.l}`, registers: regs as any, frames: Math.floor(steps / 10000) };
          }
        }
      } catch {}

      // If next opcode is LD B,B (0x40), we are about to execute breakpoint.
      // To avoid false positives from CB prefix (CB 40 = BIT 0,B), check that previous byte wasn't CB.
      // We can check if current PC is at a valid instruction boundary by ensuring we are not in middle of CB.
      // Simple heuristic: if nextOpcode==0x40, check if we are in CB mode by looking at CPU's last opcode? For now, check bus at PC-1 !=0xCB.
      if (nextOpcode === 0x40) {
        let prevIsCB = false;
        try {
          const prev = gb.bus.read8((gb.cpu.pc - 1) & 0xffff);
          // If previous byte was 0xCB and current PC is second byte of CB instruction, then this 0x40 is not LD B,B but BIT 0,B second byte.
          // However PC should never point to second byte of CB if CPU is instruction-aligned, unless we are in middle of execution (which we aren't).
          // So this check is conservative: if prev byte is CB, we might still be at instruction boundary (previous instruction was CB xx, now at next instruction 0x40 is valid LD B,B).
          // To disambiguate, we need to know if previous instruction was CB. We can approximate by checking if PC-1's instruction was CB.
          // For now, only skip if we have just executed CB (i.e., lastPc was CB prefix). We track lastPc.
          // If lastPc+1 == pc and bus at lastPc was 0xCB, then current 0x40 is second byte of CB, not LD B,B.
          if (lastPc === ((gb.cpu.pc - 1) & 0xffff)) {
            try {
              const lastOp = gb.bus.read8(lastPc);
              if (lastOp === 0xCB) prevIsCB = true;
            } catch {}
          }
        } catch {}
        if (!prevIsCB) {
          // This is a real LD B,B breakpoint
          const regs: Record<string, number> = { b: gb.cpu.b, c: gb.cpu.c, d: gb.cpu.d, e: gb.cpu.e, h: gb.cpu.h, l: gb.cpu.l, a: gb.cpu.a };
          if (regsAreFibonacci(gb)) {
            return { passed: true, details: `LD B,B trap fibonacci PC=0x${gb.cpu.pc.toString(16)} steps=${steps}`, registers: regs as any, frames: Math.floor(steps / 10000), cycles: gb.cyclesCount };
          } else {
            // Failure — could be 0x42 or custom (hblank etc.)
            if (gb.cpu.b === 0x42) {
              return { passed: false, reason: `LD B,B trap failure B=0x42 regs=${JSON.stringify(regs)} PC=0x${gb.cpu.pc.toString(16)}`, registers: regs as any, frames: Math.floor(steps / 10000) };
            }
            // If B is not 0x42 and not fibo, it could be intermediate breakpoint (like in test's own code using LD B,B as NOP? Unlikely).
            // We will not return yet, but continue and let CPU execute it (LD B,B is NOP), then continue.
            // So we don't return here for non-0x42 non-fibo, we just note and continue.
          }
        }
      }

      // Step CPU one instruction (M-cycles)
      const prevPc = gb.cpu.pc;
      try {
        gb.cpu.step();
        steps++;
      } catch (e) {
        return { passed: false, reason: `CPU step exception PC=0x${prevPc.toString(16)} ${e}`, frames: Math.floor(steps / 10000) };
      }

      // Detect stalled PC (infinite loop without JR -2, e.g., JP $)
      // HALT keeps PC same but is not a stall — it waits for interrupt (e.g., VBlank). Don't count HALT as stall.
      const isHalted = (gb.cpu as any).halted;
      if (gb.cpu.pc === prevPc && !isHalted) {
        samePcCount++;
        if (samePcCount > 100) {
          // Stalled, check fibo
          if (regsAreFibonacci(gb)) {
            return { passed: true, details: `stalled PC fibo PC=0x${gb.cpu.pc.toString(16)} steps=${steps}`, frames: Math.floor(steps / 10000) };
          } else {
            return { passed: false, reason: `stalled PC non-fibo B=${gb.cpu.b} C=${gb.cpu.c} PC=0x${gb.cpu.pc.toString(16)} steps=${steps}`, registers: { b: gb.cpu.b, c: gb.cpu.c, d: gb.cpu.d, e: gb.cpu.e, h: gb.cpu.h, l: gb.cpu.l } as any, frames: Math.floor(steps / 10000) };
          }
        }
      } else if (gb.cpu.pc !== prevPc) {
        samePcCount = 0;
      } else {
        // PC same but halted — reset stall counter, but allow long HALT waits (e.g., VBlank)
        samePcCount = 0;
      }
      lastPc = prevPc;

      // Safety: if too many steps, break to avoid infinite loop
      if (steps % 100000 === 0) {
        // Check timeout for tests that never trap (like scaffold)
        if (steps > 5000000) {
          return { passed: false, reason: `timeout after ${steps} steps PC=0x${gb.cpu.pc.toString(16)} B=${gb.cpu.b} C=${gb.cpu.c}`, frames: Math.floor(steps / 10000) };
        }
      }
    }

    return { passed: false, reason: `timeout after ${maxSteps} steps PC=0x${gb.cpu.pc.toString(16)}`, frames: Math.floor(maxSteps / 10000) };
  }
};
