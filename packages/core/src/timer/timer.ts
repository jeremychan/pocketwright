// DIV/TIMA/TMA/TAC — edge-accurate model needed for accuracy suites
export class Timer {
  div = 0xabcc; // 16-bit internal divider
  tima = 0; tma = 0; tac = 0;
  private prevAndResult = 0;
  private timaOverflowDelay = 0;
  private reloading = false;

  reset(): void { this.div = 0xabcc; this.tima = 0; this.tma = 0; this.tac = 0; this.prevAndResult = 0; this.timaOverflowDelay = 0; this.reloading = false; }

  tick(cycles: number): void {
    // Each machine cycle increments DIV's internal counter
    // Real HW: DIV increments every 1 M-cycle, TIMA depends on TAC bits
    for (let i = 0; i < cycles; i++) {
      this.div = (this.div + 1) & 0xffff;
      this.stepTimerEdge();
    }
  }

  private stepTimerEdge(): void {
    // Simplified — proper edge detection for TIMA increment is critical for Mooneye/Blargg
    const bitPos = [9, 3, 5, 7][this.tac & 0x03];
    const timerEnable = (this.tac & 0x04) !== 0;
    const divBit = (this.div >> bitPos) & 1;
    const andResult = (timerEnable ? divBit : 0) & 1;
    const fallingEdge = this.prevAndResult === 1 && andResult === 0;
    this.prevAndResult = andResult;
    if (fallingEdge) {
      if (this.tima === 0xff) {
        this.tima = 0;
        this.timaOverflowDelay = 4; // 4-cycle overflow delay quirk
      } else {
        this.tima = (this.tima + 1) & 0xff;
      }
    }
    if (this.timaOverflowDelay > 0) {
      this.timaOverflowDelay--;
      if (this.timaOverflowDelay === 0) {
        this.tima = this.tma;
        this.reloading = true;
        // Should request interrupt — bus will handle IF
      }
    }
  }

  read(addr: number): number {
    switch (addr) {
      case 0xff04: return (this.div >> 8) & 0xff;
      case 0xff05: return this.tima;
      case 0xff06: return this.tma;
      case 0xff07: return this.tac | 0xf8;
      default: return 0xff;
    }
  }

  write(addr: number, v: number): void {
    switch (addr) {
      case 0xff04: this.div = 0; this.prevAndResult = 0; break;
      case 0xff05: this.tima = v; this.timaOverflowDelay = 0; this.reloading = false; break;
      case 0xff06: this.tma = v; break;
      case 0xff07: this.tac = v & 0x07; break;
    }
  }

  serialize(): unknown { return { div: this.div, tima: this.tima, tma: this.tma, tac: this.tac }; }
  deserialize(s: any): void { this.div = s.div ?? 0; this.tima = s.tima ?? 0; this.tma = s.tma ?? 0; this.tac = s.tac ?? 0; }
}
