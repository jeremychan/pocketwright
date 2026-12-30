import { describe, it, expect } from "vitest";
import { GameBoy } from "../index.js";

function makeRom(): Uint8Array {
  const rom = new Uint8Array(0x8000);
  rom.set(new TextEncoder().encode("POCKETWRIGHT"), 0x134);
  rom[0x143] = 0x80; // CGB enhanced
  rom[0x146] = 0x03; // SGB flag
  rom[0x14b] = 0x33; // SGB licensee
  rom[0x147] = 0x13; // MBC3+RAM+BATTERY
  rom[0x148] = 0x00; // 32KB
  rom[0x149] = 0x03; // 32KB RAM
  rom[0x100] = 0x00; // NOP sled; CPU just runs through zeros
  return rom;
}

describe("frontend ergonomics API", () => {
  it("reports cartridge info from the header", async () => {
    const gb = new GameBoy({ model: "CGB" });
    await gb.loadRom(makeRom());
    const info = gb.cartridgeInfo();
    expect(info.title).toBe("POCKETWRIGHT");
    expect(info.mapper).toBe("MBC3");
    expect(info.hasBattery).toBe(true);
    expect(info.ramSizeBytes).toBe(0x8000);
    expect(info.cgbEnhanced).toBe(true);
    expect(info.sgbEnhanced).toBe(true);
  });

  it("round-trips save RAM", async () => {
    const gb = new GameBoy();
    await gb.loadRom(makeRom());
    const sav = new Uint8Array(0x8000);
    sav[0] = 0x42;
    sav[0x7fff] = 0x99;
    gb.importSaveRam(sav);
    const out = gb.exportSaveRam();
    expect(out.length).toBe(0x8000);
    expect(out[0]).toBe(0x42);
    expect(out[0x7fff]).toBe(0x99);
  });

  it("captures roughly one frame of stereo audio when enabled", async () => {
    const gb = new GameBoy();
    await gb.loadRom(makeRom());
    gb.setAudioCapture(48000);
    gb.runFrame();
    const samples = gb.drainAudio();
    // 70224 T-cycles at 4.194304MHz, 48kHz stereo => ~1606 values
    expect(samples.length).toBeGreaterThan(1400);
    expect(samples.length).toBeLessThan(1800);
    expect(samples.length % 2).toBe(0);
    gb.setAudioCapture(0);
    gb.runFrame();
    expect(gb.drainAudio().length).toBe(0);
  });

  it("audio capture does not change the framebuffer", async () => {
    const a = new GameBoy();
    await a.loadRom(makeRom());
    const b = new GameBoy();
    await b.loadRom(makeRom());
    b.setAudioCapture(44100);
    a.runFrames(10);
    b.runFrames(10);
    expect(Buffer.from(b.framebuffer()).equals(Buffer.from(a.framebuffer()))).toBe(true);
  });
});
