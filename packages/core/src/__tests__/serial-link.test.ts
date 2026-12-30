import { describe, it, expect } from "vitest";
import { Serial } from "../serial/serial.js";
import { GameBoy } from "../gameboy.js";

/** Drive DIV falling edges of bit7 until transfer completes. */
function pump(s: Serial, edges = 64) {
  let div = 0x80;
  for (let i = 0; i < edges; i++) {
    div = div === 0x80 ? 0x00 : 0x80;
    s.tick(div);
  }
}

describe("Serial link cable", () => {
  it("no link: internal clock shifts in 1s (unchanged behaviour)", () => {
    const s = new Serial();
    let irq = 0;
    s.irqSink = () => irq++;
    s.write(0xff01, 0x42);
    s.write(0xff02, 0x81);
    pump(s);
    expect(s.sb).toBe(0xff);
    expect(s.sc & 0x80).toBe(0);
    expect(irq).toBe(1);
    expect(s.getOutput()).toBe("B");
  });

  it("bit-level link: master and armed peer swap bytes, both IRQ", () => {
    const a = new Serial(), b = new Serial();
    a.linkPeer = b; b.linkPeer = a;
    let irqA = 0, irqB = 0;
    a.irqSink = () => irqA++;
    b.irqSink = () => irqB++;
    b.write(0xff01, 0x3c);
    b.write(0xff02, 0x80); // external clock armed
    a.write(0xff01, 0xa5);
    a.write(0xff02, 0x81); // internal clock master
    pump(a);
    expect(a.sb).toBe(0x3c);
    expect(b.sb).toBe(0xa5);
    expect(a.sc & 0x80).toBe(0);
    expect(b.sc & 0x80).toBe(0);
    expect(irqA).toBe(1);
    expect(irqB).toBe(1);
  });

  it("bit-level link: peer not armed shifts in 1s, peer untouched", () => {
    const a = new Serial(), b = new Serial();
    a.linkPeer = b; b.linkPeer = a;
    b.write(0xff01, 0x3c);
    a.write(0xff01, 0xa5);
    a.write(0xff02, 0x81);
    pump(a);
    expect(a.sb).toBe(0xff);
    expect(b.sb).toBe(0x3c);
  });

  it("byte transport: stalls until peer byte arrives, then shifts it in", () => {
    const a = new Serial();
    let sent: number | null = null;
    let done: ((b: number) => void) | null = null;
    a.byteTransport = (byte, cb) => { sent = byte; done = cb; };
    a.write(0xff01, 0xa5);
    a.write(0xff02, 0x81);
    expect(sent).toBe(0xa5);
    pump(a, 32);
    expect(a.sc & 0x80).toBe(0x80); // still transferring: stalled
    done!(0x3c);
    pump(a);
    expect(a.sb).toBe(0x3c);
    expect(a.sc & 0x80).toBe(0);
  });

  it("receiveByte completes armed external transfer and returns queued byte", () => {
    const b = new Serial();
    let irq = 0;
    b.irqSink = () => irq++;
    b.write(0xff01, 0x3c);
    b.write(0xff02, 0x80);
    expect(b.receiveByte(0xa5)).toBe(0x3c);
    expect(b.sb).toBe(0xa5);
    expect(b.sc & 0x80).toBe(0);
    expect(irq).toBe(1);
    expect(b.receiveByte(0x00)).toBeNull(); // nothing armed now
  });

  it("two GameBoy instances exchange bytes over a synchronous transport pair", async () => {
    const rom = new Uint8Array(32768);
    rom[0x100] = 0x00; rom[0x101] = 0xc3; rom[0x102] = 0x50; rom[0x103] = 0x01;
    rom[0x150] = 0x18; rom[0x151] = 0xfe; // jr -2
    const a = new GameBoy({ model: "DMG" });
    const b = new GameBoy({ model: "DMG" });
    await a.loadRom(rom); await b.loadRom(rom);
    // Relay: A's master byte goes to B's receiveByte, reply returns.
    a.setSerialTransport((byte, done) => {
      const reply = b.serial.receiveByte(byte);
      done(reply ?? 0xff);
    });
    b.serial.write(0xff01, 0x5a);
    b.serial.write(0xff02, 0x80);
    a.serial.write(0xff01, 0xc3);
    a.serial.write(0xff02, 0x81);
    for (let i = 0; i < 10; i++) a.runFrame();
    expect(a.serial.sb).toBe(0x5a);
    expect(b.serial.sb).toBe(0xc3);
  });
});
