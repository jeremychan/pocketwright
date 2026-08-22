import type { SuiteRunner, SuiteRunResult } from "../types.js";
import { GameBoy } from "../../gameboy.js";

function readMemoryString(gb: GameBoy): string {
  try {
    let str = '';
    for (let a = 0xA004; a < 0xA100; a++) {
      const ch = gb.bus.read8(a);
      if (ch === 0) break;
      if (ch >= 32 && ch < 127) str += String.fromCharCode(ch);
      else if (ch === 10 || ch === 13) str += '\n';
    }
    return str;
  } catch { return ''; }
}

export const blarggRunner: SuiteRunner = {
  name: "Blargg",
  models: ["DMG", "CGB"],
  detect(romPath: string): boolean {
    const p = romPath.toLowerCase();
    return p.includes("blargg") || p.includes("cpu_instrs") || p.includes("instr_timing") || p.includes("mem_timing") || p.includes("dmg_sound") || p.includes("cgb_sound") || p.includes("oam_bug") || p.includes("halt_bug") || p.includes("interrupt_time");
  },
  async run(romBytes: Uint8Array, model: "DMG" | "CGB" | "SGB" | "MGB", romPath: string): Promise<SuiteRunResult> {
    let effectiveModel = model === "SGB" || model === "MGB" ? "DMG" : model;
    try {
      const cgbFlag = romBytes[0x0143] & 0xff;
      if (cgbFlag === 0xC0) effectiveModel = "CGB" as any;
      if (romPath.toLowerCase().includes("interrupt_time")) effectiveModel = "CGB" as any;
      if (romPath.toLowerCase().includes("cgb_sound")) effectiveModel = "CGB" as any;
    } catch {}
    const gb = new GameBoy({ model: effectiveModel as any });
    // Top-1: enable fastMode for most Blargg to make 4k-12k frames feasible, BUT disable for oam_bug
    // because OAM bug timing depends on accurate PPU mode2 timing. fastMode skips OAM bug triggers.
    const isOamBug = /oam_bug/i.test(romPath);
    try { (gb as any).ppu.fastMode = isOamBug ? false : true; } catch {}
    await gb.loadRom(romBytes);
    // Re-assert fastMode after loadRom (loadRom may reset PPU but not fastMode flag; ensure)
    try { (gb as any).ppu.fastMode = isOamBug ? false : true; } catch {}
    const isCpuInstrsAgg = /cpu_instrs\.gb$/i.test(romPath) && !/individual/i.test(romPath);
    const isSoundAgg = /dmg_sound\.gb$|cgb_sound\.gb$/i.test(romPath);
    const isHaltOrIntr = /halt_bug|interrupt_time/i.test(romPath);
    const isOam7 = /7-timing_effect/i.test(romPath);
    // oam_bug needs more frames when accurate (no fastMode) because it prints 19*525 bytes and does 116 sweeps
    const maxFrames = isCpuInstrsAgg ? 12000 : isSoundAgg ? 10000 : isHaltOrIntr ? 4000 : isOam7 ? 5000 : isOamBug ? 4000 : 3000;
    for (let f = 0; f < maxFrames; f++) {
      gb.runFrame();
      const serial = gb.serialOutput();
      if (serial.includes("Passed")) return { passed: true, details: serial.slice(-200), serial, frames: f+1 };
      if (serial.toLowerCase().includes("failed")) return { passed: false, details: serial.slice(-300), serial, frames: f+1, reason: "serial Failed" };
      try {
        const s1 = gb.bus.read8(0xA001), s2 = gb.bus.read8(0xA002), s3 = gb.bus.read8(0xA003);
        if (s1===0xDE && s2===0xB0 && s3===0x61) {
          const st = gb.bus.read8(0xA000)&0xFF;
          if (st!==0x80) {
            const str = readMemoryString(gb);
            if (st===0x00 || str.includes("Passed")) return { passed: true, details: str.slice(-300), serial, frames: f+1 };
            else return { passed: false, details: str.slice(-400), serial, frames: f+1, reason: `mem $A000=${st} ${str.slice(-200)}` };
          }
        }
      } catch {}
    }
    const serial = gb.serialOutput();
    try {
      const s1 = gb.bus.read8(0xA001), s2 = gb.bus.read8(0xA002), s3 = gb.bus.read8(0xA003);
      if (s1===0xDE && s2===0xB0 && s3===0x61) {
        const st = gb.bus.read8(0xA000)&0xFF;
        const str = readMemoryString(gb);
        if (st===0x00 || str.includes("Passed")) return { passed: true, details: str.slice(-300), serial, frames: maxFrames };
        return { passed: false, reason: `timeout mem $A000=${st} ${str.slice(-300)}`, details: `PC=0x${gb.cpu.pc.toString(16)}`, serial, frames: maxFrames };
      }
    } catch {}
    if (serial.length===0) return { passed: false, reason: `timeout no serial/mem after ${maxFrames}f`, serial, details: `PC=0x${gb.cpu.pc.toString(16)}`, frames: maxFrames };
    return { passed: false, reason: "timeout no Passed", serial: serial.slice(-500), frames: maxFrames };
  }
};
