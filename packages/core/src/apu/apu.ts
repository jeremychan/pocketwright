export class APU {
  private model: string;
  private regs = new Uint8Array(0x30);
  constructor(opts: { model: string }) { this.model = opts.model; }
  reset(): void { this.regs.fill(0); }
  tick(_cycles: number): void { /* frame sequencer 512Hz, envelopes, etc */ }
  read(addr: number): number { return this.regs[addr - 0xff10] ?? 0xff; }
  write(addr: number, v: number): void { this.regs[addr - 0xff10] = v; }
  serialize(): unknown { return { regs: Array.from(this.regs) }; }
  deserialize(s: any): void { if (s.regs) this.regs.set(s.regs); }
}
