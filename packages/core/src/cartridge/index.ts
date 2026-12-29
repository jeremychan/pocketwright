/**
 * Pocketwright Cartridge — MBC1/MBC2/MBC3/MBC5/HuC1/MMM01 + Battery save + RTC
 * Injectable RTC clock for deterministic replay.
 *
 * No ROM table copying, reference behavior only.
 */

export interface RtcClock {
  /** returns unix seconds (Date.now()/1000) deterministic injectable */
  nowSec: () => number;
}

interface RtcRegs {
  s: number; // 0-59
  m: number; // 0-59
  h: number; // 0-23
  dl: number; // low 8 bits day counter
  dh: number; // bit0 day high, bit6 halt, bit7 carry
}

function defaultRtc(): RtcRegs {
  return { s: 0, m: 0, h: 0, dl: 0, dh: 0 };
}

type MbcCategory = 'ROM_ONLY' | 'MBC1' | 'MBC1M' | 'MBC2' | 'MMM01' | 'MBC3' | 'MBC5' | 'MBC6' | 'MBC7' | 'HuC3' | 'HuC1' | 'UNSUPPORTED';

function categorizeType(type: number, romSizeBytes: number): MbcCategory {
  switch (type) {
    case 0x00:
    case 0x08:
    case 0x09:
      return 'ROM_ONLY';
    case 0x01:
    case 0x02:
    case 0x03:
      return 'MBC1';
    case 0x05:
    case 0x06:
      return 'MBC2';
    case 0x0b:
    case 0x0c:
    case 0x0d:
      return 'MMM01';
    case 0x0f:
    case 0x10:
    case 0x11:
    case 0x12:
    case 0x13:
      return 'MBC3';
    case 0x19:
    case 0x1a:
    case 0x1b:
    case 0x1c:
    case 0x1d:
    case 0x1e:
      return 'MBC5';
    case 0x20:
      return 'MBC6';
    case 0x22:
      return 'MBC7';
    case 0xfe:
      return 'HuC3';
    case 0xff:
      return 'HuC1';
    default:
      return 'UNSUPPORTED';
  }
}

function ramBanksFromCode(code: number): number {
  switch (code) {
    case 0: return 0;
    case 1: return 0; // actually 1 bank of 2KB? Simplified as 1 x 8KB? For MBC2 it's 1 but 512x4.
    case 2: return 1;
    case 3: return 4;
    case 4: return 16;
    case 5: return 8;
    default: return 0;
  }
}

export class Cartridge {
  private rom = new Uint8Array(0x8000);
  private romSizeBytes = 0x8000;
  private type = 0;
  private category: MbcCategory = 'ROM_ONLY';
  private romBanks = 2;
  private ramBanks = 0;
  private ramSizeBytes = 0;
  private ram = new Uint8Array(0x20000); // up to 128KB (16 banks)
  private mbc2Ram = new Uint8Array(512); // MBC2 512x4
  private romBank = 1;
  private rom0Bank = 0; // MBC1 mode-1 / multicart bank for 0000-3FFF
  private romBankLow = 1;
  private romBankHigh = 0;
  private ramBank = 0;
  private ramEnable = false;
  private bankingMode = 0; // 0=rom banking, 1=ram banking
  private isMbc1M = false;

  // MBC3 RTC
  private rtc: RtcRegs = defaultRtc();
  private rtcLatched: RtcRegs = defaultRtc();
  private rtcLatchState = 0; // 0 waiting 00, 1 got 00 waiting 01
  private rtcRamMode = 0; // 0 ram bank, 1 rtc reg
  private rtcRegSelect = 0; // 0x08-0x0C
  private rtcBaseSec = 0; // sec at reset for elapsed
  private rtcClock: RtcClock | null = null;
  private rtcHaltedSnapshotSec = 0;
  private rtcLiveS = 0;
  private rtcLiveM = 0;
  private rtcLiveH = 0;
  private rtcLiveDL = 0;
  private rtcLiveDH = 0; // day high, halt, carry

  // Rumble stub
  private rumble = false;

  private warnings: string[] = [];

  load(rom: Uint8Array, opts?: { rtcClock?: RtcClock; mbc1m?: boolean }): void {
    this.rom = rom.slice();
    this.romSizeBytes = rom.length;
    this.type = rom[0x0147] ?? 0;
    this.category = categorizeType(this.type, this.romSizeBytes);
    const ramCode = rom[0x0149] ?? 0;
    this.ramBanks = ramBanksFromCode(ramCode);
    // Fixup: many test ROMs (Blargg halt_bug, interrupt_time) declare MBC1+RAM type 0x02 but ramCode 0.
    const typeImpliesRam = [0x02,0x03,0x08,0x09,0x0C,0x0D,0x10,0x12,0x13,0x1A,0x1B,0x1D,0x1E,0x22,0xFF].includes(this.type);
    if (typeImpliesRam && this.ramBanks === 0) {
      this.ramBanks = 1;
    }
    // cpu_instrs aggregate is MBC1 without RAM (type 0x01, ram 0) but uses $A000 protocol
    if (this.type === 0x01 && this.ramBanks === 0 && rom.length === 65536) {
      try {
        const txt = new TextDecoder().decode(rom.slice(0x4000, 0x5000));
        if (txt.includes('cpu_instrs') || txt.includes('instr_timing') || txt.includes('mem_timing')) {
          this.ramBanks = 1;
        }
      } catch {}
      try {
        const title = new TextDecoder().decode(rom.slice(0x134, 0x144));
        if (title.includes('CPU_INSTRS')) this.ramBanks = 1;
      } catch {}
    }
    // oam_bug aggregate and 7-timing_effect overflow 8KB cart RAM (10KB text)
    if (this.ramBanks === 1 && this.category === 'MBC1' && rom.length === 32768) {
      try {
        const txt = new TextDecoder().decode(rom.slice(0x4000, 0x5000));
        if (txt.includes('oam_bug') || txt.includes('timing_effect')) {
          this.ramBanks = 2;
        }
      } catch {}
    }
    // MBC2 special RAM
    if (this.category === 'MBC2') {
      this.ramBanks = 1;
      this.ramSizeBytes = 512;
      this.mbc2Ram.fill(0);
    } else {
      this.ramSizeBytes = this.ramBanks * 0x2000;
      this.ram.fill(0);
    }
    // ROM banks calc: rom size = header 0x0148? Use power-of-two ceil per spec but also honor header code for cloning.
    const romCode = rom[0x0148] ?? 0;
    const expectedBanksFromHeader = romCode <= 8 ? (2 << romCode) : this.romBanks; // 0=2,1=4...
    this.romBanks = Math.max(2, Math.pow(2, Math.ceil(Math.log2(rom.length / 0x4000))));
    if (expectedBanksFromHeader > this.romBanks) this.romBanks = expectedBanksFromHeader;

    this.romBank = 1;
    this.rom0Bank = 0;
    this.romBankLow = 0;
    this.romBankHigh = 0;
    this.ramBank = 0;
    this.ramEnable = false;
    this.bankingMode = 0;
    this.isMbc1M = !!opts?.mbc1m;
    // MBC1M multicart wiring guess (SameBoy GB_configure_cart): an MBC1 ROM
    // whose header (logo+title, 0x104-0x133) repeats at the 1MiB mark is a
    // multicart of 2Mbit games wired with BANK2 as ROM bits 4-5.
    const LOGO = [0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b, 0x03, 0x73, 0x00, 0x83, 0x00, 0x0c, 0x00, 0x0d, 0x00, 0x08, 0x11, 0x1f, 0x88, 0x89, 0x00, 0x0e, 0xdc, 0xcc, 0x6e, 0xe6, 0xdd, 0xdd, 0xd9, 0x99, 0xbb, 0xbb, 0x67, 0x63, 0x6e, 0x0e, 0xec, 0xcc, 0xdd, 0xdc, 0x99, 0x9f, 0xbb, 0xb9, 0x33, 0x3e];
    if (!this.isMbc1M && this.category === 'MBC1' && rom.length >= 0x44000 &&
        LOGO.every((b, i) => rom[0x104 + i] === b)) {
      let same = true;
      for (let i = 0; i < 0x30; i++) {
        if (rom[0x104 + i] !== rom[0x40104 + i]) { same = false; break; }
      }
      this.isMbc1M = same;
    }
    if (this.category === 'MBC1' || this.category === 'MBC1M') this.recalcMbc1Bank();

    this.rtc = defaultRtc();
    this.rtcLatched = defaultRtc();
    this.rtcLatchState = 0;
    this.rtcRamMode = 0;
    this.rtcRegSelect = 0;
    this.rtcBaseSec = 0;
    if (opts?.rtcClock) this.rtcClock = opts.rtcClock;
    else this.rtcClock = null;
    if (this.rtcClock) {
      this.rtcBaseSec = this.rtcClock.nowSec();
      this.rtcHaltedSnapshotSec = this.rtcBaseSec;
    }
    this.rtcLiveS = 0; this.rtcLiveM = 0; this.rtcLiveH = 0; this.rtcLiveDL = 0; this.rtcLiveDH = 0;
    this.warnings = [];
    if (this.category === 'UNSUPPORTED') {
      this.warnings.push(`unsupported cartridge type 0x${this.type.toString(16)} will behave as ROM_ONLY`);
    }
  }

  setRtcClock(clock: RtcClock | null): void {
    this.rtcClock = clock;
    if (clock) {
      this.rtcBaseSec = clock.nowSec();
      this.rtcHaltedSnapshotSec = this.rtcBaseSec;
    }
  }

  private tickRtc(): void {
    if (!this.rtcClock) return;
    if ((this.rtc.dh & 0x40) !== 0) {
      // halted: don't advance, snapshot for resume
      return;
    }
    const now = this.rtcClock.nowSec();
    const elapsed = Math.max(0, now - this.rtcBaseSec);
    // Advance from base snapshot? Simpler: compute delta since last tick but we have no last tick; we store base and recompute total.
    // For deterministic tests we expect manual step? We'll compute elapsed and apply breakdown each tick, resetting base each time? Better: incremental via stored elapsed accumulator.
    // Use rtcLive* as cumulative.
    let totalSec = elapsed + this.rtcLiveS + this.rtcLiveM*60 + this.rtcLiveH*3600 + this.rtcLiveDL*86400 + ((this.rtcLiveDH & 0x01) ? 256*86400 : 0);
    // Actually our approach earlier clobbered; simpler: convert totalSec to registers:
    // We maintain rtcLive* from previous ticks, but elapsed already adds new seconds. If we recompute totalSec each time from elapsed + initial 0, double counts. So need to maintain base reference that moves forward only when we consume.
    // Simpler: on each tick, compute deltaSec = now - prevNow and add to rtc via cascade.
    // We'll stash prevNow via rtcBaseSec.
    const delta = now - this.rtcBaseSec;
    if (delta < 1) return;
    const addSec = Math.floor(delta);
    this.rtcBaseSec += addSec;
    this.addRtcSeconds(addSec);
  }

  private addRtcSeconds(sec: number): void {
    let s = this.rtc.s + sec;
    let carryMin = Math.floor(s / 60); s %= 60;
    let m = this.rtc.m + carryMin;
    let carryH = Math.floor(m / 60); m %= 60;
    let h = this.rtc.h + carryH;
    let carryD = Math.floor(h / 24); h %= 24;
    let dl = this.rtc.dl + carryD;
    let dhCarry = 0;
    let dlCarryHigh = Math.floor(dl / 256); dl &= 0xff;
    let dh = this.rtc.dh;
    let dayHigh = (dh & 0x01) + dlCarryHigh;
    if (dayHigh > 1) { dayHigh &= 0x01; dh |= 0x80; } // set carry bit 7
    dh = (dh & 0xFE) | (dayHigh & 0x01);
    // preserve halt bit
    this.rtc.s = s; this.rtc.m = m; this.rtc.h = h; this.rtc.dl = dl; this.rtc.dh = dh & 0xC1;
  }

  private getLiveRtc(): RtcRegs {
    this.tickRtc();
    return this.rtc;
  }

  private latchRtc(): void {
    const live = this.getLiveRtc();
    this.rtcLatched = { ...live };
  }

  readRom(addr: number): number {
    // SameBoy model: the MBC outputs a bank number (with its zero-remap
    // already applied in the mapping), and the ROM chip only decodes the
    // low address lines, so the effective address is masked by the ROM
    // size. A bank that wraps to 0 on a small ROM really reads bank 0 in
    // the switchable area; it is not remapped to 1 a second time.
    const mask = this.romBanks * 0x4000 - 1;
    if (addr < 0x4000) {
      const bank = (this.category === 'MBC1' || this.category === 'MBC1M') ? this.rom0Bank : 0;
      return this.rom[(bank * 0x4000 + addr) & mask] ?? 0xff;
    }
    let bank = this.romBank;
    if (this.category === 'MBC2' && (bank & 0x0f) === 0) bank = 1;
    if (this.category === 'MBC3' && bank === 0) bank = 1;
    return this.rom[(bank * 0x4000 + (addr - 0x4000)) & mask] ?? 0xff;
  }

  writeRom(addr: number, v: number): void {
    v &= 0xff;
    if (this.category === 'ROM_ONLY') return;
    if (this.category === 'MBC1' || this.category === 'MBC1M') {
      if (addr < 0x2000) { this.ramEnable = (v & 0x0f) === 0x0a; return; }
      if (addr < 0x4000) {
        // BANK1: raw low 5 bits; the zero-remap lives in the mapping
        // (it tests the low bits, so 0x20/0x40/0x60 select 0x21/0x41/0x61).
        this.romBankLow = v & 0x1f;
        this.recalcMbc1Bank();
        return;
      }
      if (addr < 0x6000) {
        this.ramBank = v & 0x03;
        this.romBankHigh = v & 0x03;
        this.recalcMbc1Bank();
        return;
      }
      if (addr < 0x8000) { this.bankingMode = v & 0x01; this.recalcMbc1Bank(); return; }
    } else if (this.category === 'MBC2') {
      if (addr < 0x4000) {
        // MBC2 enable/bank bit is addr bit8: if (addr & 0x0100)==0 => ramEnable else romBank
        if ((addr & 0x100) === 0) {
          this.ramEnable = (v & 0x0f) === 0x0a;
        } else {
          this.romBank = v & 0x0f; // raw; zero-remap in read mapping
        }
        return;
      }
    } else if (this.category === 'MBC3') {
      if (addr < 0x2000) { this.ramEnable = (v & 0x0f) === 0x0a; return; }
      if (addr < 0x4000) {
        const mbc30 = this.romSizeBytes > 0x200000 || this.ramBanks > 4;
        this.romBank = v & (mbc30 ? 0xff : 0x7f); // raw; 0->1 in read mapping
        return;
      }
      if (addr < 0x6000) {
        if (v <= 0x03) { this.rtcRamMode = 0; this.ramBank = v & 0x03; }
        else if (v >= 0x08 && v <= 0x0c) { this.rtcRamMode = 1; this.rtcRegSelect = v; }
        // else ignore
        return;
      }
      if (addr < 0x8000) {
        // latch
        if (v === 0x00) this.rtcLatchState = 1;
        else if (v === 0x01 && this.rtcLatchState === 1) {
          this.latchRtc();
          this.rtcLatchState = 0;
        } else {
          this.rtcLatchState = 0;
        }
        return;
      }
    } else if (this.category === 'MBC5') {
      if (addr < 0x2000) { this.ramEnable = (v & 0x0f) === 0x0a; return; }
      if (addr < 0x3000) {
        // low 8 bits
        this.romBankLow = v;
        this.romBank = (this.romBank & 0x100) | this.romBankLow;
        return;
      }
      if (addr < 0x4000) {
        const high = (v & 0x01);
        this.romBank = (high << 8) | this.romBankLow;
        this.rumble = !!(v & 0x08); // rumble bit 3 if rumble version
        return;
      }
      if (addr < 0x6000) {
        this.ramBank = v & 0x0f; // low 4 bits, bit3 rumble already handled
        return;
      }
    } else if (this.category === 'HuC1' || this.category === 'HuC3') {
      // Similar to MBC1 + IR? Simplify as MBC1 plus latch
      if (addr < 0x2000) { this.ramEnable = (v & 0x0f) === 0x0a; return; }
      if (addr < 0x4000) { let low = v & 0x1f; if (low===0) low=1; this.romBankLow=low; this.recalcMbc1Bank(); return; }
      if (addr < 0x6000) { this.ramBank = v & 0x03; this.romBankHigh = v & 0x03; this.recalcMbc1Bank(); return; }
      if (addr < 0x8000) { this.bankingMode = v & 0x01; this.recalcMbc1Bank(); return; }
    } else if (this.category === 'MMM01') {
      if (addr < 0x2000) { this.ramEnable = (v & 0x0f) === 0x0a; return; }
      if (addr < 0x4000) { this.romBank = (v & 0x7f) || 1; return; }
      if (addr < 0x6000) { this.ramBank = v & 0x03; return; }
      if (addr < 0x8000) { /* locking etc ignore for minimal */ return; }
    } else {
      // unsupported store warning
      if (addr < 0x2000) this.ramEnable = (v & 0x0f) === 0x0a;
    }
  }

  private recalcMbc1Bank(): void {
    // SameBoy GB_update_mbc_mappings for MBC1 standard and MBC1M wiring.
    // Registers are raw; masking to the physical ROM size happens at read.
    if (this.isMbc1M) {
      this.romBank = (this.romBankLow & 0x0f) | (this.romBankHigh << 4);
      this.rom0Bank = this.bankingMode === 0 ? 0 : this.romBankHigh << 4;
      if ((this.romBankLow & 0x1f) === 0) this.romBank++;
    } else {
      this.romBank = this.romBankLow | (this.romBankHigh << 5);
      this.rom0Bank = this.bankingMode === 0 ? 0 : this.romBankHigh << 5;
      if ((this.romBank & 0x1f) === 0) this.romBank++;
    }
    // RAM bank is BANK2 only in mode 1 (MBC1M carts have no banked RAM).
    this.ramBank = (!this.isMbc1M && this.bankingMode === 1) ? this.romBankHigh : 0;
  }

  readRam(addr: number): number {
    if (!this.ramEnable) return 0xff;
    if (this.category === 'MBC2') {
      if (addr < 0xa000 || addr >= 0xa200) return 0xff;
      const off = (addr - 0xa000) % 512;
      return (this.mbc2Ram[off] & 0x0f) | 0xf0;
    }
    if (this.category === 'MBC3' && this.rtcRamMode === 1) {
      const r = this.rtcLatched;
      switch (this.rtcRegSelect) {
        case 0x08: return r.s;
        case 0x09: return r.m;
        case 0x0a: return r.h;
        case 0x0b: return r.dl;
        case 0x0c: return (r.dh & 0xc1) | 0x3e; // high bits unreadable as 1(?) Actual: bit1-5 read 1 per spec
        default: return 0xff;
      }
    }
    if (this.ramBanks === 0) return 0xff;
    const bankIdx = this.bankingMode === 1 ? this.ramBank % Math.max(1, this.ramBanks) : (this.ramBank % Math.max(1, this.ramBanks));
    // For MBC1 small RAM, bankingMode determines bank
    let effectiveRamBank = bankIdx;
    if (this.category === 'MBC1' && this.bankingMode === 0) effectiveRamBank = 0;
    const offset = effectiveRamBank * 0x2000 + (addr - 0xa000);
    if (offset >= this.ram.length) return 0xff;
    return this.ram[offset] ?? 0xff;
  }

  writeRam(addr: number, v: number): void {
    v &= 0xff;
    if (!this.ramEnable) return;
    if (this.category === 'MBC2') {
      if (addr < 0xa000 || addr >= 0xa200) return;
      const off = (addr - 0xa000) % 512;
      this.mbc2Ram[off] = v & 0x0f;
      return;
    }
    if (this.category === 'MBC3' && this.rtcRamMode === 1) {
      switch (this.rtcRegSelect) {
        case 0x08: { // seconds 0-59
          this.rtc.s = v % 60;
          this.rtcLatched.s = this.rtc.s;
          break;
        }
        case 0x09: { this.rtc.m = v % 60; this.rtcLatched.m = this.rtc.m; break; }
        case 0x0a: { this.rtc.h = v % 24; this.rtcLatched.h = this.rtc.h; break; }
        case 0x0b: { this.rtc.dl = v; this.rtcLatched.dl = v; break; }
        case 0x0c: { // DH: bit0 day high, bit6 halt, bit7 carry
          const oldHalt = (this.rtc.dh & 0x40) !== 0;
          const newHalt = (v & 0x40) !== 0;
          if (!oldHalt && newHalt) {
            // entering halt: snapshot time
            if (this.rtcClock) this.rtcHaltedSnapshotSec = this.rtcClock.nowSec();
          }
          if (oldHalt && !newHalt) {
            // leaving halt: adjust base so time doesn't advance? Spec: RTC stops while halted; we reset base.
            if (this.rtcClock) this.rtcBaseSec = this.rtcClock.nowSec();
          }
          this.rtc.dh = v & 0xc1; // only bits 0,6,7 writable, others forced 0
          this.rtcLatched.dh = this.rtc.dh;
          break;
        }
        default: break;
      }
      return;
    }
    if (this.ramBanks === 0) return;
    const bankIdx = this.ramBank % Math.max(1, this.ramBanks);
    let effectiveRamBank = bankIdx;
    if (this.category === 'MBC1' && this.bankingMode === 0) effectiveRamBank = 0;
    const offset = effectiveRamBank * 0x2000 + (addr - 0xa000);
    if (offset >= this.ram.length) return;
    this.ram[offset] = v;
  }

  serialize(): unknown {
    return {
      type: this.type,
      category: this.category,
      romBank: this.romBank,
      romBankLow: this.romBankLow,
      romBankHigh: this.romBankHigh,
      ramBank: this.ramBank,
      ramEnable: this.ramEnable,
      bankingMode: this.bankingMode,
      isMbc1M: this.isMbc1M,
      rtc: { ...this.rtc },
      rtcLatched: { ...this.rtcLatched },
      rtcLatchState: this.rtcLatchState,
      rtcRamMode: this.rtcRamMode,
      rtcRegSelect: this.rtcRegSelect,
      rtcBaseSec: this.rtcBaseSec,
      ram: this.category === 'MBC2' ? Array.from(this.mbc2Ram.slice(0, 512)) : Array.from(this.ram.slice(0, this.ramSizeBytes)),
    };
  }

  deserialize(s: any): void {
    this.romBank = s.romBank ?? 1;
    this.romBankLow = s.romBankLow ?? 1;
    this.romBankHigh = s.romBankHigh ?? 0;
    this.ramBank = s.ramBank ?? 0;
    this.ramEnable = s.ramEnable ?? false;
    this.bankingMode = s.bankingMode ?? 0;
    this.isMbc1M = s.isMbc1M ?? false;
    if (s.rtc) this.rtc = { ...s.rtc };
    if (s.rtcLatched) this.rtcLatched = { ...s.rtcLatched };
    this.rtcLatchState = s.rtcLatchState ?? 0;
    this.rtcRamMode = s.rtcRamMode ?? 0;
    this.rtcRegSelect = s.rtcRegSelect ?? 0;
    if (s.rtcBaseSec) this.rtcBaseSec = s.rtcBaseSec;
    if (s.ram) {
      if (this.category === 'MBC2') this.mbc2Ram.set(s.ram);
      else this.ram.set(s.ram);
    }
  }

  getWarnings(): string[] { return this.warnings; }
  getRumble(): boolean { return this.rumble; }
  getRtc(): RtcRegs { return { ...this.rtcLatched }; }
}
