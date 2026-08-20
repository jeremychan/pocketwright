export class Cartridge {
  private rom = new Uint8Array(0x8000);
  private ram = new Uint8Array(0x20000);
  private mbcType = 0;
  private romBanks = 2;
  private ramSize = 0;
  private romBank = 1;
  private ramBank = 0;
  private ramEnable = false;
  private bankingMode = 0;

  load(rom: Uint8Array): void {
    this.rom = rom.slice();
    this.romBanks = Math.max(2, Math.pow(2, Math.ceil(Math.log2(rom.length / 0x4000))));
    const type = rom[0x0147];
    this.mbcType = type;
    const ramCode = rom[0x0149];
    this.ramSize = [0, 1, 1, 4, 16, 8][ramCode] ?? 0; // banks of 8KB
  }

  readRom(addr: number): number {
    if (addr < 0x4000) return this.rom[addr] ?? 0xff;
    const bank = this.romBank % this.romBanks;
    const offset = bank * 0x4000 + (addr - 0x4000);
    return this.rom[offset] ?? 0xff;
  }

  writeRom(addr: number, v: number): void {
    // MBC1/MBC5 simplified — real impl needs full banking logic
    if (this.mbcType === 0) return;
    if (addr < 0x2000) { this.ramEnable = (v & 0x0f) === 0x0a; return; }
    if (addr < 0x4000) {
      let bank = v & 0x7f;
      if (bank === 0) bank = 1;
      this.romBank = bank;
      return;
    }
    if (addr < 0x6000) { this.ramBank = v & 0x03; return; }
    if (addr < 0x8000) { this.bankingMode = v & 0x01; return; }
  }

  readRam(addr: number): number {
    if (!this.ramEnable) return 0xff;
    if (this.ramSize === 0) return 0xff;
    const offset = this.ramBank * 0x2000 + (addr - 0xa000);
    return this.ram[offset] ?? 0xff;
  }

  writeRam(addr: number, v: number): void {
    if (!this.ramEnable) return;
    const offset = this.ramBank * 0x2000 + (addr - 0xa000);
    this.ram[offset] = v;
  }

  serialize(): unknown { return { romBank: this.romBank, ramBank: this.ramBank, ramEnable: this.ramEnable, bankingMode: this.bankingMode, ram: Array.from(this.ram.slice(0, 0x2000)) }; }
  deserialize(s: any): void { this.romBank = s.romBank ?? 1; this.ramBank = s.ramBank ?? 0; this.ramEnable = s.ramEnable ?? false; this.bankingMode = s.bankingMode ?? 0; if (s.ram) this.ram.set(s.ram); }
}
