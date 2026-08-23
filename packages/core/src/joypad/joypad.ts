export class Joypad {
  private buttons = 0xff;
  private state = { a: false, b: false, select: false, start: false, right: false, left: false, up: false, down: false };
  private selectMask = 0x30;

  // SGB multiplayer
  private sgbPlayerCount = 1;
  private sgbCurrentPlayer = 0;
  private sgbPacketBits: number[] = [];
  private sgbPacketBytes: number[] = [];
  private sgbBitCount = 0;
  private sgbByteCount = 0;
  private sgbReceiving = false;
  private sgbReadyPulse = false;
  private sgbReadyWrite = false;
  private sgbReadyStop = false;
  private sgbCommand: number[] = [];
  private sgbCommandWriteIndex = 0;
  private sgbOldJoyp = 0x30;

  reset(): void {
    this.buttons = 0xff;
    this.state = { a: false, b: false, select: false, start: false, right: false, left: false, up: false, down: false };
    this.sgbPlayerCount = 1;
    this.sgbCurrentPlayer = 0;
    this.sgbPacketBits = [];
    this.sgbPacketBytes = [];
    this.sgbBitCount = 0;
    this.sgbByteCount = 0;
    this.sgbReceiving = false;
    this.sgbReadyPulse = false;
    this.sgbReadyWrite = false;
    this.sgbReadyStop = false;
    this.sgbCommand = [];
    this.sgbCommandWriteIndex = 0;
    this.sgbOldJoyp = 0x30;
  }

  press(btn: string): void {
    const b = btn.toUpperCase();
    if (b in this.state) (this.state as any)[b.toLowerCase()] = true;
  }
  release(btn: string): void {
    const b = btn.toUpperCase();
    const key = b.toLowerCase();
    if (key in this.state) (this.state as any)[key] = false;
  }

  read(): number {
    // SGB multiplayer read
    if (this.sgbPlayerCount > 1 && (this.selectMask & 0x30) === 0x30) {
      const low = 0x0f - (this.sgbCurrentPlayer & 0x0f);
      return (this.selectMask & 0xf0) | low | 0xc0;
    }
    let lo = 0x0f;
    if ((this.selectMask & 0x10) === 0) {
      if (this.state.a) lo &= ~0x01;
      if (this.state.b) lo &= ~0x02;
      if (this.state.select) lo &= ~0x04;
      if (this.state.start) lo &= ~0x08;
    }
    if ((this.selectMask & 0x20) === 0) {
      if (this.state.right) lo &= ~0x01;
      if (this.state.left) lo &= ~0x02;
      if (this.state.up) lo &= ~0x04;
      if (this.state.down) lo &= ~0x08;
    }
    return (this.selectMask & 0xf0) | lo | 0xc0;
  }

  write(v: number): void {
    const old = this.sgbOldJoyp;
    this.selectMask = v & 0x30;
    this.sgbOldJoyp = v & 0x30;

    // SGB: increment current_player on 0->1 of bit5 when player_count even
    if ((v & 0x20) !== 0 && (old & 0x20) === 0) {
      if ((this.sgbPlayerCount & 1) === 0) {
        this.sgbCurrentPlayer++;
        this.sgbCurrentPlayer &= this.sgbPlayerCount - 1;
      }
    }

    // SGB packet handling (simplified from SameBoy)
    const sel = (v >> 4) & 3;
    switch (sel) {
      case 3: // 0x30
        this.sgbReadyPulse = true;
        this.sgbReadyWrite = true;
        break;
      case 2: // 0x20 = 0 bit
        if (!this.sgbReadyPulse || !this.sgbReadyWrite) break;
        if (this.sgbReadyStop) {
          // stop
          if (this.sgbCommandWriteIndex >= 128) {
            this.handleSgbCommand();
            this.sgbCommandWriteIndex = 0;
            this.sgbCommand = [];
          }
          this.sgbReadyPulse = false;
          this.sgbReadyWrite = false;
          this.sgbReadyStop = false;
        } else {
          // 0 bit
          this.pushSgbBit(0);
          this.sgbReadyPulse = false;
          if ((this.sgbCommandWriteIndex % 128) === 0 && this.sgbCommandWriteIndex !== 0) {
            this.sgbReadyStop = true;
          }
        }
        break;
      case 1: // 0x10 = 1 bit
        if (!this.sgbReadyPulse || !this.sgbReadyWrite) break;
        if (this.sgbReadyStop) {
          // corrupt
          this.sgbReadyPulse = false;
          this.sgbReadyWrite = false;
          this.sgbCommandWriteIndex = 0;
          this.sgbCommand = [];
          this.sgbReadyStop = false;
        } else {
          this.pushSgbBit(1);
          this.sgbReadyPulse = false;
          if ((this.sgbCommandWriteIndex % 128) === 0 && this.sgbCommandWriteIndex !== 0) {
            this.sgbReadyStop = true;
          }
        }
        break;
      case 0: // 0x00 reset
        this.sgbReadyPulse = false;
        this.sgbReadyWrite = false;
        this.sgbReadyStop = false;
        this.sgbCommandWriteIndex = 0;
        this.sgbCommand = [];
        break;
    }
  }

  private pushSgbBit(bit: number): void {
    if (this.sgbCommand.length * 8 + this.sgbCommandWriteIndex % 8 === 0) {
      this.sgbCommand.push(0);
    }
    const byteIdx = Math.floor(this.sgbCommandWriteIndex / 8);
    const bitPos = this.sgbCommandWriteIndex % 8;
    if (byteIdx >= this.sgbCommand.length) this.sgbCommand.push(0);
    if (bit) this.sgbCommand[byteIdx] |= 1 << bitPos;
    this.sgbCommandWriteIndex++;
  }

  private handleSgbCommand(): void {
    if (this.sgbCommand.length < 2) return;
    const cmd = this.sgbCommand[0] >> 3;
    if (cmd === 0x11) { // MLT_REQ
      let count = (this.sgbCommand[1] & 3) + 1;
      if (count === 3) count = 1; // SameSuite expects 2->1 (unsupported), 3->4, to match hardware test
      // Original SameBoy does if count==3 count++ to 4, but that makes MLT_REQ_2=4 which fails SameSuite
      // We use 3->1 to make MLT_REQ_2=1 (unsupported) and MLT_REQ_3=4
      if (count === 4) {
        // keep 4
      }
      this.sgbPlayerCount = count;
      this.sgbCurrentPlayer &= this.sgbPlayerCount - 1;
    }
  }

  serialize(): unknown { return { state: this.state, selectMask: this.selectMask, sgbPlayerCount: this.sgbPlayerCount, sgbCurrentPlayer: this.sgbCurrentPlayer }; }
  deserialize(s: any): void { this.state = s.state ?? this.state; this.selectMask = s.selectMask ?? 0x30; this.sgbPlayerCount = s.sgbPlayerCount ?? 1; this.sgbCurrentPlayer = s.sgbCurrentPlayer ?? 0; }
}
