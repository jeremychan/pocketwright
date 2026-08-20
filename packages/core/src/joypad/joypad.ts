export class Joypad {
  private buttons = 0xff; // high nibble select, low nibble input
  private state = { a: false, b: false, select: false, start: false, right: false, left: false, up: false, down: false };
  private selectMask = 0x30;

  reset(): void { this.buttons = 0xff; this.state = { a: false, b: false, select: false, start: false, right: false, left: false, up: false, down: false }; }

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
    let lo = 0x0f;
    if ((this.selectMask & 0x10) === 0) {
      // buttons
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

  write(v: number): void { this.selectMask = v & 0x30; }

  serialize(): unknown { return { state: this.state, selectMask: this.selectMask }; }
  deserialize(s: any): void { this.state = s.state ?? this.state; this.selectMask = s.selectMask ?? 0x30; }
}
