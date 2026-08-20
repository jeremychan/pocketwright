import { describe, it, expect } from "vitest";
import { CPU } from "../cpu/cpu.js";

class MockBus {
  mem = new Uint8Array(0x10000);
  io = new Uint8Array(0x80);
  ie = 0;
  constructor() { this.mem.fill(0); }
  read8(addr: number): number {
    addr &= 0xffff;
    if (addr === 0xffff) return this.ie & 0xff;
    if (addr >= 0xff00 && addr < 0xff80) {
      if (addr === 0xff0f) return this.io[0x0f] ?? 0xe0;
      return this.io[addr-0xff00] ?? 0xff;
    }
    return this.mem[addr] & 0xff;
  }
  write8(addr: number, v: number): void {
    addr &= 0xffff; v &= 0xff;
    if (addr === 0xffff) { this.ie = v; return; }
    if (addr >= 0xff00 && addr < 0xff80) { this.io[addr-0xff00]=v; return; }
    this.mem[addr]=v;
  }
  loadOps(at: number, ops: number[]) { ops.forEach((b,i)=>this.mem[(at+i)&0xffff]=b&0xff); }
}

function mkCpu(memOps: number[] = [], pc=0x100): {cpu: CPU, bus: MockBus} {
  const bus = new MockBus();
  if (memOps.length) bus.loadOps(pc, memOps);
  const cpu = new CPU({ bus: bus as any, model: "DMG" as any });
  cpu.reset();
  cpu.pc = pc;
  return {cpu,bus};
}

describe("CPU flags and basic ops", () => {
  it("ADD HL,rr flag H/C and preserves Z", () => {
    const {cpu} = mkCpu([0x09],0x100);
    (cpu as any).setHL(0x0fff);
    (cpu as any).setBC(0x0001);
    (cpu as any).f = 0x80; // set Z
    const cyc = cpu.step();
    expect(cyc).toBe(8);
    expect((cpu as any).getHL()).toBe(0x1000);
    expect((cpu as any).getH()).toBe(true);
    expect((cpu as any).getZ()).toBe(true); // Z unchanged
  });

  it("DAA after addition — Blargg edge cases", () => {
    const testDAA = (initA:number, n:boolean, h:boolean,c:boolean, expectedA:number, expectedC?:boolean) => {
      const {cpu} = mkCpu([0x27]); // DAA
      cpu.a = initA;
      (cpu as any).f=0;
      (cpu as any).setN(n); (cpu as any).setH(h); (cpu as any).setC(c);
      cpu.step();
      expect(cpu.a).toBe(expectedA &0xff);
      if (expectedC!==undefined) expect((cpu as any).getC()).toBe(expectedC);
    };
    testDAA(0x7d,false,false,false,0x83,false);
    testDAA(0x7d,false,true,false,0x83,false);
    testDAA(0x9a,false,false,false,0x00,true);
    testDAA(0x00,true,false,false,0x00,false);
    testDAA(0x90,true,true,true,0x2a,true); // carry stays true after SUB case? Actually C remains true
  });

  it("CPL sets N H", () => {
    const {cpu}=mkCpu([0x2f]); cpu.a=0x00; cpu.f=0 as any; cpu.step(); expect(cpu.a).toBe(0xff); expect((cpu as any).getN()).toBe(true); expect((cpu as any).getH()).toBe(true);
  });

  it("SCF CCF", () => {
    const {cpu:cpu1}=mkCpu([0x37]); (cpu1 as any).f=0; cpu1.step(); expect((cpu1 as any).getC()).toBe(true);
    const {cpu:cpu2}=mkCpu([0x3f]); (cpu2 as any).f=0x10; cpu2.step(); expect((cpu2 as any).getC()).toBe(false);
  });

  it("EI delay — interrupts not taken on next instruction", () => {
    const bus = new MockBus();
    const cpu = new CPU({bus: bus as any, model:"DMG" as any});
    cpu.reset(); cpu.pc=0x100;
    bus.mem[0x100]=0xfb; // EI
    bus.mem[0x101]=0x00; // NOP
    bus.mem[0x102]=0x00; // NOP after
    bus.ie=0x01; bus.io[0x0f]=0x01; // VBlank pending
    cpu.step();
    expect(cpu.ime).toBe(false);
    expect((cpu as any).eiDelay).toBe(1);
    cpu.step();
    expect((cpu as any).eiDelay).toBe(0);
    expect(cpu.ime).toBe(true);
    const c = cpu.step();
    expect(c).toBe(20);
    expect(cpu.pc).toBe(0x40);
    expect(cpu.ime).toBe(false);
  });

  it("HALT bug when IME=0 and IF&IE", () => {
    const bus = new MockBus();
    const cpu = new CPU({bus: bus as any, model:"DMG" as any});
    cpu.reset(); cpu.pc=0x100;
    bus.mem[0x100]=0x76; // HALT
    bus.mem[0x101]=0x3e; // LD A,d8
    bus.mem[0x102]=0x12; // d8=0x12
    bus.mem[0x103]=0x00; // NOP after
    bus.ie=0x01; bus.io[0x0f]=0x01; cpu.ime=false;
    cpu.step();
    expect(cpu.halted).toBe(false);
    expect((cpu as any).haltBug).toBe(true);
    cpu.step();
    expect(cpu.a).toBe(0x3e);
    expect(cpu.pc).toBe(0x102);
    expect((cpu as any).haltBug).toBe(false);
  });

  it("CB BIT 7,H", () => {
    const {cpu}=mkCpu([0xcb,0x7c]); (cpu as any).h=0x80; (cpu as any).f=0; cpu.step();
    expect((cpu as any).getZ()).toBe(false);
    const {cpu:cpu2}=mkCpu([0xcb,0x7c]); (cpu2 as any).h=0x00; (cpu2 as any).f=0; cpu2.step();
    expect((cpu2 as any).getZ()).toBe(true);
  });

  it("invalid opcode hard-locks", () => {
    const {cpu}=mkCpu([0xd3]); cpu.step(); expect((cpu as any).locked).toBe(true); const pc=cpu.pc; cpu.step(); expect(cpu.pc).toBe(pc);
  });

  it("ADD SP,r8 flags", () => {
    const {cpu}=mkCpu([0xe8,0x01]); cpu.sp=0x00ff; cpu.step(); expect(cpu.sp).toBe(0x0100); expect((cpu as any).getH()).toBe(true); expect((cpu as any).getC()).toBe(true);
  });

  it("CB timings and SET/RES", () => {
    const {cpu}=mkCpu([0xcb,0xc7]); // SET 0,A
    cpu.a=0x00; cpu.step(); expect(cpu.a).toBe(0x01);
    const {cpu:cpu2}=mkCpu([0xcb,0x87]); cpu2.a=0x01; cpu2.step(); expect(cpu2.a).toBe(0x00); // RES 0,A
  });
});
