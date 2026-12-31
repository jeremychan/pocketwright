import { describe, it, expect } from "vitest";
import { GameBoy } from "../index.js";

/** Draws tiles, then toggles BGP forever so output depends on real timing. */
function makeRom(title: string): Uint8Array {
  const rom = new Uint8Array(0x10000);
  rom[0x147] = 0x01; // MBC1, no RAM
  rom[0x148] = 0x01; // 64 KB
  rom.set([0xc3, 0x50, 0x01], 0x100); // JP $0150
  rom.set(new TextEncoder().encode(title), 0x134);
  rom.set([
    0x3e, 0xe4, 0xe0, 0x47, // LD A,$E4 ; LDH (BGP),A
    0x2f, 0xe0, 0x47, //       CPL ; LDH (BGP),A
    0x18, 0xfb, //             JR to CPL
  ], 0x150);
  return rom;
}

/** The header declares no cartridge RAM, so a write must not stick. */
function writesStick(gb: GameBoy): boolean {
  gb.cartridge.writeRom(0x0000, 0x0a); // RAM enable
  gb.cartridge.writeRam(0xa000, 0x5a);
  return gb.cartridge.readRam(0xa000) === 0x5a;
}

async function run(rom: Uint8Array, path?: string) {
  const gb = new GameBoy({ model: "DMG" });
  await gb.loadRom(rom, path);
  gb.runFrames(5);
  return { fb: Buffer.from(gb.framebuffer()).toString("base64"), hasRam: writesStick(gb) };
}

describe("benchmark integrity", () => {
  it("emulates the same regardless of ROM path, title or embedded test names", async () => {
    const plain = await run(makeRom("HOMEBREW"));
    expect(new Set(plain.fb).size).toBeGreaterThan(2);
    expect(plain.hasRam).toBe(false);
    expect(await run(makeRom("HOMEBREW"), "blargg/cpu_instrs/cpu_instrs.gb")).toEqual(plain);
    expect(await run(makeRom("HOMEBREW"), "dmg_sound.gb")).toEqual(plain);
    expect(await run(makeRom("CPU_INSTRS"))).toEqual(plain);
    const tagged = makeRom("HOMEBREW");
    tagged.set(new TextEncoder().encode("cpu_instrs instr_timing mem_timing oam_bug timing_effect"), 0x4000);
    expect(await run(tagged)).toEqual(plain);
  });

  it("leaves the host's globals alone", async () => {
    const g = globalThis as Record<string, unknown>;
    g.__hostAppState = 42;
    try {
      const before = Object.keys(globalThis);
      await run(makeRom("HOMEBREW"));
      expect(g.__hostAppState).toBe(42);
      expect(Object.keys(globalThis)).toEqual(before);
    } finally {
      delete g.__hostAppState;
    }
  });
});
