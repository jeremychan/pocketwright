import { describe, it, expect } from "vitest";
import { GameBoy } from "../index.js";

/**
 * Waits for the LYC interrupt, then writes BGP mid-line. With `restartLcd` the
 * ROM first turns the LCD off and on; otherwise it uses the boot ROM's LCD.
 */
function makeRom(opts: { lyc: number; restartLcd: boolean }): Uint8Array {
  const rom = new Uint8Array(0x8000);
  rom.set([0xc3, 0x50, 0x01], 0x100); // JP $0150
  rom.set([
    0x3e, 0xff, 0xe0, 0x47, // LD A,$FF ; LDH (BGP),A   dark from here
    0x06, 0x08, //             LD B,8
    0x05, 0x20, 0xfd, //       DEC B ; JR NZ,-3        about 130 dots
    0xaf, 0xe0, 0x47, //       XOR A ; LDH (BGP),A      light again, mid-line
    0xd9, //                   RETI
  ], 0x48);
  const waitVblank = [0xf0, 0x44, 0xfe, 0x91, 0x20, 0xfa]; // LY == 145
  rom.set([
    ...waitVblank,
    ...(opts.restartLcd ? [0xaf, 0xe0, 0x40] : []), // LCDC = 0
    0xaf, 0xe0, 0x47, //                 BGP = 0
    0x3e, opts.lyc, 0xe0, 0x45, //       LYC
    0x3e, 0x40, 0xe0, 0x41, //           STAT = LYC source
    0x3e, 0x91, 0xe0, 0x40, //           LCDC = on
    0xaf, 0xe0, 0x0f, //                 IF = 0
    0x3e, 0x02, 0xe0, 0xff, 0xfb, //     IE = STAT ; EI
    0x76, 0x00, 0x18, 0xfc, //           HALT ; NOP ; JR
  ], 0x150);
  return rom;
}

async function darkSpan(lyc: number, restartLcd: boolean) {
  const gb = new GameBoy({ model: "DMG" });
  await gb.loadRom(makeRom({ lyc, restartLcd }));
  gb.runFrames(6);
  const fb = gb.framebuffer();
  const dark: number[] = [];
  for (let i = 0; i < 160 * 144; i++) if (fb[i * 4] === 0) dark.push(i);
  return { first: dark[0], last: dark[dark.length - 1], count: dark.length };
}

describe("DMG CPU and PPU alignment", () => {
  it("draws the same whether the boot ROM or the game turned the LCD on", async () => {
    for (const lyc of [1, 40]) {
      const boot = await darkSpan(lyc, false);
      expect(boot.count).toBeGreaterThan(0);
      expect(boot.count).toBeLessThan(160); // ends mid-line
      expect(await darkSpan(lyc, true)).toEqual(boot);
    }
  });

  it("raises the LYC interrupt at the same dot on every visible line", async () => {
    const at = async (lyc: number) => {
      const s = await darkSpan(lyc, true);
      return { first: s.first - lyc * 160, count: s.count };
    };
    const line1 = await at(1);
    for (const lyc of [2, 3, 40, 142]) expect(await at(lyc)).toEqual(line1);
  });
});
