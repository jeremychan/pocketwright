import { createFramebuffer } from "./framebuffer.js";
export class PPU {
  private fb = createFramebuffer();
  private model: string;
  private ly = 0;
  private mode = 0;
  private cyclesInLine = 0;
  private vram = new Uint8Array(0x4000);
  private oam = new Uint8Array(0xa0);
  private regs = new Uint8Array(0x0c);

  constructor(opts: { model: string }) { this.model = opts.model; }

  reset(): void { this.fb.fill(0); this.ly = 0; this.mode = 0; this.cyclesInLine = 0; this.vram.fill(0); this.oam.fill(0); this.regs.fill(0); }
  tick(cycles: number): void {
    // Simplified scanline timing: 456 dots per line, 154 lines per frame
    this.cyclesInLine += cycles;
    while (this.cyclesInLine >= 456) {
      this.cyclesInLine -= 456;
      this.ly = (this.ly + 1) % 154;
      if (this.ly === 144) {
        // VBlank — present frame (placeholder: fill with test pattern)
        // Real PPU will have rendered via FIFO/fetcher
      }
    }
  }
  framebuffer(): Uint8Array { return this.fb; }
  readVram(addr: number): number { return this.vram[addr & 0x3fff]; }
  writeVram(addr: number, v: number): void { this.vram[addr & 0x3fff] = v; }
  readOam(addr: number): number { return this.oam[addr] ?? 0xff; }
  writeOam(addr: number, v: number): void { this.oam[addr] = v; }
  readReg(addr: number): number {
    switch (addr) {
      case 0xff44: return this.ly;
      case 0xff40: return this.regs[0] ?? 0x91;
      default: return this.regs[addr - 0xff40] ?? 0xff;
    }
  }
  writeReg(addr: number, v: number): void { this.regs[addr - 0xff40] = v; }
  serialize(): unknown { return { ly: this.ly, mode: this.mode, cyclesInLine: this.cyclesInLine, regs: Array.from(this.regs) }; }
  deserialize(s: any): void { this.ly = s.ly ?? 0; this.mode = s.mode ?? 0; this.cyclesInLine = s.cyclesInLine ?? 0; if (s.regs) this.regs.set(s.regs); }
}
