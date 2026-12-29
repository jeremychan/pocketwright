export class Serial {
  sb = 0; sc = 0;
  private out = "";
  // Timed transfer (SameBoy GB_serial_master_edge): the serial master
  // clock toggles on each falling edge of DIV bit 7 (every 256 T);
  // a bit shifts on every second edge, so 8 bits take ~4096 T with
  // phase set by the DIV counter alignment at transfer start.
  private masterClock = true;
  private prevDivBit7 = 1;
  private shiftCount = 0;
  private outByte = 0;
  irqSink: (() => void) | null = null;

  reset(): void {
    this.sb = 0; this.sc = 0; this.out = "";
    this.masterClock = true;
    this.prevDivBit7 = 1;
    this.shiftCount = 0;
  }
  read(addr: number): number { return addr === 0xff01 ? this.sb : this.sc; }
  write(addr: number, v: number): void {
    if (addr === 0xff01) this.sb = v;
    else {
      const wasTransferring = (this.sc & 0x81) === 0x81;
      this.sc = v;
      if (!wasTransferring && (v & 0x81) === 0x81) {
        this.outByte = this.sb;
        this.shiftCount = 0;
      }
    }
  }
  tick(divCounter: number): void {
    const bit7 = (divCounter >> 7) & 1;
    if (this.prevDivBit7 === 1 && bit7 === 0) {
      this.masterClock = !this.masterClock;
      if (!this.masterClock && (this.sc & 0x81) === 0x81) {
        this.shiftCount++;
        this.sb = ((this.sb << 1) | 1) & 0xff;
        if (this.shiftCount === 8) {
          this.shiftCount = 0;
          this.sc &= 0x7f;
          this.out += String.fromCharCode(this.outByte);
          this.irqSink?.();
        }
      }
    }
    this.prevDivBit7 = bit7;
  }
  getOutput(): string { return this.out; }
  serialize(): unknown { return { sb: this.sb, sc: this.sc, out: this.out }; }
  deserialize(s: any): void { this.sb = s.sb ?? 0; this.sc = s.sc ?? 0; this.out = s.out ?? ""; }
}
