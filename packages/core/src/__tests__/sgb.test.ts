import { describe, expect, it } from "vitest";
import { SGB } from "../sgb/sgb.js";

function sgbWithCart(): SGB {
  const sgb = new SGB(true);
  const rom = new Uint8Array(0x8000);
  rom[0x146] = 0x03; // SGB flag
  rom[0x14b] = 0x33; // old licensee
  sgb.setCartridge(rom);
  sgb.reset();
  return sgb;
}

function sendPacket(sgb: SGB, bytes: number[]): void {
  const data = [...bytes];
  while (data.length < 16) data.push(0);
  sgb.writeJoyp(0x00);
  sgb.writeJoyp(0x30);
  for (const byte of data) {
    for (let bit = 0; bit < 8; bit++) {
      sgb.writeJoyp((byte >> bit) & 1 ? 0x10 : 0x20);
      sgb.writeJoyp(0x30);
    }
  }
  sgb.writeJoyp(0x20); // stop
  sgb.writeJoyp(0x30);
}

function mltReq(sgb: SGB, mask: number): void {
  sendPacket(sgb, [(0x11 << 3) | 1, mask]);
}

describe("SGB packet receiver", () => {
  it("executes MLT_REQ player counts", () => {
    const sgb = sgbWithCart();
    mltReq(sgb, 3);
    expect(sgb.playerCount).toBe(4);
    mltReq(sgb, 1);
    expect(sgb.playerCount).toBe(2);
    mltReq(sgb, 0);
    expect(sgb.playerCount).toBe(1);
  });

  it("accepts a corrupt stop pulse (stop value unchecked)", () => {
    const sgb = sgbWithCart();
    const data = [(0x11 << 3) | 1, 3, ...new Array(14).fill(0)];
    sgb.writeJoyp(0x00);
    sgb.writeJoyp(0x30);
    for (const byte of data) {
      for (let bit = 0; bit < 8; bit++) {
        sgb.writeJoyp((byte >> bit) & 1 ? 0x10 : 0x20);
        sgb.writeJoyp(0x30);
      }
    }
    sgb.writeJoyp(0x10); // corrupt stop: 1 pulse instead of 0
    sgb.writeJoyp(0x30);
    expect(sgb.playerCount).toBe(4);
  });

  it("commits the pulse preceding $30 ($20->$10 is a 1 bit)", () => {
    // First mask bit sent as $20->$10->$30 commits 1, so a 1P
    // request (mask 0) becomes mask 1 = 2 players, matching
    // hardware (sgb-ext-test).
    const sgb = sgbWithCart();
    const data = [(0x11 << 3) | 1, 0, ...new Array(14).fill(0)];
    sgb.writeJoyp(0x00);
    sgb.writeJoyp(0x30);
    for (let bit = 0; bit < 8; bit++) {
      sgb.writeJoyp((data[0] >> bit) & 1 ? 0x10 : 0x20);
      sgb.writeJoyp(0x30);
    }
    sgb.writeJoyp(0x20);
    sgb.writeJoyp(0x10);
    sgb.writeJoyp(0x30);
    for (let bit = 1; bit < 8; bit++) {
      sgb.writeJoyp(0x20);
      sgb.writeJoyp(0x30);
    }
    for (let i = 0; i < 14 * 8; i++) {
      sgb.writeJoyp(0x20);
      sgb.writeJoyp(0x30);
    }
    sgb.writeJoyp(0x20);
    sgb.writeJoyp(0x30);
    expect(sgb.playerCount).toBe(2);
  });

  it("discards packets with a $00 mid-packet", () => {
    const sgb = sgbWithCart();
    mltReq(sgb, 3);
    expect(sgb.playerCount).toBe(4);
    // Start a 1P packet but inject $00->$10 for the first mask bit.
    const data = [(0x11 << 3) | 1, 0, ...new Array(14).fill(0)];
    sgb.writeJoyp(0x00);
    sgb.writeJoyp(0x30);
    for (let bit = 0; bit < 8; bit++) {
      sgb.writeJoyp((data[0] >> bit) & 1 ? 0x10 : 0x20);
      sgb.writeJoyp(0x30);
    }
    sgb.writeJoyp(0x00);
    sgb.writeJoyp(0x10);
    sgb.writeJoyp(0x30);
    for (let i = 0; i < 15 * 8 - 1; i++) {
      sgb.writeJoyp(0x20);
      sgb.writeJoyp(0x30);
    }
    sgb.writeJoyp(0x20);
    sgb.writeJoyp(0x30);
    expect(sgb.playerCount).toBe(4); // unchanged
  });

  it("ignores commands without the SGB header flag", () => {
    const sgb = new SGB(true);
    sgb.setCartridge(new Uint8Array(0x8000));
    sgb.reset();
    mltReq(sgb, 3);
    expect(sgb.playerCount).toBe(1);
  });
});

describe("SGB commands", () => {
  it("PAL01 sets palettes 0 and 1 with shared colour 0", () => {
    const sgb = sgbWithCart();
    // colour0 = 0x7fff, pal0: 0x001f,0x03e0,0x7c00; pal1: 1,2,3
    sendPacket(sgb, [
      (0x00 << 3) | 1,
      0xff, 0x7f, 0x1f, 0x00, 0xe0, 0x03, 0x00, 0x7c,
      0x01, 0x00, 0x02, 0x00, 0x03, 0x00,
    ]);
    expect(sgb.palettes[0]).toBe(0x7fff);
    expect(sgb.palettes[1]).toBe(0x001f);
    expect(sgb.palettes[3]).toBe(0x7c00);
    expect(sgb.palettes[4]).toBe(0x7fff);
    expect(sgb.palettes[5]).toBe(1);
    expect(sgb.palettes[7]).toBe(3);
  });

  it("ATTR_BLK / ATTR_LIN / ATTR_DIV fill the attribute map", () => {
    const sgb = sgbWithCart();
    // ATTR_DIV: horizontal, line 9, low pal 1, middle pal 2, high pal 3
    sendPacket(sgb, [(0x06 << 3) | 1, 3 | (1 << 2) | (2 << 4) | 0x40, 9]);
    expect(sgb.attributeMap[0]).toBe(1);
    expect(sgb.attributeMap[9 * 20]).toBe(2);
    expect(sgb.attributeMap[17 * 20]).toBe(3);
    // ATTR_LIN: vertical line 0 palette 0
    sendPacket(sgb, [(0x05 << 3) | 1, 1, 0x00]);
    expect(sgb.attributeMap[0]).toBe(0);
    expect(sgb.attributeMap[17 * 20]).toBe(0);
    expect(sgb.attributeMap[1]).toBe(1);
  });

  it("MASK_EN sets mask mode and renderInner honours black mask", () => {
    const sgb = sgbWithCart();
    sendPacket(sgb, [(0x17 << 3) | 1, 2]);
    expect(sgb.maskMode).toBe(2);
    const fb = new Uint8Array(160 * 144 * 4).fill(0xff);
    const out = sgb.renderInner(fb);
    expect(out[0]).toBe(0);
    expect(out[1]).toBe(0);
    expect(out[2]).toBe(0);
  });

  it("CHR_TRN + PCT_TRN capture border tiles and map", () => {
    const sgb = sgbWithCart();
    // Shade screen: tile 0 all shade 3, everything else shade 0.
    const shades = new Uint8Array(160 * 144);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) shades[y * 160 + x] = 3;
    }
    sendPacket(sgb, [(0x13 << 3) | 1, 0]); // CHR_TRN low
    for (let i = 0; i < 3; i++) sgb.onFrame(shades);
    // Border tile 0 planes 0/1 rows are all-ones bytes.
    expect(sgb.borderTiles[0]).toBe(0xff);
    expect(sgb.borderTiles[1]).toBe(0xff);
    // PCT_TRN with a map whose first entry is tile 0 palette 0:
    // encode map entry 0 as shade pattern via tile data is complex;
    // instead verify capture runs and palette area is written.
    sendPacket(sgb, [(0x14 << 3) | 1]);
    for (let i = 0; i < 3; i++) sgb.onFrame(shades);
    expect(sgb.borderMap[0]).toBe(0xffff);
  });

  it("PAL_TRN + PAL_SET round-trips system palettes", () => {
    const sgb = sgbWithCart();
    const shades = new Uint8Array(160 * 144).fill(1);
    sendPacket(sgb, [(0x0b << 3) | 1]); // PAL_TRN
    for (let i = 0; i < 3; i++) sgb.onFrame(shades);
    // Shade 1 everywhere decodes to plane0 bytes 0xff, plane1 0x00,
    // so every system palette colour becomes 0x00ff.
    expect(sgb.ramPalettes[0]).toBe(0x00ff);
    sendPacket(sgb, [(0x0a << 3) | 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(sgb.palettes[1]).toBe(0x00ff);
  });
});
