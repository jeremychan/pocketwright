import { SGB } from "../sgb/sgb.js";

type ButtonState = {
  a: boolean; b: boolean; select: boolean; start: boolean;
  right: boolean; left: boolean; up: boolean; down: boolean;
};

function freshState(): ButtonState {
  return {
    a: false, b: false, select: false, start: false,
    right: false, left: false, up: false, down: false,
  };
}

export class Joypad {
  // Per-player input; SGB multiplayer reads the current player's
  // state (MLT_REQ). On DMG/CGB only player 0 exists.
  private states: ButtonState[] = [freshState(), freshState(), freshState(), freshState()];
  private selectMask = 0x30;
  readonly sgb: SGB;

  constructor(sgb?: SGB) {
    this.sgb = sgb ?? new SGB(false);
  }

  reset(): void {
    this.states = [freshState(), freshState(), freshState(), freshState()];
    this.selectMask = 0x00; // DMG boot ROM leaves P1=$CF (select bits 00)
  }

  press(btn: string, player = 0): void {
    const key = btn.toLowerCase();
    const state = this.states[player & 3];
    if (key in state) (state as any)[key] = true;
  }
  release(btn: string, player = 0): void {
    const key = btn.toLowerCase();
    const state = this.states[player & 3];
    if (key in state) (state as any)[key] = false;
  }

  read(): number {
    // SGB multiplayer: both select lines high returns the joypad ID
    // ($0F - current player) instead of button state.
    if (this.sgb.playerCount > 1 && (this.selectMask & 0x30) === 0x30) {
      const low = 0x0f - (this.sgb.currentPlayer & 0x0f);
      return 0xc0 | (this.selectMask & 0x30) | low;
    }
    const state = this.states[this.sgb.currentPlayer & 3];
    let lo = 0x0f;
    // P14 (bit 4) low selects directions, P15 (bit 5) low selects buttons.
    if ((this.selectMask & 0x20) === 0) {
      if (state.a) lo &= ~0x01;
      if (state.b) lo &= ~0x02;
      if (state.select) lo &= ~0x04;
      if (state.start) lo &= ~0x08;
    }
    if ((this.selectMask & 0x10) === 0) {
      if (state.right) lo &= ~0x01;
      if (state.left) lo &= ~0x02;
      if (state.up) lo &= ~0x04;
      if (state.down) lo &= ~0x08;
    }
    return 0xc0 | (this.selectMask & 0xf0) | lo;
  }

  write(v: number): void {
    this.selectMask = v & 0x30;
    // SGB packet receiver / multiplayer player advance.
    this.sgb.writeJoyp(v);
  }

  serialize(): unknown {
    return { states: this.states, selectMask: this.selectMask };
  }
  deserialize(s: any): void {
    if (s.states) this.states = s.states;
    else if (s.state) this.states[0] = s.state; // pre-SGB save states
    this.selectMask = s.selectMask ?? 0x30;
  }
}
