export class Timer {
  div = 0x0008;
  tima = 0;
  tma = 0;
  tac = 0;
  prevAndResult = 0;
  private reloadState = 0; // 0=RUN,1=RELOADING,2=RELOADED
  private reloadCounter = 0; // in T-cycles (4 = 1 M)
  private interruptPending = false;

  get timaOverflowDelay(): number { return this.reloadState === 1 ? this.reloadCounter : 0; }
  set timaOverflowDelay(v: number) {
    if (v > 0) { this.reloadState = 1; this.reloadCounter = v; }
    else { this.reloadState = 0; this.reloadCounter = 0; }
  }

  reset(): void {
    this.div = 0x0008; // SameBoy GB_set_internal_div_counter(gb,8) GB_set_internal_div_counter(gb,8)
    this.tima = 0; this.tma = 0; this.tac = 0;
    this.prevAndResult = 0;
    this.reloadState = 0; this.reloadCounter = 0;
    this.interruptPending = false;
  }

  tick(cycles: number): void {
    let remaining = cycles;
    while (remaining > 0) {
      const chunk = remaining >= 4 ? 4 : remaining;
      remaining -= chunk;

      if (this.reloadState !== 0) {
        this.reloadCounter -= chunk;
        if (this.reloadCounter <= 0) {
          if (this.reloadState === 1) {
            this.tima = this.tma & 0xff;
            this.reloadState = 2;
            this.reloadCounter = 4;
            this.interruptPending = true;
          } else if (this.reloadState === 2) {
            this.reloadState = 0;
            this.reloadCounter = 0;
          }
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
      const falling = oldAnd === 1 && newAnd === 0;
      this.prevAndResult = newAnd;

      if (falling && this.reloadState === 0) {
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
