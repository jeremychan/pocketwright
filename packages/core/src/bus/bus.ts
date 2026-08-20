import { Serial } from "../serial/serial.js";

export class Bus {
  private cartridge: any;
  private ppu: any;
  private timer: any;
  private apu: any;
  private joypad: any;
  private model: string;
  private vram = new Uint8Array(0x4000); // 16KB max, CGB 2 banks
  private wram = new Uint8Array(0x8000);
  private hram = new Uint8Array(0x7f);
  private io = new Uint8Array(0x80);
  public readonly serial: Serial;

  constructor(opts: { cartridge: any; ppu: any; timer: any; apu: any; joypad: any; model: string; serial?: Serial }) {
    this.cartridge = opts.cartridge;
    this.ppu = opts.ppu;
    this.timer = opts.timer;
    this.apu = opts.apu;
    this.joypad = opts.joypad;
    this.model = opts.model;
    this.serial = opts.serial ?? new Serial();
  }

  reset(): void {
    this.vram.fill(0); this.wram.fill(0); this.hram.fill(0); this.io.fill(0);
    this.serial.reset();
  }

  read8(addr: number): number {
    if (addr < 0x8000) return this.cartridge.readRom(addr);
    if (addr < 0xa000) return this.ppu.readVram(addr - 0x8000);
    if (addr < 0xc000) return this.cartridge.readRam(addr);
    if (addr < 0xe000) return this.wram[addr - 0xc000];
    if (addr < 0xfe00) return this.wram[addr - 0xe000]; // echo
    if (addr < 0xfea0) return this.ppu.readOam(addr - 0xfe00);
    if (addr < 0xff00) return 0xff; // unusable
    if (addr < 0xff80) return this.readIo(addr);
    if (addr < 0xffff) return this.hram[addr - 0xff80];
    return this.io[0x4f] ?? 0; // IE
  }

  write8(addr: number, v: number): void {
    v &= 0xff;
    if (addr < 0x8000) { this.cartridge.writeRom(addr, v); return; }
    if (addr < 0xa000) { this.ppu.writeVram(addr - 0x8000, v); return; }
    if (addr < 0xc000) { this.cartridge.writeRam(addr, v); return; }
    if (addr < 0xe000) { this.wram[addr - 0xc000] = v; return; }
    if (addr < 0xfe00) { this.wram[addr - 0xe000] = v; return; }
    if (addr < 0xfea0) { this.ppu.writeOam(addr - 0xfe00, v); return; }
    if (addr < 0xff00) return;
    if (addr < 0xff80) { this.writeIo(addr, v); return; }
    if (addr < 0xffff) { this.hram[addr - 0xff80] = v; return; }
    this.io[0x4f] = v;
  }

  requestInterrupt(bit: number): void {
    const cur = this.io[0x0f] ?? 0x00;
    this.io[0x0f] = (cur | (1 << bit)) & 0xff;
  }

  private readIo(addr: number): number {
    switch (addr) {
      case 0xff00: return this.joypad.read();
      case 0xff01: case 0xff02: return this.serial.read(addr);
      case 0xff04: case 0xff05: case 0xff06: case 0xff07: return this.timer.read(addr);
      case 0xff0f: return ((this.io[addr - 0xff00] ?? 0x00) | 0xe0) & 0xff;
      default: {
        if (addr >= 0xff10 && addr <= 0xff3f) return this.apu.read(addr);
        if (addr >= 0xff40 && addr <= 0xff4b) return this.ppu.readReg(addr);
        if (addr === 0xff4f || addr === 0xff68 || addr === 0xff69 || addr === 0xff6a || addr === 0xff6b) return this.ppu.readReg(addr);
        return this.io[addr - 0xff00] ?? 0xff;
      }
    }
  }

  private writeIo(addr: number, v: number): void {
    switch (addr) {
      case 0xff00: this.joypad.write(v); break;
      case 0xff01: case 0xff02: this.serial.write(addr, v); break;
      case 0xff04: case 0xff05: case 0xff06: case 0xff07: this.timer.write(addr, v); break;
      case 0xff0f: this.io[addr - 0xff00] = v & 0x1f; break;
      case 0xff46: {
        // OAM DMA
        this.io[addr - 0xff00] = v;
        this.ppu.writeReg?.(addr, v);
        (this.ppu as any).startDma?.(v, { read8: (a:number)=> this.read8(a) });
        break;
      }
      default: {
        if (addr >= 0xff10 && addr <= 0xff3f) { this.apu.write(addr, v); break; }
        if (addr >= 0xff40 && addr <= 0xff4b) { this.ppu.writeReg(addr, v); break; }
        if (addr === 0xff4f || addr === 0xff68 || addr === 0xff69 || addr === 0xff6a || addr === 0xff6b) { this.ppu.writeReg(addr, v); break; }
        this.io[addr - 0xff00] = v;
      }
    }
  }

  getSerialOutput(): string {
    return this.serial.getOutput();
  }

  serialize(): unknown { return { vram: Array.from(this.vram), wram: Array.from(this.wram), hram: Array.from(this.hram), io: Array.from(this.io), serial: this.serial.serialize() }; }
  deserialize(s: any): void {
    if (s.vram) this.vram.set(s.vram);
    if (s.wram) this.wram.set(s.wram);
    if (s.hram) this.hram.set(s.hram);
    if (s.io) this.io.set(s.io);
    if (s.serial) this.serial.deserialize(s.serial);
  }
}
