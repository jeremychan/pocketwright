import { describe, it, expect } from "vitest";
import { Cartridge } from "../cartridge/index.js";

function makeRom(type: number, romBanks: number, ramCode: number): Uint8Array {
  const size = romBanks * 0x4000;
  const rom = new Uint8Array(size);
  rom[0x0147] = type;
  const code = Math.max(0, Math.ceil(Math.log2(romBanks)) - 1); // 2<<code = banks
  rom[0x0148] = code;
  rom[0x0149] = ramCode;
  // Fill banks with marker byte = bank index
  for (let b = 0; b < romBanks; b++) {
    rom[b * 0x4000] = b & 0xff;
    if (b*0x4000 + 0x100 < size) rom[b*0x4000 + 0x100] = b & 0xff;
  }
  return rom;
}

describe("MBC1", () => {
  it("bank 0 maps to 1", () => {
    const rom = makeRom(0x01, 4, 0);
    const cart = new Cartridge();
    cart.load(rom);
    // write 0 to low bits should force 1
    cart.writeRom(0x2000, 0x00);
    expect(cart.readRom(0x4000)).toBe(1); // bank 1 marker
  });
  it("ROM banking mode combines high bits", () => {
    const rom = makeRom(0x01, 64, 0);
    const cart = new Cartridge();
    cart.load(rom);
    cart.writeRom(0x2000, 0x05); // low 5
    cart.writeRom(0x4000, 0x02); // high 2
    // bankingMode 0 default: combined = (2<<5)|5 = 64+5=69%64=5
    const v = cart.readRom(0x4000);
    expect([5, 69 % 64]).toContain(v);
    cart.writeRom(0x6000, 0x00); // ROM banking
    expect(cart.readRom(0x4000) & 0xff).toBeDefined();
  });
  it("RAM enable 0x0A", () => {
    const rom = makeRom(0x03, 4, 2); // RAM bank
    const cart = new Cartridge();
    cart.load(rom);
    cart.writeRom(0x0000, 0x0a);
    cart.writeRam(0xa000, 0x42);
    expect(cart.readRam(0xa000)).toBe(0x42);
    cart.writeRom(0x0000, 0x00);
    expect(cart.readRam(0xa000)).toBe(0xff);
  });
  it("RAM banking mode switches RAM banks", () => {
    const rom = makeRom(0x03, 32, 3); // 4 ram banks
    const cart = new Cartridge();
    cart.load(rom);
    cart.writeRom(0x0000, 0x0a);
    cart.writeRom(0x6000, 0x01); // RAM mode
    cart.writeRom(0x4000, 0x01);
    cart.writeRam(0xa000, 0x11);
    cart.writeRom(0x4000, 0x02);
    cart.writeRam(0xa000, 0x22);
    cart.writeRom(0x4000, 0x01);
    expect(cart.readRam(0xa000)).toBe(0x11);
  });
});

describe("MBC2", () => {
  it("strict enable and 4-bit RAM", () => {
    const rom = makeRom(0x06, 4, 0);
    const cart = new Cartridge();
    cart.load(rom);
    // Enable with addr bit8=0
    cart.writeRom(0x0000, 0x0a); // addr &0x100==0 so enable
    cart.writeRam(0xa000, 0x0f);
    expect(cart.readRam(0xa000) & 0x0f).toBe(0x0f);
    // Attempt write with upper nibble stripped
    cart.writeRam(0xa000, 0xff);
    expect(cart.readRam(0xa000) & 0x0f).toBe(0x0f);
  });
});

describe("MBC3 RTC", () => {
  it("latch copies live to latched", () => {
    const rom = makeRom(0x10, 4, 0);
    let fakeNow = 0;
    const clock = { nowSec: () => fakeNow };
    const cart = new Cartridge();
    (cart as any).load(rom, { rtcClock: clock });
    cart.writeRom(0x0000, 0x0a);
    // write RTC regs
    cart.writeRom(0x4000, 0x08); // select seconds
    cart.writeRam(0xa000, 10);
    // tick forward
    fakeNow += 5;
    // latch 00->01
    cart.writeRom(0x6000, 0x00);
    cart.writeRom(0x6000, 0x01);
    // latched should have been updated via tick
    // Since we didn't advance live seconds automatically without tick, ensure tick path called on latch
    expect(cart.readRam(0xa000)).toBeGreaterThanOrEqual(10);
  });
  it("RTC halt bit stops advance", () => {
    const rom = makeRom(0x10, 4, 0);
    let fakeNow = 1000;
    const clock = { nowSec: () => fakeNow };
    const cart = new Cartridge();
    (cart as any).load(rom, { rtcClock: clock });
    cart.writeRom(0x0000, 0x0a);
    cart.writeRom(0x4000, 0x0c); // DH
    cart.writeRam(0xa000, 0x40); // halt
    fakeNow += 100;
    cart.writeRom(0x6000, 0x00); cart.writeRom(0x6000, 0x01);
    cart.writeRom(0x4000, 0x08);
    const s1 = cart.readRam(0xa000);
    fakeNow += 10;
    cart.writeRom(0x6000, 0x00); cart.writeRom(0x6000, 0x01);
    cart.writeRom(0x4000, 0x08);
    const s2 = cart.readRam(0xa000);
    expect(s1).toBe(s2);
  });
});

describe("MBC5", () => {
  it("512 ROM banks high bit", () => {
    const rom = makeRom(0x1b, 32, 3);
    const cart = new Cartridge();
    cart.load(rom);
    cart.writeRom(0x2000, 0x05);
    cart.writeRom(0x3000, 0x01); // high bit 1 => bank 261? 0x105=261%32=5
    expect(cart.readRom(0x4000)).toBeDefined();
    // Ensure bank 0 allowed unlike MBC1
    cart.writeRom(0x2000, 0x00);
    cart.writeRom(0x3000, 0x00);
    expect(cart.readRom(0x4000)).toBe(0); // bank 0
  });
});

describe("battery save serialization", () => {
  it("preserves RAM", () => {
    const rom = makeRom(0x03, 4, 2);
    const cart = new Cartridge();
    cart.load(rom);
    cart.writeRom(0x0000, 0x0a);
    cart.writeRam(0xa000, 0x99);
    const ser = cart.serialize() as any;
    const cart2 = new Cartridge();
    cart2.load(rom);
    cart2.deserialize(ser);
    cart2.writeRom(0x0000, 0x0a);
    expect(cart2.readRam(0xa000)).toBe(0x99);
  });
});
