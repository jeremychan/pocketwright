export class CPU {
  pc = 0x0100;
  sp = 0xfffe;
  a = 0; b = 0; c = 0; d = 0; e = 0; h = 0; l = 0;
  f = 0; // flags Z N H C in bits 7-4
  ime = false;
  halted = false;
  stopped = false;
  private eiDelay = 0;
  private bus: any;
  private model: string;

  constructor(opts: { bus: any; model: string }) {
    this.bus = opts.bus;
    this.model = opts.model;
  }

  reset(): void {
    this.pc = 0x0100;
    this.sp = 0xfffe;
    this.a = this.model === "CGB" ? 0x11 : 0x01;
    this.f = 0xb0;
    this.b = 0x00; this.c = 0x13;
    this.d = 0x00; this.e = 0xd8;
    this.h = 0x01; this.l = 0x4d;
    this.ime = false;
    this.halted = false;
    this.eiDelay = 0;
  }

  serialize(): unknown { return { pc: this.pc, sp: this.sp, a: this.a, f: this.f, b: this.b, c: this.c, d: this.d, e: this.e, h: this.h, l: this.l, ime: this.ime, halted: this.halted, eiDelay: this.eiDelay }; }
  deserialize(s: any): void { Object.assign(this, s); }

  step(): number {
    // TODO: full LR35902 implementation — timing, flags, HALT bug, EI delay, interrupts
    // For now: fetch-decode stub returning 4 T-cycles to keep frame loop alive
    if (this.halted) {
      // Still tick timer/PPU while halted
      return 4;
    }
    const opcode = this.bus.read8(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    // Minimal NOP handling
    if (opcode === 0x00) return 4;
    // Placeholder: unknown opcode still consumes time — will be replaced
    return 4;
  }
}
