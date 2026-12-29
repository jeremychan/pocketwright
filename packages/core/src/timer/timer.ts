export class Timer {
  div = 0xabcc; // DMG post-boot DIV counter
  tima = 0;
  tma = 0;
  tac = 0;
  prevAndResult = 0;
  // When wired (by Bus), the timer interrupt sets IF at the moment
  // the overflow reload completes, mid-instruction, so a later bus
  // access in the same instruction already sees the IF bit (as in
  // SameBoy). Without a sink the interrupt is latched for
  // popInterrupt() instead (unit tests).
  irqSink: (() => void) | null = null;
  private reloadState = 0;
  // STOP entry holds the DIV counter at 0 for 4T when IME=0
  // (SameBoy enter_stop_mode sets div_cycles = -4, emulating the
  // CPU-side DIV-reset signal being held). Ticks consume the
  // hold before the counter resumes incrementing.
  private divHold = 0;
  holdDiv(cycles: number): void { this.divHold = cycles; }
  private reloadCounter = 0;
  private interruptPending = false;

  get timaOverflowDelay(): number { return this.reloadState === 1 ? this.reloadCounter : 0; }
  set timaOverflowDelay(v: number) {
    if (v > 0) { this.reloadState = 1; this.reloadCounter = v; }
    else { this.reloadState = 0; this.reloadCounter = 0; }
  }

  reset(divCounter = 0xabcc): void {
    this.div = divCounter; // post-boot DIV counter (DMG $ABCC, CGB DMG-compat $2678)
    this.tima = 0; this.tma = 0; this.tac = 0;
    this.prevAndResult = 0;
    this.reloadState = 0; this.reloadCounter = 0;
    this.interruptPending = false;
    this.divHold = 0;
  }

  tick(cycles: number): void {
    if (this.divHold > 0) {
      const held = Math.min(this.divHold, cycles);
      this.divHold -= held;
      cycles -= held;
      if (cycles <= 0) return;
    }
    // Fast path for large cycles when in normal RUN state
    let remaining = cycles;
    while (remaining > 0) {
      if (this.reloadState !== 0) {
        const chunk = remaining >= 4 ? 4 : remaining;
        remaining -= chunk;
        this.reloadCounter -= chunk;
        if (this.reloadCounter <= 0) {
          if (this.reloadState === 1) {
            this.tima = this.tma & 0xff;
            this.reloadState = 2;
            this.reloadCounter = 4;
            if (this.irqSink) this.irqSink();
            else this.interruptPending = true;
          } else if (this.reloadState === 2) {
            this.reloadState = 0;
            this.reloadCounter = 0;
          }
        }
        const oldDiv = this.div;
        this.div = (this.div + chunk) & 0xffff;
        const bitPos = [9, 3, 5, 7][this.tac & 0x03];
        const enable = (this.tac & 0x04) !== 0;
        const oldDivBit = (oldDiv >> bitPos) & 1;
        const newDivBit = (this.div >> bitPos) & 1;
        const oldAnd = enable ? oldDivBit : 0;
        const newAnd = enable ? newDivBit : 0;
        this.prevAndResult = newAnd;
        if (enable && oldAnd===1 && newAnd===0 && this.reloadState===0) {
          if (this.tima === 0xff) {
            this.tima = 0;
            this.reloadState = 1;
            this.reloadCounter = 4;
          } else {
            this.tima = (this.tima + 1) & 0xff;
          }
        }
        continue;
      }

      // Normal RUN state — try bulk
      const enable = (this.tac & 0x04) !== 0;
      if (!enable) {
        // No TIMA inc, just DIV
        this.div = (this.div + remaining) & 0xffff;
        this.prevAndResult = 0;
        return;
      }

      const bitPos = [9, 3, 5, 7][this.tac & 0x03];
      const period = 1 << (bitPos + 1); // 2^(b+1) T-cycles per falling edge
      const oldDiv = this.div;
      // If remaining is large, compute falling edges in bulk
      if (remaining >= period) {
        // Count falling edges
        const start = oldDiv;
        const end = oldDiv + remaining;
        // Falling edge occurs when (div % period) == period-1
        // Count numbers N in [start, end) where N % period == period-1
        const firstEdge = start + ((period - 1 - (start % period) + period) % period);
        let edgeCount = 0;
        if (firstEdge < end) {
          edgeCount = 1 + Math.floor((end - 1 - firstEdge) / period);
        }
        // Handle TIMA increments for edgeCount, but watch for overflow
        if (edgeCount > 0) {
          // If TIMA will overflow during these edges, we need to switch to slow path for overflow handling
          // TIMA overflow when tima==0xFF and edge occurs
          if (this.tima + edgeCount <= 0xFF) {
            // No overflow in this bulk
            this.tima = (this.tima + edgeCount) & 0xff;
            this.div = (this.div + remaining) & 0xffff;
            // Compute final prevAndResult (bit value after increment)
            const newDivBit = (this.div >> bitPos) & 1;
            this.prevAndResult = enable ? newDivBit : 0;
            return;
          } else {
            // Overflow will happen — handle up to overflow in bulk, then slow path for rest
            const edgesUntilOverflow = 0xFF - this.tima + 1; // edges to cause overflow (including the one that makes it 0)
            // Find DIV value at which overflow edge occurs
            // We need to find the DIV of the edgesUntilOverflow-th falling edge
            const overflowEdgeDiv = firstEdge + (edgesUntilOverflow - 1) * period;
            const cyclesUntilOverflow = overflowEdgeDiv - start + 1; // +1 because edge occurs on increment to overflowEdgeDiv+1
            // Actually edge occurs when DIV increments from period-1 to 0 mod period
            // If start = oldDiv, edge at firstEdge is when DIV goes from firstEdge to firstEdge+1
            // So cycles until overflow edge = (firstEdge - start + 1) + (edgesUntilOverflow-1)*period
            const cyc = (firstEdge - start + 1) + (edgesUntilOverflow - 1) * period;
            // Advance to that point
            this.tima = 0; // will overflow to 0 and enter reload
            this.reloadState = 1;
            this.reloadCounter = 4;
            this.div = (this.div + cyc) & 0xffff;
            const newDivBit = (this.div >> bitPos) & 1;
            this.prevAndResult = newDivBit;
            remaining -= cyc;
            continue; // now reloadState !=0, will be handled in small-step above
          }
        } else {
          // No edges in this bulk
          this.div = (this.div + remaining) & 0xffff;
          const newDivBit = (this.div >> bitPos) & 1;
          this.prevAndResult = newDivBit;
          return;
        }
      }

      // Small remaining (< period) — do per-4 chunk for simplicity but still try to chunk to next edge
      const chunk = remaining >= 4 ? 4 : remaining;
      remaining -= chunk;
      const oldD = this.div;
      this.div = (this.div + chunk) & 0xffff;
      const oldDivBit = (oldD >> bitPos) & 1;
      const newDivBit = (this.div >> bitPos) & 1;
      const oldAnd = enable ? oldDivBit : 0;
      const newAnd = enable ? newDivBit : 0;
      this.prevAndResult = newAnd;
      if (oldAnd===1 && newAnd===0 && this.reloadState===0) {
        if (this.tima === 0xff) {
          this.tima = 0;
          this.reloadState = 1;
          this.reloadCounter = 4;
        } else {
          this.tima = (this.tima + 1) & 0xff;
        }
      }
    }
  }

  popInterrupt(): boolean {
    if (this.interruptPending) { this.interruptPending = false; return true; }
    return false;
  }
  hasInterrupt(): boolean { return this.interruptPending; }

  read(addr: number): number {
    switch (addr) {
      case 0xff04: return (this.div >> 8) & 0xff;
      case 0xff05:
        if (this.reloadState === 1) return 0;
        return this.tima & 0xff;
      case 0xff06: return this.tma & 0xff;
      case 0xff07: return (this.tac & 0x07) | 0xf8;
      default: return 0xff;
    }
  }

  write(addr: number, v: number): void {
    v &= 0xff;
    switch (addr) {
      case 0xff04: {
        const bitPos = [9,3,5,7][this.tac & 0x03];
        const enable = (this.tac & 0x04) !== 0;
        const oldDivBit = (this.div >> bitPos) & 1;
        const oldAnd = enable ? oldDivBit : 0;
        this.div = 0;
        const newAnd = 0;
        if (oldAnd === 1 && newAnd === 0 && this.reloadState === 0) {
          if (this.tima === 0xff) {
            this.tima = 0;
            this.reloadState = 1;
            this.reloadCounter = 4;
          } else {
            this.tima = (this.tima + 1) & 0xff;
          }
        }
        this.prevAndResult = newAnd;
        break;
      }
      case 0xff05: {
        if (this.reloadState === 1) {
          this.tima = v;
          this.reloadState = 0;
          this.reloadCounter = 0;
          this.interruptPending = false;
          break;
        }
        if (this.reloadState === 2) break;
        this.tima = v;
        break;
      }
      case 0xff06: {
        this.tma = v;
        if (this.reloadState !== 0) this.tima = v;
        break;
      }
      case 0xff07: {
        const bitPosOld = [9,3,5,7][this.tac & 0x03];
        const enableOld = (this.tac & 0x04) !== 0;
        const oldDivBit = (this.div >> bitPosOld) & 1;
        const oldAnd = enableOld ? oldDivBit : 0;
        this.tac = v & 0x07;
        const bitPosNew = [9,3,5,7][this.tac & 0x03];
        const enableNew = (this.tac & 0x04) !== 0;
        const newDivBit = (this.div >> bitPosNew) & 1;
        const newAnd = enableNew ? newDivBit : 0;
        if (oldAnd === 1 && newAnd === 0 && this.reloadState === 0) {
          if (this.tima === 0xff) {
            this.tima = 0;
            this.reloadState = 1;
            this.reloadCounter = 4;
          } else {
            this.tima = (this.tima + 1) & 0xff;
          }
        }
        this.prevAndResult = newAnd;
        break;
      }
    }
  }

  serialize() { return {div:this.div,tima:this.tima,tma:this.tma,tac:this.tac,prevAndResult:this.prevAndResult,reloadState:this.reloadState,reloadCounter:this.reloadCounter,interruptPending:this.interruptPending}; }
  deserialize(s:any){
    this.div=s.div??0; this.tima=s.tima??0; this.tma=s.tma??0; this.tac=s.tac??0;
    this.prevAndResult=s.prevAndResult??0; this.reloadState=s.reloadState??0; this.reloadCounter=s.reloadCounter??0; this.interruptPending=!!s.interruptPending;
  }
}
