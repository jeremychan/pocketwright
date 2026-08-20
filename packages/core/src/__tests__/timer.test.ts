import { describe, it, expect } from "vitest";
import { Timer } from "../timer/timer.js";

describe("Timer edge-accurate", () => {
  it("increments TIMA on falling edge of selected bit", () => {
    const t = new Timer();
    t.reset();
    t.div = 0; // clear
    t.write(0xff07, 0x05); // 01 = bit3, enable
    // div bit3 = 0 -> andResult 0
    // tick until bit3 toggles 1 then 0
    // bit3 toggles every 8 T cycles (0..7 low, 8..15 high -> period 16)
    // Starting div=0, prev=0, need 1->0 edge
    // set div to 0x0008 (bit3=1)
    t.div = 0x0008;
    (t as any).prevAndResult = 1; // simulate previous 1
    t.tick(1); // div 0x9, bit3 still 1 -> no edge
    expect(t.tima).toBe(0);
    // advance to where bit3 becomes 0: div 0x0010 (16)
    for (let i=0;i<7;i++) t.tick(1);
    expect(t.tima).toBe(1); // should have inc on fall at 16
  });

  it("DIV write spurious increment when prev=1", () => {
    const t = new Timer();
    t.reset();
    t.write(0xff07, 0x04 | 0x01); // enable, bit3
    t.div = 0x0008; // bit3=1, prev should be updated? manually set
    (t as any).prevAndResult = 1;
    t.tima = 5;
    t.write(0xff04, 0x00); // reset div -> should cause inc
    expect(t.tima).toBe(6);
    expect(t.div).toBe(0);
  });

  it("TIMA overflow delay 4 T and interrupt", () => {
    const t = new Timer();
    t.reset();
    t.write(0xff07, 0x04 | 0x01); // enable fast
    t.tma = 0xaa;
    t.tima = 0xff;
    // force falling edge
    t.div = 0x0008;
    (t as any).prevAndResult = 1;
    t.tick(8); // div goes 8->16, bit3 falls at 16 -> overflow
    expect(t.tima).toBe(0);
    expect((t as any).timaOverflowDelay).toBeGreaterThan(0);
    expect(t.popInterrupt()).toBe(false);
    // tick 3 more T -> still not, 4th -> reload
    t.tick(3);
    expect(t.tima).toBe(0);
    t.tick(1);
    expect(t.tima).toBe(0xaa);
    expect(t.popInterrupt()).toBe(true);
  });

  it("TIMA write during overflow cancels interrupt", () => {
    const t = new Timer();
    t.reset();
    t.write(0xff07, 0x05);
    t.tma = 0x55;
    t.tima = 0xff;
    t.div = 0x0008;
    (t as any).prevAndResult = 1;
    t.tick(8);
    expect((t as any).timaOverflowDelay).toBeGreaterThan(0);
    t.write(0xff05, 0x33);
    expect((t as any).timaOverflowDelay).toBe(0);
    expect(t.popInterrupt()).toBe(false);
    expect(t.tima).toBe(0x33);
  });

  it("TMA write during overflow used for reload", () => {
    const t = new Timer();
    t.reset();
    t.write(0xff07, 0x05);
    t.tma = 0x10;
    t.tima = 0xff;
    t.div = 0x0008;
    (t as any).prevAndResult = 1;
    t.tick(8);
    expect((t as any).timaOverflowDelay).toBeGreaterThan(0);
    t.write(0xff06, 0x99);
    t.tick(4);
    expect(t.tima).toBe(0x99);
    expect(t.popInterrupt()).toBe(true);
  });

  it("TAC glitch falling edge causes inc", () => {
    const t = new Timer();
    t.reset();
    t.div = 0x0008; // bit3=1
    t.write(0xff07, 0x05); // enable bit3 -> and=1, prev=1
    expect((t as any).prevAndResult).toBe(1);
    t.tima = 10;
    // disable timer -> and 1->0 should inc
    t.write(0xff07, 0x00);
    expect(t.tima).toBe(11);
  });

  it("DIV write with no edge does not inc", () => {
    const t = new Timer();
    t.reset();
    t.write(0xff07, 0x05);
    t.div = 0x0000; // bit3=0
    (t as any).prevAndResult = 0;
    t.tima = 2;
    t.write(0xff04, 0);
    expect(t.tima).toBe(2);
  });
});
