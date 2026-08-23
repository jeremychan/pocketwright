export class Serial {
  sb = 0; sc = 0;
  private out = "";
  reset(): void { this.sb = 0; this.sc = 0; this.out = ""; }
  read(addr: number): number { return addr === 0xff01 ? this.sb : this.sc; }
  write(addr: number, v: number): void {
    if (addr === 0xff01) this.sb = v;
    else {
      this.sc = v;
      if ((v & 0x80) !== 0 && (v & 0x01) !== 0) {
        // Transfer start with internal clock (0x81) — instant for test harness
        this.out += String.fromCharCode(this.sb);
        this.sb = 0xff;
        // Clear transfer flag so SerialSendByte loop exits
        this.sc = v & 0x7f;
      }
    }
  }
  getOutput(): string { return this.out; }
  serialize(): unknown { return { sb: this.sb, sc: this.sc, out: this.out }; }
  deserialize(s: any): void { this.sb = s.sb ?? 0; this.sc = s.sc ?? 0; this.out = s.out ?? ""; }
}
