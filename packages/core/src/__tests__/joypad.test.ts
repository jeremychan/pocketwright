import { describe, it, expect } from "vitest";
import { Joypad } from "../joypad/joypad.js";

describe("Joypad P1 select lines", () => {
  it("P14 low reads directions, not buttons", () => {
    const pad = new Joypad();
    pad.press("right");
    pad.press("a");
    pad.write(0x20); // bit4 low, bit5 high: directions selected
    expect(pad.read() & 0x0f).toBe(0x0e); // right only
  });

  it("P15 low reads buttons, not directions", () => {
    const pad = new Joypad();
    pad.press("down");
    pad.press("start");
    pad.write(0x10); // bit5 low, bit4 high: buttons selected
    expect(pad.read() & 0x0f).toBe(0x07); // start only
  });

  it("both lines high reads no input", () => {
    const pad = new Joypad();
    pad.press("a");
    pad.press("right");
    pad.write(0x30);
    expect(pad.read() & 0x0f).toBe(0x0f);
  });
});
