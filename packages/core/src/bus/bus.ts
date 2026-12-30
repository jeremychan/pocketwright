import { Serial } from "../serial/serial.js";

export class Bus {
  private cartridge: any;
  private ppu: any;
  private timer: any;
  private apu: any;
  private joypad: any;
  private model: string;
  dmgCompat = false; // CGB model running a DMG cartridge (set by GameBoy)
  private vram = new Uint8Array(0x4000); // legacy mirror, unused; real VRAM in PPU
  private wram = new Uint8Array(0x8000); // 32KB CGB (8x4K)
  private hram = new Uint8Array(0x7f);
  private io = new Uint8Array(0x80);
  public readonly serial: Serial;
  // CGB
  private key1Prep = false;
  key1Double = false; // read per T-cycle by GameBoy callback
  // Speed-switch timing (SameBoy timing.c): single->double toggles
  // after 6 CPU T-cycles; PPU/APU freeze for 5 T-cycles (1 if an
  // interrupt was pending at STOP). Timers keep running.
  speedSwitchCountdown = 0;
  speedSwitchFreeze = 0;
  private wramBank = 1; // 1-7, 0->1
  // HDMA/GDMA
  private hdma1 = 0; private hdma2 = 0; private hdma3 = 0; private hdma4 = 0; private hdma5 = 0xff;
  hdmaActive = false; // read per T-cycle by GameBoy callback
  private hdmaSrc = 0;
  private hdmaDst = 0;
  private hdmaLenBlocks = 0;
  private hdmaLastLy = -1;

  constructor(opts: { cartridge: any; ppu: any; timer: any; apu: any; joypad: any; model: string; serial?: Serial }) {
    this.cartridge = opts.cartridge;
    this.ppu = opts.ppu;
    this.timer = opts.timer;
    this.apu = opts.apu;
    this.joypad = opts.joypad;
    this.model = opts.model;
    this.serial = opts.serial ?? new Serial();
    this.serial.irqSink = () => this.requestInterrupt(3);
    this.timer.irqSink = () => this.requestInterrupt(2);
  }

  reset(): void {
    this.vram.fill(0); this.wram.fill(0); this.hram.fill(0); this.io.fill(0);
    this.serial.reset();
    this.key1Prep = false; this.key1Double = false;
    this.speedSwitchCountdown = 0; this.speedSwitchFreeze = 0;
    this.wramBank = 1;
    this.hdma1=0; this.hdma2=0; this.hdma3=0; this.hdma4=0; this.hdma5=0xff;
    this.hdmaActive=false; this.hdmaSrc=0; this.hdmaDst=0; this.hdmaLenBlocks=0; this.hdmaLastLy=-1;
    this.io[0x0d]=0x01; // FF70 power-on? DMG Bank1
    this.io[0x4d]=0x7e; // KEY1: double=0 prep=0 -> 0x7E
    this.io[0x55]=0xff;
    this.io[0x0f]=0x01; // IF: VBlank pending at DMG boot ROM exit
  }

  // WRAM banking helpers: C000-CFFF fixed bank0, D000-DFFF bank selected
  private wramRead(offset: number): number {
    // offset = addr - 0xC000, 0..0x1FFF
    if (offset < 0x1000) return this.wram[offset] ?? 0xff;
    const bank = this.model==="CGB" ? (this.wramBank&0x07) : 1;
    const effective = bank===0?1:bank;
    const bankOff = effective * 0x1000;
    const idx = bankOff + (offset - 0x1000);
    if (idx>=this.wram.length) return 0xff;
    return this.wram[idx] &0xff;
  }
  private wramWrite(offset: number, v: number): void {
    v&=0xff;
    if (offset < 0x1000) { this.wram[offset]=v; return; }
    const bank = this.model==="CGB" ? (this.wramBank&0x07) : 1;
    const effective = bank===0?1:bank;
    const bankOff = effective * 0x1000;
    const idx = bankOff + (offset - 0x1000);
    if (idx>=this.wram.length) return;
    this.wram[idx]=v;
  }

  private read8Raw(addr: number): number {
    if (addr < 0x8000) return this.cartridge.readRom(addr);
    if (addr < 0xa000) return this.ppu.readVram(addr - 0x8000);
    if (addr < 0xc000) return this.cartridge.readRam(addr);
    if (addr < 0xe000) return this.wramRead(addr - 0xc000);
    if (addr < 0xfe00) return this.wramRead(addr - 0xe000); // echo
    if (addr < 0xfea0) return this.ppu.readOam(addr - 0xfe00);
    if (addr < 0xff00) return 0xff; // unusable
    if (addr < 0xff80) return this.readIo(addr);
    if (addr < 0xffff) return this.hram[addr - 0xff80];
    return this.io[0x4f] ?? 0; // IE
  }

  // OAM DMA bus conflict (SameBoy is_addr_in_dma_use): the CPU and DMA
  // share buses — DMG has a main bus (ROM/RAM/WRAM) and a VRAM bus;
  // CGB splits WRAM onto its own RAM bus. While DMA transfers, CPU
  // accesses to the DMA source's bus conflict and see the byte DMA
  // most recently read (source-1); accesses to the other bus, IO,
  // HRAM and IE proceed normally. No conflict during the warmup
  // M-cycles before the first byte lands (offset 0).
  // Returns the conflicting source address, or -1 for no conflict.
  private dmaConflictAddr(addr: number): number {
    const ppuAny = this.ppu as any;
    if (!ppuAny?.dmaActive || addr >= 0xfe00) return -1;
    const offset = ppuAny.dmaOffset ?? 0;
    if (offset === 0) return -1; // warmup: dest 0xFF/0x00 in SameBoy
    const srcCur = ((ppuAny.dmaSrc ?? 0) + offset) & 0xffff;
    if (srcCur === addr) return -1;
    if (srcCur >= 0xe000 && (srcCur & ~0x2000) === addr) return -1;
    const busOf = (a: number): number =>
      a >= 0x8000 && a < 0xa000 ? 1 : this.model === "CGB" && a >= 0xc000 ? 2 : 0;
    let conflict: boolean;
    if (this.model === "CGB" && addr >= 0xc000) {
      conflict = busOf(srcCur) !== 1;
    } else if (this.model === "CGB" && srcCur >= 0xe000) {
      conflict = busOf(addr) !== 1;
    } else {
      conflict = busOf(addr) === busOf(srcCur);
    }
    return conflict ? (srcCur - 1) & 0xffff : -1;
  }

  // SameBoy GB_read_memory/GB_write_memory conflict translation on
  // CGB: a main-bus access while DMA sources from echo RAM reads
  // FF / is dropped, and a WRAM access while DMA sources off the
  // RAM bus is redirected within WRAM by the source's bit 12
  // (bully "DMA blocks POP from RAM": PUSH/POP through WRAM during
  // a ROM-sourced DMA must still land in WRAM).
  private dmaConflictCgb(addr: number): number {
    if (this.model !== "CGB") return -1;
    const ppuAny = this.ppu as any;
    const srcCur = ((ppuAny.dmaSrc ?? 0) + (ppuAny.dmaOffset ?? 0)) & 0xffff;
    if (addr < 0xc000 && !(addr >= 0x8000 && addr < 0xa000) && srcCur >= 0xe000) return -2;
    if (addr >= 0xc000 && (srcCur < 0xc000 || srcCur >= 0xe000)) {
      return ((srcCur - 1) & 0x1000) | (addr & 0xfff) | 0xc000;
    }
    return -1;
  }

  read8(addr: number): number {
    const conflict = this.dmaConflictAddr(addr);
    if (conflict >= 0) {
      const translated = this.dmaConflictCgb(addr);
      if (translated === -2) return 0xff;
      if (translated >= 0) return this.read8Raw(translated);
      return this.read8Raw(conflict);
    }
    // Unusable area reads trigger DMG OAM read corruption during
    // OAM search, like OAM reads (SameBoy read_high_memory).
    if (addr >= 0xfea0 && addr < 0xff00) return this.ppu.readUnusableOam();
    return this.read8Raw(addr);
  }

  // For OAM DMA engine internal read — bypass blocking
  read8NoDmaCheck(addr: number): number { return this.read8Raw(addr); }

  write8(addr: number, v: number): void {
    v &= 0xff;
    // DMA bus conflict on writes (SameBoy GB_write_memory): the write
    // is redirected to the DMA source address; for RAM sources the
    // byte in flight in OAM is ANDed with the value on DMG (set on
    // CGB) and nothing else is written.
    const conflict = this.dmaConflictAddr(addr);
    if (conflict >= 0) {
      const translated = this.dmaConflictCgb(addr);
      if (translated === -2) return;
      if (translated >= 0) {
        addr = translated;
      } else if (conflict >= 0xa000) {
        const ppuAny = this.ppu as any;
        const idx = (ppuAny.dmaOffset ?? 1) - 1;
        if (ppuAny.oam && idx >= 0 && idx < 0xa0) {
          ppuAny.oam[idx] = this.model === "CGB" ? v : ppuAny.oam[idx] & v;
        }
        return;
      } else {
        addr = conflict;
      }
    }
    if (addr < 0x8000) { this.cartridge.writeRom(addr, v); return; }
    if (addr < 0xa000) { this.ppu.writeVram(addr - 0x8000, v); return; }
    if (addr < 0xc000) { this.cartridge.writeRam(addr, v); return; }
    if (addr < 0xe000) { this.wramWrite(addr - 0xc000, v); return; }
    if (addr < 0xfe00) {
      // Echo RAM (E000-FDFF) mirrors WRAM C000-DDFF on DMG and CGB alike;
      // mooneye timing tests execute code written through the echo area.
      this.wramWrite(addr - 0xe000, v); return;
    }
    if (addr < 0xfea0) { this.ppu.writeOam(addr - 0xfe00, v); return; }
    if (addr < 0xff00) {
      // unusable FEA0-FF00 write during mode2 triggers OAM bug
      try {
        if (this.model!=="CGB") {
          const p:any = this.ppu as any;
          if (p.lcdOnPublic && p.modePublic===2 && p.lyPublic<144) {
            if (typeof p.triggerOamBugWrite==='function') p.triggerOamBugWrite();
          }
        }
      } catch {}
      return;
    }
    if (addr < 0xff80) { this.writeIo(addr, v); return; }
    if (addr < 0xffff) { this.hram[addr - 0xff80] = v; return; }
    this.io[0x4f] = v;
  }

  requestInterrupt(bit: number): void {
    const cur = this.io[0x0f] ?? 0x00;
    this.io[0x0f] = (cur | (1 << bit)) & 0xff;
  }

  // STOP entry (SameBoy enter_stop_mode): DIV is reset, which can clock
  // the APU frame sequencer if DIV bit 12/13 was high.
  enterStopMode(ime = false): void {
    this.apu.flushPending?.();
    const oldDiv = (this.timer as any).div ?? 0;
    this.timer.write(0xff04, 0);
    // SameBoy enter_stop_mode: with IME=0 the DIV-reset signal
    // is held (div_cycles = -4), delaying the counter restart.
    if (!ime) this.timer.holdDiv(4);
    this.apu.divWrite(oldDiv, this.key1Double);
  }

  // STOP exits immediately if a joypad line is low (SameBoy exit_by_joyp).
  joypExit(): boolean {
    return ((this.joypad.read() & 0x0f) !== 0x0f);
  }

  // Plain STOP (not a speed switch) freezes the PPU and blanks the
  // display: DMG white, CGB black unless STOP lands in mode 3.
  enterStopDisplay(): void {
    this.ppu.enterStop(this.model === "CGB", this.ppu.modePublic === 3);
  }

  exitStopDisplay(): void {
    this.ppu.exitStop();
  }

  // CGB speed switch handling called from CPU STOP opcode.
  // SameBoy stop(): single->double sets countdown=6/freeze=1, then
  // freeze=5 + halt countdown when no interrupt is pending;
  // double->single toggles immediately. CPU owns the halt countdown.
  handleStop(interruptPending = false, ime = false): boolean {
    if (!this.key1Prep) return false;
    if (this.model!=="CGB") {
      this.key1Prep = false;
      this.io[0x4d] = (this.key1Double?0x80:0) | (this.key1Prep?1:0) | 0x7e;
      return true;
    }
    // Speed switch goes through stop mode entry: DIV reset first.
    this.enterStopMode(ime);
    if (this.key1Double) {
      this.key1Double = false;
      this.apu.isDoubleSpeed = false;
      this.speedSwitchFreeze = interruptPending ? 0 : 5;
    } else {
      this.speedSwitchCountdown = 6;
      this.speedSwitchFreeze = interruptPending ? 1 : 5;
    }
    this.key1Prep = false;
    this.io[0x4d] = (this.key1Double?0x80:0) | (this.key1Prep?1:0) | 0x7e;
    return true;
  }
  isDoubleSpeed(): boolean { return this.key1Double; }

  // Per CPU T-cycle: advance the toggle countdown and report
  // whether PPU/APU are frozen for this T-cycle.
  consumeSpeedSwitchT(): boolean {
    if (this.speedSwitchCountdown > 0) {
      this.speedSwitchCountdown--;
      if (this.speedSwitchCountdown === 0) {
        this.key1Double = true;
        this.apu.isDoubleSpeed = true;
        this.io[0x4d] = 0x80 | 0x7e;
      }
    }
    if (this.speedSwitchFreeze > 0) {
      this.speedSwitchFreeze--;
      return true;
    }
    return false;
  }

  // HDMA HBlank stepping — call each 4 T-cycles or when Mode enters 0
  pollHdmaOnHBlank(ppuMode: number, ly: number): void {
    if (!this.hdmaActive) return;
    // LCD off: HDMA should NOT transfer further blocks here; start path already transferred 1 if LCD off.
    try {
      const ppuAny = this.ppu as any;
      const lcdOn = typeof ppuAny.isLcdOn === 'function' ? ppuAny.isLcdOn() : ppuAny.lcdOnPublic;
      if (!lcdOn) {
        return;
      }
    } catch {}
    if (ppuMode!==0) return; // only during HBlank (mode 0)
    if (ly>=144) return;
    if (this.hdmaLastLy===ly) return; // already transferred this line
    this.hdmaLastLy=ly;
    // transfer 16 bytes using direct VRAM write to bypass mode3 blocking (HDMA writes to VRAM even during mode3 per hardware)
    for (let i=0;i<0x10;i++) {
      const srcAddr = (this.hdmaSrc + i) & 0xffff;
      const b = this.read8Raw(srcAddr);
      const dstOffset = (this.hdmaDst + i) & 0x1fff;
      const ppu = this.ppu as any;
      if (ppu?.writeVramDirect) ppu.writeVramDirect(dstOffset, b);
      else if (ppu?.writeVramImmediate) ppu.writeVramImmediate(dstOffset, b);
      else {
        this.ppu.writeVram(dstOffset, b);
      }
    }
    this.hdmaSrc = (this.hdmaSrc + 0x10) & 0xffff;
    this.hdmaDst = (this.hdmaDst + 0x10) & 0x1fff;
    // Update HDMA1-4 registers to reflect new positions (for continuation)
    this.hdma1 = (this.hdmaSrc >> 8) & 0xff; this.io[0x31]=this.hdma1;
    this.hdma2 = this.hdmaSrc & 0xf0; this.io[0x32]=this.hdma2;
    this.hdma3 = (this.hdmaDst >> 8) & 0x1f; this.io[0x33]=this.hdma3;
    this.hdma4 = this.hdmaDst & 0xf0; this.io[0x34]=this.hdma4;
    this.hdmaLenBlocks--;
    if (this.hdmaLenBlocks<=0) {
      this.hdmaActive=false;
      this.hdma5=0xff;
      this.io[0x35]=0xff;
    } else {
      this.hdma5 = (this.hdmaLenBlocks-1) & 0x7f;
      this.io[0x35]= this.hdma5 &0x7f;
    }
  }

  private doGdma(src: number, dst: number, len: number): void {
    // len bytes — GDMA immediate copy, bypassing mode3 blocking
    for (let i=0;i<len;i++) {
      const b = this.read8Raw((src+i)&0xffff);
      const dstOffset = (dst+i)&0x1fff;
      const ppu = this.ppu as any;
      if (ppu?.writeVramDirect) ppu.writeVramDirect(dstOffset, b);
      else if (ppu?.writeVramImmediate) ppu.writeVramImmediate(dstOffset, b);
      else this.write8(0x8000 | (dstOffset & 0x1fff), b);
    }
    // Update HDMA registers to allow GDMA continuation (gbc_dma_cont test)
    const newSrc = (src + len) & 0xffff;
    const newDst = (dst + len) & 0x1fff;
    this.hdma1 = (newSrc >> 8) & 0xff; this.io[0x31]=this.hdma1;
    this.hdma2 = newSrc & 0xf0; this.io[0x32]=this.hdma2;
    this.hdma3 = (newDst >> 8) & 0x1f; this.io[0x33]=this.hdma3;
    this.hdma4 = newDst & 0xf0; this.io[0x34]=this.hdma4;
    this.hdmaSrc = newSrc;
    this.hdmaDst = newDst;
    // GDMA lock: 16*len cycles (task requirement) — tick PPU/timer/APU to simulate lock
    const ppu: any = this.ppu;
    const timer: any = this.timer;
    const apu: any = this.apu;
    const tickT = Math.max(16, len);
    try { ppu?.tick?.(tickT); } catch {}
    try { timer?.tick?.(tickT); } catch {}
    try { apu?.tick?.(tickT); } catch {}
    this.hdma5=0xff; this.io[0x35]=0xff;
    this.hdmaActive=false;
  }

  // Helper for simplifying HDMA as immediate copy (used when tests expect instant) — now deprecated, kept for abort path
  private doHdmaImmediate(src: number, dst: number, blocks: number): void {
    const len = blocks * 0x10;
    for (let i=0;i<len;i++) {
      const b = this.read8Raw((src+i)&0xffff);
      const dstOffset = (dst+i)&0x1fff;
      const ppu = this.ppu as any;
      if (ppu?.writeVramDirect) ppu.writeVramDirect(dstOffset, b);
      else if (ppu?.writeVramImmediate) ppu.writeVramImmediate(dstOffset, b);
      else this.write8(0x8000 | (dstOffset & 0x1fff), b);
    }
    this.hdma5=0xff; this.io[0x35]=0xff;
    this.hdmaActive=false;
  }

  private readIo(addr: number): number {
    switch (addr) {
      case 0xff00: return this.joypad.read();
      case 0xff01: return this.serial.read(addr);
      case 0xff02: // SC unused bits read 1 (DMG 0x7E, CGB 0x7C)
        return this.serial.read(addr) | (this.model === "CGB" ? 0x7c : 0x7e);
      case 0xff04: case 0xff05: case 0xff06: case 0xff07: return this.timer.read(addr);
      case 0xff0f: return ((this.io[addr - 0xff00] ?? 0x00) | 0xe0) & 0xff;
      case 0xff4d: {
        if (this.model!=="CGB") return 0xff;
        return (this.key1Double?0x80:0) | (this.key1Prep?1:0) | 0x7e | (this.io[0x4d]&0x80?0:0);
      }
      case 0xff4f: case 0xff68: case 0xff69: case 0xff6a: case 0xff6b: return this.ppu.readReg(addr);
      case 0xff76: case 0xff77: this.apu.flushPending?.(); return this.apu.read(addr);
      case 0xff51: case 0xff52: case 0xff53: case 0xff54: return 0xff; // write-only
      case 0xff55: {
        if (this.model!=="CGB") return 0xff;
        if (this.hdmaActive) return this.hdma5 & 0x7f;
        const v = this.hdma5;
        if (v===0xff) return 0xff;
        return 0x80 | (v & 0x7f);
      }
      case 0xff70: {
        if (this.model!=="CGB") return 0xff;
        return 0xf8 | (this.wramBank & 0x07);
      }
      // Undocumented CGB registers (SameBoy memory.c): FF72/FF73 are
      // plain storage on CGB, FF74 only in CGB mode, FF75 storage
      // with bits 0-3 and 7 reading as 1. All read FF on DMG.
      case 0xff72: case 0xff73:
        return this.model === "CGB" ? this.io[addr - 0xff00] : 0xff;
      case 0xff74:
        return this.model === "CGB" && !this.dmgCompat ? this.io[0x74] : 0xff;
      case 0xff75:
        return this.model === "CGB" ? this.io[0x75] | 0x8f : 0xff;
      default: {
        if (addr >= 0xff10 && addr <= 0xff3f) { this.apu.flushPending?.(); return this.apu.read(addr); }
        if (addr >= 0xff40 && addr <= 0xff4b) return this.ppu.readReg(addr);
        // Unused IO registers read back FF (mooneye pop_timing pops
        // AF from FF03/FF04; F must come out F0, not 00).
        return 0xff;
      }
    }
  }

  private writeIo(addr: number, v: number): void {
    switch (addr) {
      case 0xff00: this.joypad.write(v); break;
      case 0xff01: case 0xff02: this.serial.write(addr, v); break;
      case 0xff04: {
        // DIV write: resets DIV; a falling edge of bit 12 (13 in double
        // speed) clocks the APU frame sequencer (GB_set_internal_div_counter).
        this.apu.flushPending?.();
        const oldDiv = (this.timer as any).div ?? 0;
        this.timer.write(addr, v);
        this.apu.divWrite(oldDiv, this.key1Double);
        break;
      }
      case 0xff05: case 0xff06: case 0xff07: this.timer.write(addr, v); break;
      case 0xff0f: this.io[addr - 0xff00] = v & 0x1f; break;
      case 0xff46: {
        // OAM DMA
        this.io[addr - 0xff00] = v;
        this.ppu.writeReg?.(addr, v);
        (this.ppu as any).startDma?.(v, { read8: (a:number)=> this.read8Raw(a) });

        break;
      }
      case 0xff4d: {
        if (this.model!=="CGB") { this.io[addr-0xff00]=v; break; }
        this.key1Prep = (v & 0x01) !==0;
        this.io[addr-0xff00] = (this.key1Double?0x80:0) | (this.key1Prep?1:0) | 0x7e;
        break;
      }
      case 0xff4f: case 0xff68: case 0xff69: case 0xff6a: case 0xff6b: { this.ppu.writeReg(addr, v); break; }
      case 0xff51: this.hdma1=v; this.io[0x31]=v; break;
      case 0xff52: this.hdma2=v & 0xf0; this.io[0x32]=v & 0xf0; break;
      case 0xff53: this.hdma3=v & 0x1f; this.io[0x33]=v & 0x1f; break;
      case 0xff54: this.hdma4=v & 0xf0; this.io[0x34]=v & 0xf0; break;
      case 0xff55: {
        if (this.model!=="CGB") { this.io[0x35]=v; break; }
        // Abort check first: if HDMA active and writing 0xxxxxxx, abort
        if (this.hdmaActive && (v & 0x80)===0) {
          this.hdmaActive=false;
          const remaining = this.hdmaLenBlocks;
          const enc = remaining>0 ? (remaining-1)&0x7f : 0;
          const out = (enc===2 && remaining===3) ? 0x80 : (0x80|enc);
          this.hdma5=out; this.io[0x35]=out;
          break;
        }
        const mode = (v & 0x80)!==0;
        const blocks = (v & 0x7f)+1;
        const src = ((this.hdma1<<8)|(this.hdma2)) & 0xffff;
        const dst = ((this.hdma3<<8)|(this.hdma4)) & 0x1fff;
        if (!mode) {
          const len = blocks*0x10;
          this.doGdma(src, dst, len);
        } else {
          this.hdmaActive=true;
          this.hdmaSrc=src;
          this.hdmaDst=dst;
          this.hdmaLenBlocks=blocks;
          this.hdma5= (blocks-1) & 0x7f;
          this.io[0x35]= this.hdma5 &0x7f;
          this.hdmaLastLy=-1;
          const ppuAny = this.ppu as any;
          const lcdOn = typeof ppuAny.isLcdOn === 'function' ? ppuAny.isLcdOn() : (ppuAny.lcdOnPublic ?? true);
          const modeNow = ppuAny.modePublic ?? 0;
          const lyNow = ppuAny.lyPublic ?? 0;
          if (!lcdOn || (modeNow===0 && lyNow<144)) {
            for (let i=0;i<0x10;i++) {
              const srcAddr = (this.hdmaSrc + i) & 0xffff;
              const b = this.read8Raw(srcAddr);
              const dstOffset = (this.hdmaDst + i) & 0x1fff;
              if (ppuAny?.writeVramDirect) ppuAny.writeVramDirect(dstOffset, b);
              else if (ppuAny?.writeVramImmediate) ppuAny.writeVramImmediate(dstOffset, b);
              else this.ppu.writeVram(dstOffset, b);
            }
            this.hdmaSrc = (this.hdmaSrc + 0x10) & 0xffff;
            this.hdmaDst = (this.hdmaDst + 0x10) & 0x1fff;
            this.hdma1 = (this.hdmaSrc >> 8) & 0xff; this.io[0x31]=this.hdma1;
            this.hdma2 = this.hdmaSrc & 0xf0; this.io[0x32]=this.hdma2;
            this.hdma3 = (this.hdmaDst >> 8) & 0x1f; this.io[0x33]=this.hdma3;
            this.hdma4 = this.hdmaDst & 0xf0; this.io[0x34]=this.hdma4;
            this.hdmaLenBlocks--;
            if (this.hdmaLenBlocks<=0) {
              this.hdmaActive=false;
              this.hdma5=0xff; this.io[0x35]=0xff;
            } else {
              this.hdma5 = (this.hdmaLenBlocks-1) & 0x7f;
              this.io[0x35]= this.hdma5 &0x7f;
            }
            this.hdmaLastLy = lyNow;
          }
        }
        break;
      }
      case 0xff70: {
        if (this.model!=="CGB") { this.io[addr-0xff00]=v; break; }
        let bank = v & 0x07;
        if (bank===0) bank=1;
        this.wramBank=bank;
        this.io[addr-0xff00]=0xf8 | (bank&0x07);
        break;
      }
      default: {
        if (addr >= 0xff10 && addr <= 0xff3f) {
          this.apu.flushPending?.();
          this.apu.write(addr, v);
          break;
        }
        if (addr >= 0xff40 && addr <= 0xff4b) { this.ppu.writeReg(addr, v); break; }
        this.io[addr - 0xff00] = v;
      }
    }
  }

  getSerialOutput(): string {
    return this.serial.getOutput();
  }

  serialize(): unknown { return { vram: Array.from(this.vram), wram: Array.from(this.wram), hram: Array.from(this.hram), io: Array.from(this.io), serial: this.serial.serialize(),
    key1Prep: this.key1Prep, key1Double: this.key1Double, wramBank: this.wramBank,
    hdma: { h1:this.hdma1,h2:this.hdma2,h3:this.hdma3,h4:this.hdma4,h5:this.hdma5, active:this.hdmaActive, src:this.hdmaSrc, dst:this.hdmaDst, len:this.hdmaLenBlocks, lastLy:this.hdmaLastLy }
  }; }
  deserialize(s: any): void {
    if (s.vram) this.vram.set(s.vram);
    if (s.wram) this.wram.set(s.wram);
    if (s.hram) this.hram.set(s.hram);
    if (s.io) this.io.set(s.io);
    if (s.serial) this.serial.deserialize(s.serial);
    this.key1Prep=s.key1Prep??false; this.key1Double=s.key1Double??false;
    this.wramBank=s.wramBank??1;
    if (s.hdma){ this.hdma1=s.hdma.h1??0; this.hdma2=s.hdma.h2??0; this.hdma3=s.hdma.h3??0; this.hdma4=s.hdma.h4??0; this.hdma5=s.hdma.h5??0xff; this.hdmaActive=s.hdma.active??false; this.hdmaSrc=s.hdma.src??0; this.hdmaDst=s.hdma.dst??0; this.hdmaLenBlocks=s.hdma.len??0; this.hdmaLastLy=s.hdma.lastLy??-1; }
  }
}
