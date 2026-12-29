// LR35902 (GB SM83) CPU core — original implementation for Pocketwright
// Sources: Pan Docs CPU_Registers_and_Flags, CPU_Instruction_Set, pandocs.io gb-opcodes, GB dev community docs
// Not derived line-by-line from another emulator; tables hand-built from spec.

type BusLike = { read8(addr: number): number; write8(addr: number, v: number): void };

const FLAG_Z = 0x80;
const FLAG_N = 0x40;
const FLAG_H = 0x20;
const FLAG_C = 0x10;

const INVALID_OPCODES = new Set([0xd3, 0xdb, 0xdd, 0xe3, 0xe4, 0xeb, 0xec, 0xed, 0xf4, 0xfc, 0xfd]);

// Interrupt vectors priority order: VBlank 0, LCD, Timer, Serial, Joypad
const INT_VECTORS = [0x40, 0x48, 0x50, 0x58, 0x60];

interface OpInfo {
  mnemonic: string;
  bytes: number;
  cycles: number[]; // T-cycles; first is taken/default, second is not-taken if conditional
  flags: string; // e.g. "Z0HC" meaning Z changed, N cleared etc — informational
}

function signed8(v: number): number { return v & 0x80 ? v - 0x100 : v; }

export class CPU {
  pc = 0x0100;
  sp = 0xfffe;
  a = 0; b = 0; c = 0; d = 0; e = 0; h = 0; l = 0;
  f = 0; // lower 4 bits always 0
  ime = false;
  halted = false;
  stopped = false;
  // extra state not in original stub
  private eiDelay = 0; // 2 -> 1 -> 0 then IME enabled
  private haltBug = false;
  private justHalted = false;
  // Speed-switch halt (SameBoy speed_switch_halt_countdown):
  // CPU stays halted 0x20008 T-cycles after a speed-switch STOP
  // with no interrupt pending; a pending interrupt wakes early.
  // The countdown is armed when the halt begins, not during the
  // STOP instruction itself: SameBoy sets it after flushing the
  // STOP operand cycle, so the 4T that completes STOP in
  // Pocketwright's step must not consume it (that resumed the
  // CPU 4T early against SameBoy/hardware in daid
  // speed_switch_timing, whose sample grid is phase-sensitive).
  private speedSwitchHalt = 0;
  private speedSwitchHaltArmed = false;
  private locked = false; // invalid opcode hard-lock
  private onCycle?: (cycles: number) => void;
  private cyclesTickedInStep = 0;

  private bus: BusLike;
  private rawBus: BusLike;
  private model: string;

  setCycleCallback(cb?: (cycles: number) => void): void { this.onCycle = cb; }
  private tick(cycles = 4): void {
    // T-cycle accurate interleaving for Mealybug BGP/SCX mid-scanline tests
    // Previously batched 4T per M-cycle causing 0-3T quantization error (BGP diff 1091)
    // Now tick per 1T for accurate PPU dot sampling
    for (let i = 0; i < cycles; i++) {
      this.cyclesTickedInStep++;
      if (this.onCycle) this.onCycle(1);
      if (this.speedSwitchHalt > 0 && this.speedSwitchHaltArmed) {
        this.speedSwitchHalt--;
        if (this.speedSwitchHalt === 0) this.halted = false;
      }
    }
  }

  // exposed for decoder tests
  static readonly opcodeInfo: OpInfo[] = (() => {
    const arr: OpInfo[] = new Array(256);
    // default placeholders
    for (let i = 0; i < 256; i++) arr[i] = { mnemonic: `OP${i.toString(16).padStart(2,"0")}`, bytes: 1, cycles: [4], flags: "----" };
    // Fill from spec — handcrafted accurate per Pan Docs (timings T-cycles)
    // We'll trust our switch implementation for execution; this table is for invariants and docs.
    const set = (op: number, m: string, bytes: number, cycles: number[], flags = "----") => { arr[op] = { mnemonic: m, bytes, cycles, flags }; };
    // 0x0_
    set(0x00,"NOP",1,[4]); set(0x01,"LD BC,d16",3,[12]); set(0x02,"LD (BC),A",1,[8]); set(0x03,"INC BC",1,[8]); set(0x04,"INC B",1,[4],"Z0H-"); set(0x05,"DEC B",1,[4],"Z1H-"); set(0x06,"LD B,d8",2,[8]); set(0x07,"RLCA",1,[4],"000C");
    set(0x08,"LD (a16),SP",3,[20]); set(0x09,"ADD HL,BC",1,[8],"-0HC"); set(0x0a,"LD A,(BC)",1,[8]); set(0x0b,"DEC BC",1,[8]); set(0x0c,"INC C",1,[4],"Z0H-"); set(0x0d,"DEC C",1,[4],"Z1H-"); set(0x0e,"LD C,d8",2,[8]); set(0x0f,"RRCA",1,[4],"000C");
    // 0x1_
    set(0x10,"STOP 0",2,[4]); set(0x11,"LD DE,d16",3,[12]); set(0x12,"LD (DE),A",1,[8]); set(0x13,"INC DE",1,[8]); set(0x14,"INC D",1,[4],"Z0H-"); set(0x15,"DEC D",1,[4],"Z1H-"); set(0x16,"LD D,d8",2,[8]); set(0x17,"RLA",1,[4],"000C");
    set(0x18,"JR r8",2,[12]); set(0x19,"ADD HL,DE",1,[8],"-0HC"); set(0x1a,"LD A,(DE)",1,[8]); set(0x1b,"DEC DE",1,[8]); set(0x1c,"INC E",1,[4],"Z0H-"); set(0x1d,"DEC E",1,[4],"Z1H-"); set(0x1e,"LD E,d8",2,[8]); set(0x1f,"RRA",1,[4],"000C");
    // 0x2_
    set(0x20,"JR NZ,r8",2,[12,8]); set(0x21,"LD HL,d16",3,[12]); set(0x22,"LD (HL+),A",1,[8]); set(0x23,"INC HL",1,[8]); set(0x24,"INC H",1,[4],"Z0H-"); set(0x25,"DEC H",1,[4],"Z1H-"); set(0x26,"LD H,d8",2,[8]); set(0x27,"DAA",1,[4],"Z-0C");
    set(0x28,"JR Z,r8",2,[12,8]); set(0x29,"ADD HL,HL",1,[8],"-0HC"); set(0x2a,"LD A,(HL+)",1,[8]); set(0x2b,"DEC HL",1,[8]); set(0x2c,"INC L",1,[4],"Z0H-"); set(0x2d,"DEC L",1,[4],"Z1H-"); set(0x2e,"LD L,d8",2,[8]); set(0x2f,"CPL",1,[4],"-11-");
    // 0x3_
    set(0x30,"JR NC,r8",2,[12,8]); set(0x31,"LD SP,d16",3,[12]); set(0x32,"LD (HL-),A",1,[8]); set(0x33,"INC SP",1,[8]); set(0x34,"INC (HL)",1,[12],"Z0H-"); set(0x35,"DEC (HL)",1,[12],"Z1H-"); set(0x36,"LD (HL),d8",2,[12]); set(0x37,"SCF",1,[4],"-001");
    set(0x38,"JR C,r8",2,[12,8]); set(0x39,"ADD HL,SP",1,[8],"-0HC"); set(0x3a,"LD A,(HL-)",1,[8]); set(0x3b,"DEC SP",1,[8]); set(0x3c,"INC A",1,[4],"Z0H-"); set(0x3d,"DEC A",1,[4],"Z1H-"); set(0x3e,"LD A,d8",2,[8]); set(0x3f,"CCF",1,[4],"-00C");
    // 0x4_ .. 0x7_ LD r,r / HALT
    for (let op=0x40; op<=0x7f; op++) {
      if (op===0x76) set(op,"HALT",1,[4]);
      else {
        const dst=["B","C","D","E","H","L","(HL)","A"][(op>>3)&7];
        const src=["B","C","D","E","H","L","(HL)","A"][op&7];
        const cyc = (dst==="(HL)"||src==="(HL)")?8:4;
        set(op,`LD ${dst},${src}`,1,[cyc]);
      }
    }
    // 0x8_ ALU
    const alu=["ADD A,","ADC A,","SUB ","SBC A,","AND ","XOR ","OR ","CP "];
    for (let op=0x80; op<=0xbf; op++) {
      const g = (op>>3)&7; const r=["B","C","D","E","H","L","(HL)","A"][op&7];
      const cyc = r==="(HL)"?8:4;
      set(op,`${alu[g]}${r}`,1,[cyc], g<4? "Z0HC" : (g===4?"-01-":"Z01-"));
    }
    set(0xc0,"RET NZ",1,[20,8]); set(0xc1,"POP BC",1,[12]); set(0xc2,"JP NZ,a16",3,[16,12]); set(0xc3,"JP a16",3,[16]); set(0xc4,"CALL NZ,a16",3,[24,12]); set(0xc5,"PUSH BC",1,[16]); set(0xc6,"ADD A,d8",2,[8],"Z0HC"); set(0xc7,"RST 00H",1,[16]);
    set(0xc8,"RET Z",1,[20,8]); set(0xc9,"RET",1,[16]); set(0xca,"JP Z,a16",3,[16,12]); set(0xcb,"PREFIX CB",1,[4]); set(0xcc,"CALL Z,a16",3,[24,12]); set(0xcd,"CALL a16",3,[24]); set(0xce,"ADC A,d8",2,[8],"Z0HC"); set(0xcf,"RST 08H",1,[16]);
    set(0xd0,"RET NC",1,[20,8]); set(0xd1,"POP DE",1,[12]); set(0xd2,"JP NC,a16",3,[16,12]); set(0xd3,"ILLEGAL D3",1,[4]); set(0xd4,"CALL NC,a16",3,[24,12]); set(0xd5,"PUSH DE",1,[16]); set(0xd6,"SUB d8",2,[8],"Z1HC"); set(0xd7,"RST 10H",1,[16]);
    set(0xd8,"RET C",1,[20,8]); set(0xd9,"RETI",1,[16]); set(0xda,"JP C,a16",3,[16,12]); set(0xdb,"ILLEGAL DB",1,[4]); set(0xdc,"CALL C,a16",3,[24,12]); set(0xdd,"ILLEGAL DD",1,[4]); set(0xde,"SBC A,d8",2,[8],"Z1HC"); set(0xdf,"RST 18H",1,[16]);
    set(0xe0,"LDH (a8),A",2,[12]); set(0xe1,"POP HL",1,[12]); set(0xe2,"LD (C),A",1,[8]); set(0xe3,"ILLEGAL E3",1,[4]); set(0xe4,"ILLEGAL E4",1,[4]); set(0xe5,"PUSH HL",1,[16]); set(0xe6,"AND d8",2,[8],"Z010"); set(0xe7,"RST 20H",1,[16]);
    set(0xe8,"ADD SP,r8",2,[16],"00HC"); set(0xe9,"JP (HL)",1,[4]); set(0xea,"LD (a16),A",3,[16]); set(0xeb,"ILLEGAL EB",1,[4]); set(0xec,"ILLEGAL EC",1,[4]); set(0xed,"ILLEGAL ED",1,[4]); set(0xee,"XOR d8",2,[8],"Z000"); set(0xef,"RST 28H",1,[16]);
    set(0xf0,"LDH A,(a8)",2,[12]); set(0xf1,"POP AF",1,[12]); set(0xf2,"LD A,(C)",1,[8]); set(0xf3,"DI",1,[4]); set(0xf4,"ILLEGAL F4",1,[4]); set(0xf5,"PUSH AF",1,[16]); set(0xf6,"OR d8",2,[8],"Z000"); set(0xf7,"RST 30H",1,[16]);
    set(0xf8,"LD HL,SP+r8",2,[12],"00HC"); set(0xf9,"LD SP,HL",1,[8]); set(0xfa,"LD A,(a16)",3,[16]); set(0xfb,"EI",1,[4]); set(0xfc,"ILLEGAL FC",1,[4]); set(0xfd,"ILLEGAL FD",1,[4]); set(0xfe,"CP d8",2,[8],"Z1HC"); set(0xff,"RST 38H",1,[16]);
    return arr;
  })();

  static readonly cbInfo: OpInfo[] = (() => {
    const arr: OpInfo[] = new Array(256);
    for (let i=0;i<256;i++) arr[i]={mnemonic:`CB${i.toString(16).padStart(2,"0")}`, bytes:2, cycles:[8], flags:"----"};
    for (let op=0; op<256; op++) {
      const b=(op>>3)&0x07; // bit or group
      const rIdx = op &0x07;
      const isHL = rIdx===6;
      if (op<0x40) {
        const rot=["RLC ","RRC ","RL  ","RR  ","SLA ","SRA ","SWAP ","SRL "][op>>3];
        const cyc = isHL?16:8;
        arr[op]={mnemonic:`${rot}${["B","C","D","E","H","L","(HL)","A"][rIdx]}`, bytes:2, cycles:[cyc], flags:"Z00C"};
      } else if (op<0x80) {
        const cyc=isHL?12:8;
        arr[op]={mnemonic:`BIT ${b},${["B","C","D","E","H","L","(HL)","A"][rIdx]}`, bytes:2, cycles:[cyc], flags:"Z01-"};
      } else if (op<0xc0) {
        const cyc=isHL?16:8;
        arr[op]={mnemonic:`RES ${b},${["B","C","D","E","H","L","(HL)","A"][rIdx]}`, bytes:2, cycles:[cyc], flags:"----"};
      } else {
        const cyc=isHL?16:8;
        arr[op]={mnemonic:`SET ${b},${["B","C","D","E","H","L","(HL)","A"][rIdx]}`, bytes:2, cycles:[cyc], flags:"----"};
      }
    }
    return arr;
  })();

  private pendingCycles = 0;

  constructor(opts: { bus: BusLike; model: string; onCycle?: (cycles: number)=>void }) {
    this.model = opts.model;
    this.onCycle = opts.onCycle;
    // wrap bus to model SameBoy pending_cycles
    const raw = opts.bus;
    this.rawBus = raw;
    const that = this;
    const isIO = (a:number)=> a>=0xFF00 && a<=0xFF7F;
    // IO write conflict maps per SameBoy sm83_cpu.c
    // (dmg_conflict_map / cgb_conflict_map /
    // cgb_double_conflict_map). Missing entries default to
    // READ_OLD. The CGB maps differ from DMG beyond LCDC and
    // the palettes: SCY/SCX are READ_OLD in CGB single speed
    // (SCX keeps the DMG timing only in double speed), STAT has
    // its own CGB intermediate values, LYC/WX are WRITE_CPU in
    // single speed, and BGP/OBP are plain READ_OLD in double
    // speed. Pocketwright previously applied the DMG map on
    // CGB except for LCDC/palette.
    const conflictDMG:any = {
      0x0F: 'WRITE_CPU',      // IF  -> pending+1 / 3
      0x40: 'LCDC_DMG',       // LCDC glitch double write
      0x41: 'STAT_DMG',       // STAT DMG double write
      0x42: 'READ_NEW',       // SCY  -> pending-1 / 5
      0x43: 'SCX_DMG',        // SCX  -> pending-2 / 6
      0x47: 'PALETTE_DMG',    // BGP
      0x48: 'PALETTE_DMG',    // OBP0
      0x49: 'PALETTE_DMG',    // OBP1
      0x4B: 'WX_DMG',         // WX
    };
    const conflictCGB:any = {
      0x0F: 'WRITE_CPU',      // IF
      0x40: 'LCDC_CGB',
      0x41: 'STAT_CGB',
      0x45: 'WRITE_CPU',      // LYC
      0x47: 'PALETTE_CGB',    // BGP
      0x48: 'PALETTE_CGB',    // OBP0
      0x49: 'PALETTE_CGB',    // OBP1
      0x4B: 'WRITE_CPU',      // WX
    };
    const conflictCGBDouble:any = {
      0x0F: 'WRITE_CPU',      // IF
      0x40: 'LCDC_CGB_DOUBLE',
      0x41: 'STAT_CGB_DOUBLE',
      0x43: 'SCX_DMG',        // SCX DMG timing in double speed
    };
    this.bus = {
      read8(addr: number): number {
        if (that.pendingCycles) {
          that.tick(that.pendingCycles);
        }
        that.pendingCycles = 4;
        return raw.read8(addr) & 0xff;
      },
      write8(addr: number, v: number): void {
        // assert pending >0 in SameBoy - but opcode fetch ensures it
        const off = addr & 0x7F;
        const isCgbModel = (that.model === "CGB" || (that.model as any).includes?.("CGB"));
        let isDouble = false;
        if (isCgbModel && isIO(addr)) {
          try {
            const b: any = raw as any;
            if (typeof b.isDoubleSpeed === 'function') isDouble = !!b.isDoubleSpeed();
            else if (b.ppu && typeof b.ppu.cgbDoubleSpeed === 'boolean') isDouble = !!b.ppu.cgbDoubleSpeed;
          } catch {}
        }
        const map = !isCgbModel ? conflictDMG : isDouble ? conflictCGBDouble : conflictCGB;
        const kind = isIO(addr)? (map[off]||'READ_OLD') : 'READ_OLD';
        if (kind==='READ_NEW') {
          // GB_CONFLICT_READ_NEW : advance pending-1, write, pending=5
          if (that.pendingCycles>1) that.tick(that.pendingCycles-1);
          else if (that.pendingCycles) that.tick(that.pendingCycles);
          that.pendingCycles = 5;
          raw.write8(addr, v & 0xff);
        } else if (kind==='WRITE_CPU') {
          // GB_CONFLICT_WRITE_CPU : advance pending+1, write, pending=3
          that.tick(that.pendingCycles+1);
          that.pendingCycles = 3;
          raw.write8(addr, v & 0xff);
        } else if (kind==='STAT_DMG') {
          // SameBoy: sync, write 0xFF or ~0x20 intermediate, adv 1, write value, pending=3
          // Simplified: write intermediate 0xFF then real value
          that.tick(that.pendingCycles);
          // intermediate write to mimic STAT double-write glitch (readers see 0xFF during T)
          try { raw.write8(addr, 0xFF); } catch {}
          that.tick(1);
          that.pendingCycles = 3;
          raw.write8(addr, v & 0xff);
        } else if (kind==='STAT_CGB' || kind==='STAT_CGB_DOUBLE') {
          // SameBoy GB_CONFLICT_STAT_CGB[_DOUBLE]: advance pending,
          // write an intermediate that keeps one STAT bit from the
          // old value (LYC enable in single speed, mode-0 enable
          // in double), advance 1, write the value, pending=3.
          let old = 0;
          try { old = raw.read8(addr) &0xff; } catch {}
          that.tick(that.pendingCycles);
          const keep = kind==='STAT_CGB' ? 0x40 : 0x08;
          try { raw.write8(addr, ((old & keep) | (v & ~keep)) &0xff); } catch {}
          that.tick(1);
          that.pendingCycles = 3;
          raw.write8(addr, v & 0xff);
        } else if (kind==='PALETTE_CGB') {
          // GB_CONFLICT_PALETTE_CGB on CGB-D+ (Pocketwright's CGB
          // model): advance pending-2, write the value once (no
          // old|new intermediate), pending=6. The pre-D branch
          // (pending-1/5) landed the write 1T later; daid
          // ppu_scanline_bgp GBC stripes sat 1px late with it
          // once the LYC dispatch phase was corrected.
          const adv = Math.max(0, that.pendingCycles-2);
          if (adv) that.tick(adv);
          that.pendingCycles = 6;
          raw.write8(addr, v & 0xff);
        } else if (kind==='PALETTE_DMG') {
          // GB_CONFLICT_PALETTE_DMG : adv pending-2, read old, write old|new, adv1, write new, pending=5
          const adv = Math.max(0, that.pendingCycles-2);
          if (adv) that.tick(adv);
          let old = 0;
          try { old = raw.read8(addr) &0xff; } catch {}
          try { raw.write8(addr, (old | (v &0xff)) &0xff); } catch {}
          that.tick(1);
          that.pendingCycles = 5;
          raw.write8(addr, v & 0xff);
        } else if (kind==='SCX_DMG') {
          const adv = Math.max(0, that.pendingCycles-2);
          if (adv) that.tick(adv);
          that.pendingCycles = 6;
          raw.write8(addr, v & 0xff);
        } else if (kind==='WX_DMG') {
          // WX_DMG: adv pending, write, set wx_just_changed flag 1 T, adv1, pending=3 (vibeboy a4baa97)
          that.tick(that.pendingCycles);
          raw.write8(addr, v & 0xff);
          try {
            const p:any = (that.rawBus as any)?.ppu ?? (that as any).ppu ?? (that as any).bus?.ppu;
            if (p) {
              p.wx_just_changed = true;
              p.__wx_just_changed = true;
              p.wxJustChanged = true;
            }
          } catch {}
          that.tick(1);
          try {
            const p:any = (that.rawBus as any)?.ppu ?? (that as any).ppu ?? (that as any).bus?.ppu;
            if (p) {
              p.wx_just_changed = false;
              p.__wx_just_changed = false;
              p.wxJustChanged = false;
            }
          } catch {}
          that.pendingCycles = 3;
        } else if (kind==='LCDC_DMG') {
          // DMG LCDC glitch: old = read, adv pending-2, display_sync, write old|BG_EN intermediate, adv1, write new, pending=5
          // OBJ_EN suppression at position_in_line==0 or during sprite fetch (SameBoy sm83_cpu.c:230-234, vibeboy a4baa97)
          let old = 0;
          try { old = raw.read8(addr) &0xff; } catch {}
          const adv = Math.max(0, that.pendingCycles-2);
          if (adv) that.tick(adv);
          let oldForGlitch = old;
          try {
            const ppu: any = (that as any).ppu ?? (that.rawBus as any)?.ppu ?? (that as any).bus?.ppu;
            if (ppu) {
              const pos = ppu.pos ?? ppu.position_in_line ?? ppu.__pos ?? -999;
              const duringFetch = ppu.during_object_fetch ?? ppu.__during_object_fetch ?? ppu.sprite_fetch_active ?? false;
              const isDisablingObjEn = (v & 0x02) === 0 && (old & 0x02) !== 0;
              if (isDisablingObjEn && (pos === 0 || duringFetch)) {
                oldForGlitch &= ~0x02;
              }
            }
          } catch {}
          // DMG blob: the conflict intermediate is the old value; BG_EN
          // is not applied immediately (DMG-B applies it: old|(new&BG_EN)).
          // Evidence: m3_lcdc_bg_en_change dmg_blob ON edges land one
          // pixel later than DMG-B, OFF edges at the same pixel.
          const intermediate = oldForGlitch &0xff;
          try { raw.write8(addr, intermediate); } catch {}
          that.tick(1);
          that.pendingCycles = 5;
          raw.write8(addr, v & 0xff);
        } else if (kind==='LCDC_CGB') {
          // CGB single-speed: write new, tile_sel_glitch 1T on 1->0 per SameBoy sm83_cpu.c 172-188
          let old = 0;
          try { old = raw.read8(addr) &0xff; } catch {}
          that.tick(that.pendingCycles);
          raw.write8(addr, v & 0xff);
          const isFalling = (old & 0x10) && !(v & 0x10);
          if (isFalling) {
            try {
              const ppu: any = (that.rawBus as any)?.ppu ?? (that as any).ppu ?? (that as any).bus?.ppu ?? (that as any);
              if (ppu) {
                // Set glitch flag for PPU to observe during next 1T if it checks instance flag
                (ppu as any).tile_sel_glitch = true;
                (ppu as any).__tile_sel_glitch = true;
                (ppu as any)._tileSelGlitch = true;
              }
            } catch {}
          }
          that.tick(1);
          try {
            const ppu: any = (that.rawBus as any)?.ppu ?? (that as any).ppu ?? (that as any).bus?.ppu ?? (that as any);
            if (ppu) {
              (ppu as any).tile_sel_glitch = false;
              (ppu as any).__tile_sel_glitch = false;
              (ppu as any)._tileSelGlitch = false;
            }
          } catch {}
          that.pendingCycles = 3;
        } else if (kind==='LCDC_CGB_DOUBLE') {
          // CGB double-speed: preserve BG_EN(0x01) and LCD_EN(0x80) old for 2T, tile_sel_glitch any direction 2T per SameBoy 189-201
          let old = 0;
          try { old = raw.read8(addr) &0xff; } catch {}
          const adv = Math.max(0, that.pendingCycles-2);
          if (adv) that.tick(adv);
          const intermediate = (v & ~(0x01 | 0x80)) | (old & (0x01 | 0x80));
          try { raw.write8(addr, intermediate &0xff); } catch {}
          const tileSelChanged = ((old ^ v) & 0x10) !== 0;
          if (tileSelChanged) {
            try {
              const ppu: any = (that.rawBus as any)?.ppu ?? (that as any).ppu ?? (that as any).bus?.ppu ?? (that as any);
              if (ppu) {
                (ppu as any).tile_sel_glitch = true;
                (ppu as any).__tile_sel_glitch = true;
                (ppu as any)._tileSelGlitch = true;
              }
            } catch {}
          }
          that.tick(2);
          try {
            const ppu: any = (that.rawBus as any)?.ppu ?? (that as any).ppu ?? (that as any).bus?.ppu ?? (that as any);
            if (ppu) {
              (ppu as any).tile_sel_glitch = false;
              (ppu as any).__tile_sel_glitch = false;
              (ppu as any)._tileSelGlitch = false;
            }
          } catch {}
          that.pendingCycles = 4;
          raw.write8(addr, v & 0xff);
        } else {
          // READ_OLD default
          that.tick(that.pendingCycles);
          that.pendingCycles = 4;
          raw.write8(addr, v & 0xff);
        }
      }
    };
  }

  private flushPending(): void {
    if (this.pendingCycles) {
      this.tick(this.pendingCycles);
      this.pendingCycles = 0;
    }
  }


  reset(dmgCompat = false): void {
    this.pc = 0x0100;
    this.sp = 0xfffe;
    if (dmgCompat) {
      // CGB boot ROM exit state for a DMG cartridge (DMG compatibility
      // mode): AF=1180 BC=0000 DE=0008 HL=007C (mooneye boot_regs-cgb).
      this.a = 0x11; this.f = 0x80;
      this.b = 0x00; this.c = 0x00;
      this.d = 0x00; this.e = 0x08;
      this.h = 0x00; this.l = 0x7c;
    } else {
      this.a = this.model === "CGB" ? 0x11 : 0x01;
      this.f = 0xb0;
      this.b = 0x00; this.c = 0x13;
      this.d = 0x00; this.e = 0xd8;
      this.h = 0x01; this.l = 0x4d;
    }
    this.ime = false;
    this.halted = false;
    this.stopped = false;
    this.eiDelay = 0;
    this.haltBug = false;
    this.justHalted = false;
    this.speedSwitchHalt = 0;
    this.speedSwitchHaltArmed = false;
    this.locked = false;
  }

  serialize(): unknown { return { pc: this.pc, sp: this.sp, a: this.a, f: this.f & 0xf0, b: this.b, c: this.c, d: this.d, e: this.e, h: this.h, l: this.l, ime: this.ime, halted: this.halted, stopped: this.stopped, eiDelay: this.eiDelay, haltBug: this.haltBug, locked: this.locked }; }
  deserialize(s: any): void {
    this.pc = s.pc &0xffff; this.sp = s.sp &0xffff;
    this.a = s.a &0xff; this.f = (s.f &0xf0) &0xff; this.b = s.b &0xff; this.c = s.c &0xff; this.d = s.d &0xff; this.e = s.e &0xff; this.h = s.h &0xff; this.l = s.l &0xff;
    this.ime = !!s.ime; this.halted = !!s.halted; this.stopped = !!s.stopped;
    this.eiDelay = s.eiDelay|0; this.haltBug = !!s.haltBug; this.locked = !!s.locked;
  }

  // flag helpers
  private getZ(): boolean { return (this.f & FLAG_Z)!==0; }
  private getN(): boolean { return (this.f & FLAG_N)!==0; }
  private getH(): boolean { return (this.f & FLAG_H)!==0; }
  private getC(): boolean { return (this.f & FLAG_C)!==0; }
  private setZ(v: boolean){ if(v) this.f|=FLAG_Z; else this.f&=~FLAG_Z; }
  private setN(v: boolean){ if(v) this.f|=FLAG_N; else this.f&=~FLAG_N; }
  private setH(v: boolean){ if(v) this.f|=FLAG_H; else this.f&=~FLAG_H; }
  private setC(v: boolean){ if(v) this.f|=FLAG_C; else this.f&=~FLAG_C; }

  private getBC(): number { return (this.b<<8)|this.c; }
  private setBC(v: number){ this.b=(v>>8)&0xff; this.c=v&0xff; }
  private getDE(): number { return (this.d<<8)|this.e; }
  private setDE(v: number){ this.d=(v>>8)&0xff; this.e=v&0xff; }
  private getHL(): number { return (this.h<<8)|this.l; }
  private setHL(v: number){ this.h=(v>>8)&0xff; this.l=v&0xff; }

  private getAF(): number { return (this.a<<8)|(this.f&0xf0); }
  private setAF(v: number){ this.a=(v>>8)&0xff; this.f=v&0xf0; }

  // OAM bug IDU trigger helper — call when 16-bit reg in OAM range before inc/dec
  private triggerOamBugIfNeeded(regVal: number): void {
    if (regVal>=0xFE00 && regVal<0xFF00) {
      try {
        const ppu = (this.rawBus as any)?.ppu ?? (this.bus as any)?.ppu;
        if (ppu && typeof ppu.triggerOamBugFromReg === 'function') ppu.triggerOamBugFromReg(regVal);
        else if (ppu && typeof ppu.triggerOamBugWrite === 'function') ppu.triggerOamBugWrite();
      } catch {}
    }
  }

  // SameBoy cycle_oam_bug: the IDU M-cycle first advances the
  // pending M-cycle (e.g. the opcode fetch), then the trigger
  // samples PPU state, and a fresh pending M-cycle follows.
  // Triggering at the fetch dot instead corrupts 4 dots early
  // (blargg oam_bug 6: INC DE whose IDU lands after OAM search
  // still corrupted the last row).
  private cycleOamBug(regVal: number): void {
    if (this.pendingCycles) this.tick(this.pendingCycles);
    this.pendingCycles = 4;
    this.triggerOamBugIfNeeded(regVal);
  }

  private fetch8(): number {
    const v = this.bus.read8(this.pc) &0xff;
    this.pc = (this.pc+1)&0xffff;
    return v;
  }
  private fetch16(): number {
    const lo = this.fetch8();
    const hi = this.fetch8();
    return (hi<<8)|lo;
  }
  // fetch8 without increment used for HALT bug first fetch
  private fetch8NoInc(): number {
    return this.bus.read8(this.pc)&0xff;
  }

  private readHL(): number { return this.bus.read8(this.getHL())&0xff; }
  private writeHL(v: number): void { this.bus.write8(this.getHL(), v&0xff); }

  private read8At(addr: number): number {
    return this.bus.read8(addr)&0xff;
  }
  private write8At(addr: number, v: number): void {
    this.bus.write8(addr, v&0xff);
  }

  private push16(v: number, internalCycles = 1): void {
    // Internal M-cycle(s) before the stack writes: PUSH/RST/CALL have
    // one (fetch, internal, write hi, write lo); interrupt dispatch
    // has two. Without it the writes land an M-cycle early against
    // DMA/PPU state (mooneye push_timing writes hi to OAM in the
    // M-cycle DMA ends).
    this.flushPending();
    // SameBoy push_rr/call/rst: cycle_oam_bug(SP) is the internal
    // M-cycle — it advances the fetch/operand pending cycle, then
    // triggers, before the stack writes.
    this.triggerOamBugIfNeeded(this.sp);
    if (internalCycles > 0) this.tick(4 * internalCycles);
    this.sp = (this.sp-1)&0xffff; this.bus.write8(this.sp, (v>>8)&0xff);
    this.sp = (this.sp-1)&0xffff; this.bus.write8(this.sp, v&0xff);
  }
  private pop16(internalCycles = 0): number {
    // Taken RET cc has an internal M-cycle before the pop reads
    // (fetch, internal, pop lo, pop hi, internal).
    if (internalCycles > 0) { this.flushPending(); this.tick(4 * internalCycles); }
    // POP/RET: plain cycle_read(SP++) twice in SameBoy; read
    // corruption comes from the read path itself, once per read.
    // Reads go through the bus wrapper so each pop read ticks the
    // previous M-cycle first (DMA/PPU state must advance between the
    // lo and hi reads; mooneye ret_timing pops the hi byte from OAM
    // in the M-cycle DMA ends).
    const sp0 = this.sp;
    const lo = this.bus.read8(sp0) & 0xff;
    this.sp = (this.sp + 1) & 0xffff;
    const sp1 = this.sp;
    const hi = this.bus.read8(sp1) & 0xff;
    this.sp = (this.sp + 1) & 0xffff;
    return (hi << 8) | lo;
  }

  private add8(a: number, b: number, carry=0): number {
    const sum = a+b+carry;
    const res = sum &0xff;
    this.setZ(res===0);
    this.setN(false);
    this.setH(((a&0xf)+(b&0xf)+carry)>0xf);
    this.setC(sum>0xff);
    return res;
  }
  private adc8(a: number, b: number): number { return this.add8(a,b,this.getC()?1:0); }
  private sub8(a: number, b: number, carry=0): number {
    const sub = a-b-carry;
    const res = sub &0xff;
    this.setZ(res===0);
    this.setN(true);
    this.setH((a &0xf) < ((b&0xf)+carry));
    this.setC(a < (b+carry));
    return res;
  }
  private sbc8(a: number, b: number): number { return this.sub8(a,b,this.getC()?1:0); }
  private and8(a: number,b: number): number {
    const res=(a&b)&0xff;
    this.setZ(res===0); this.setN(false); this.setH(true); this.setC(false);
    return res;
  }
  private or8(a: number,b: number): number {
    const res=(a|b)&0xff;
    this.setZ(res===0); this.setN(false); this.setH(false); this.setC(false);
    return res;
  }
  private xor8(a: number,b: number): number {
    const res=(a^b)&0xff;
    this.setZ(res===0); this.setN(false); this.setH(false); this.setC(false);
    return res;
  }
  private cp8(a: number,b: number): void {
    // same as sub but discard result
    this.sub8(a,b,0);
  }

  private inc8(v: number): number {
    const res=(v+1)&0xff;
    this.setZ(res===0);
    this.setN(false);
    this.setH((v&0x0f)===0x0f);
    // C unchanged
    return res;
  }
  private dec8(v: number): number {
    const res=(v-1)&0xff;
    this.setZ(res===0);
    this.setN(true);
    this.setH((v&0x0f)===0x00);
    return res;
  }

  // Interrupt dispatch (SameBoy sm83_cpu.c GB_cpu_run): discarded
  // opcode fetch at PC, internal M-cycle (OAM-bug triggers on PC/SP),
  // internal M-cycle, push PC hi, select vector from IE/IF, push PC
  // lo, then 2T + 2T pending flush with IF cleared between them.
  // Handler opcode is sampled exactly 20T after dispatch starts;
  // the stack writes land at +12/+16. With SP=0000 the pushed hi
  // byte overwrites IE before selection, which can cancel the
  // interrupt (PC=0000, IF kept) or select a different one; with
  // SP=0001 the lo byte overwrites IE after selection
  // (mooneye interrupts/ie_push).
  private dispatchInterrupt(): void {
    this.ime=false;
    this.flushPending();
    // Discarded fetch: sampled now, its M-cycle is the pending 4T.
    this.bus.read8(this.pc);
    // Internal M-cycle: advance the fetch M-cycle, OAM-bug triggers,
    // then a no-access M-cycle (pending grows to 8).
    this.tick(this.pendingCycles);
    this.triggerOamBugIfNeeded(this.pc);
    this.triggerOamBugIfNeeded(this.sp);
    this.pendingCycles = 8;
    this.sp = (this.sp-1)&0xffff;
    this.bus.write8(this.sp, (this.pc>>8)&0xff);
    const ie = this.rawBus.read8(0xffff)&0xff;
    const iff = this.rawBus.read8(0xff0f)&0xff;
    const pending = (ie & iff) &0x1f;
    let bit=0;
    for (;bit<5;bit++) if (pending & (1<<bit)) break;
    this.sp = (this.sp-1)&0xffff;
    this.bus.write8(this.sp, this.pc&0xff);
    // pending 4 -> flush 2, clear IF / set PC, flush final 2.
    this.pendingCycles -= 2;
    this.flushPending();
    this.pendingCycles = 2;
    if (bit>=5) {
      this.pc = 0x0000;
    } else {
      const newIF = (iff & (~(1<<bit))) &0xff;
      this.rawBus.write8(0xff0f, (newIF | (iff & 0xe0)) &0xff);
      this.pc = INT_VECTORS[bit] &0xffff;
    }
    this.flushPending();
  }

  // Interrupt handling returns T-cycles if interrupt serviced, else null.
  private serviceInterrupt(): number | null {
    if (!this.ime) return null;
    if (this.eiDelay>0) return null; // EI delay blocks
    const ie = this.rawBus.read8(0xffff)&0xff;
    const iff = this.rawBus.read8(0xff0f)&0xff;
    const pending = (ie & iff) &0x1f;
    if (pending===0) return null;
    this.halted=false;
    this.stopped=false;
    this.dispatchInterrupt();
    // 20 T-cycles (5 M)
    return 20;
  }

  step(): number {
    // Reset per-step tick counter – wrapper increments on each bus access
    this.cyclesTickedInStep = 0;

    // Hard lock (invalid opcode)
    if (this.locked) {
      // CPU does nothing, still tick timer at 4 T per step
      if (this.cyclesTickedInStep < 4) this.tick(4 - this.cyclesTickedInStep);
      return 4;
    }

    // HALT handling (SameBoy GB_cpu_run): the interrupt queue is
    // sampled mid-M-cycle on DMG. First halt run: sample
    // immediately, then advance 4T. Later DMG runs: advance 2T,
    // sample, advance 2T. On CGB every halt run samples first,
    // then advances 4T (GB_is_cgb branch), so a CGB wake is
    // detected on the M-cycle grid at halt entry, not 2T into
    // each halt M-cycle. Wake (IME=0 fetch or IME=1 dispatch)
    // starts after that advance, so dispatch from HALT begins
    // 4T after the sample point.
    if (this.halted) {
      if (this.stopped) {
        // Stop mode (SameBoy GB_cpu_run): only a low joypad line
        // wakes the CPU, never a pending interrupt. Advance 4T,
        // sample JOYP, and on exit advance 8T more.
        this.tick(4);
        const raw: any = this.rawBus;
        if (raw && typeof raw.joypExit === 'function' && raw.joypExit()) {
          this.stopped = false;
          this.halted = false;
          if (typeof raw.exitStopDisplay === 'function') raw.exitStopDisplay();
          this.tick(8);
          return this.cyclesTickedInStep;
        }
        return 4;
      }
      this.speedSwitchHaltArmed = true;
      const sampleFirst = this.justHalted || this.model === "CGB";
      if (!sampleFirst) this.tick(2);
      const ie = this.rawBus.read8(0xffff)&0xff;
      const iff = this.rawBus.read8(0xff0f)&0xff;
      const pending = (ie & iff) &0x1f;
      this.tick(sampleFirst ? 4 : 2);
      this.justHalted = false;
      if (pending===0) return 4;
      // wake (a pending interrupt also cancels the speed-switch halt)
      this.halted=false;
      this.stopped=false;
      this.speedSwitchHalt=0;
      if (this.ime) {
        this.dispatchInterrupt();
        this.eiDelay=0;
        return this.cyclesTickedInStep;
      }
      // IME=0 wake: fetch next instruction on the following step.
      return 4;
    }

    // Check for pending interrupt before fetch (if not halted)
    if (!this.halted && !this.stopped) {
      const intCycles = this.serviceInterrupt();
      if (intCycles!==null) {
        // after servicing, EI delay should be cleared and IME false
        this.eiDelay=0;
        const remaining = intCycles - this.cyclesTickedInStep;
        if (remaining>0) this.tick(remaining);
        return intCycles;
      }
    }

    // Fetch opcode, respecting HALT bug
    let opcode: number;
    let pcIncSkipped = false;
    if (this.haltBug) {
      opcode = this.fetch8NoInc();
      this.haltBug=false;
      pcIncSkipped=true;
      // PC stays, so next helper fetch8() will read same addr again as immediate — hardware accurate.
      // To model original hardware: the PC increment that should have happened on opcode fetch is skipped.
    } else {
      opcode = this.fetch8();
    }

    // Invalid opcode lock
    if (INVALID_OPCODES.has(opcode)) {
      // Per Pan Docs hard-lock CPU until power off
      this.locked=true;
      this.halted=true; // keep halted state to spin
      // Still return 4 T for this opcode fetch; actual lock consumes ongoing.
      // Decrement EI delay still?
      if (this.eiDelay>0) {
        this.eiDelay--;
        if (this.eiDelay===0) this.ime=true;
      }
      // Ensure total ticked equals 4 (fetch already ticked 4)
      const remaining = 4 - this.cyclesTickedInStep;
      if (remaining>0) this.tick(remaining);
      return 4;
    }

    let cycles = 4; // default, overridden per opcode

    // Decode & execute
    switch (opcode) {
      // 0x0_
      case 0x00: cycles=4; break; // NOP
      case 0x01: { const v=this.fetch16(); this.setBC(v); cycles=12; break; }
      case 0x02: { this.bus.write8(this.getBC(), this.a); cycles=8; break; }
      case 0x03: { const bc=this.getBC(); this.cycleOamBug(bc); this.setBC((bc+1)&0xffff); cycles=8; break; }
      case 0x04: { this.b = this.inc8(this.b); cycles=4; break; }
      case 0x05: { this.b = this.dec8(this.b); cycles=4; break; }
      case 0x06: { this.b = this.fetch8(); cycles=8; break; }
      case 0x07: { // RLCA
        const bit7=(this.a>>7)&1;
        this.a = ((this.a<<1)|(bit7))&0xff;
        this.setZ(false); this.setN(false); this.setH(false); this.setC(!!bit7);
        cycles=4; break;
      }
      case 0x08: { const a16=this.fetch16(); this.bus.write8(a16, this.sp&0xff); this.bus.write8((a16+1)&0xffff, (this.sp>>8)&0xff); cycles=20; break; }
      case 0x09: { // ADD HL,BC
        const hl=this.getHL(); const bc=this.getBC(); const res=(hl+bc)&0xffff;
        this.setN(false); this.setH(((hl&0xfff)+(bc&0xfff))>0xfff); this.setC(res<hl || (hl+bc)>0xffff);
        this.setHL(res); cycles=8; break;
      }
      case 0x0a: { this.a = this.bus.read8(this.getBC())&0xff; cycles=8; break; }
      case 0x0b: { const bc=this.getBC(); this.cycleOamBug(bc); this.setBC((bc-1)&0xffff); cycles=8; break; }
      case 0x0c: { this.c = this.inc8(this.c); cycles=4; break; }
      case 0x0d: { this.c = this.dec8(this.c); cycles=4; break; }
      case 0x0e: { this.c = this.fetch8(); cycles=8; break; }
      case 0x0f: { // RRCA
        const bit0=this.a &1;
        this.a = ((this.a>>1)|(bit0<<7))&0xff;
        this.setZ(false); this.setN(false); this.setH(false); this.setC(!!bit0);
        cycles=4; break;
      }
      // 0x1_
      case 0x10: { // STOP 0 — 2 bytes: 0x10 0x00
        const second = this.fetch8() &0xff; // expect 0x00, but still consume
        // CGB double-speed: if KEY1 prepare set, STOP triggers speed switch, does NOT halt
        const raw: any = this.rawBus;
        // A low joypad line exits STOP immediately without entering
        // stop mode (no DIV reset), unless a speed switch is prepared.
        const joypExit = raw && typeof raw.joypExit === 'function' ? raw.joypExit() : false;
        const intPending = ((this.rawBus.read8(0xffff) & this.rawBus.read8(0xff0f)) & 0x1f) !== 0;
        if (raw && typeof raw.handleStop === 'function' && !joypExit) {
          const switched = raw.handleStop(intPending, this.ime);
          if (switched) {
            // Speed switch: CPU halts 0x20008 T-cycles (SameBoy
            // speed_switch_halt_countdown) unless an interrupt was
            // already pending; toggle/freeze handled in Bus/GameBoy.
            this.stopped=false;
            if (!intPending) {
              this.speedSwitchHalt = 0x20008;
              this.speedSwitchHaltArmed = false;
              this.halted=true;
              this.justHalted=true;
            } else {
              this.halted=false;
            }
            cycles=4;
            break;
          }
        }
        if (joypExit) {
          this.stopped=false;
          this.halted=false;
          cycles=4;
          break;
        }
        // Entering stop mode resets DIV (can clock the APU frame sequencer).
        if (raw && typeof raw.enterStopMode === 'function') raw.enterStopMode(this.ime);
        // Plain STOP also freezes/blanks the PPU (daid stop_instr).
        if (raw && typeof raw.enterStopDisplay === 'function') raw.enterStopDisplay();
        this.stopped=true;
        this.halted=true; // stop until joypad interrupt (or button)
        cycles=4; break;
      }
      case 0x11: { const v=this.fetch16(); this.setDE(v); cycles=12; break; }
      case 0x12: { this.bus.write8(this.getDE(), this.a); cycles=8; break; }
      case 0x13: { const de=this.getDE(); this.cycleOamBug(de); this.setDE((de+1)&0xffff); cycles=8; break; }
      case 0x14: { this.d = this.inc8(this.d); cycles=4; break; }
      case 0x15: { this.d = this.dec8(this.d); cycles=4; break; }
      case 0x16: { this.d = this.fetch8(); cycles=8; break; }
      case 0x17: { // RLA
        const oldA=this.a; const oldC=this.getC()?1:0;
        this.a = ((oldA<<1)|oldC)&0xff;
        this.setZ(false); this.setN(false); this.setH(false); this.setC(!!((oldA>>7)&1));
        cycles=4; break;
      }
      case 0x18: { const off=signed8(this.fetch8()); this.cycleOamBug(this.pc); this.pc=(this.pc+off)&0xffff; cycles=12; break; }
      case 0x19: { const hl=this.getHL(); const de=this.getDE(); const res=(hl+de)&0xffff; this.setN(false); this.setH(((hl&0xfff)+(de&0xfff))>0xfff); this.setC((hl+de)>0xffff); this.setHL(res); cycles=8; break; }
      case 0x1a: { this.a = this.bus.read8(this.getDE())&0xff; cycles=8; break; }
      case 0x1b: { const de=this.getDE(); this.cycleOamBug(de); this.setDE((de-1)&0xffff); cycles=8; break; }
      case 0x1c: { this.e = this.inc8(this.e); cycles=4; break; }
      case 0x1d: { this.e = this.dec8(this.e); cycles=4; break; }
      case 0x1e: { this.e = this.fetch8(); cycles=8; break; }
      case 0x1f: { const oldA=this.a; const oldC=this.getC()?1:0; const bit0=oldA&1; this.a = ((oldA>>1)|(oldC<<7))&0xff; this.setZ(false); this.setN(false); this.setH(false); this.setC(!!bit0); cycles=4; break; }
      // 0x2_
      case 0x20: { const off=signed8(this.fetch8()); if (!this.getZ()) { this.pc=(this.pc+off)&0xffff; this.cycleOamBug(this.pc); cycles=12; } else cycles=8; break; }
      case 0x21: { const v=this.fetch16(); this.setHL(v); cycles=12; break; }
      case 0x22: { const hl=this.getHL(); this.bus.write8(hl, this.a); this.setHL((hl+1)&0xffff); cycles=8; break; }
      case 0x23: { const hl=this.getHL(); this.cycleOamBug(hl); this.setHL((hl+1)&0xffff); cycles=8; break; }
      case 0x24: { this.h = this.inc8(this.h); cycles=4; break; }
      case 0x25: { this.h = this.dec8(this.h); cycles=4; break; }
      case 0x26: { this.h = this.fetch8(); cycles=8; break; }
      case 0x27: { // DAA — critical
        let a = this.a;
        let c = this.getC();
        const n = this.getN();
        const h = this.getH();
        if (!n) {
          if (c || a>0x99) { a = (a+0x60)&0xff; c=true; }
          if (h || (a &0x0f)>0x09) { // careful: after first adjustment? Use adjusted low? Common impl checks (a&0x0F)>0x09 after maybe first adjust — we use original low nibble check that also covers adjusted case.
            // The spec says (a &0x0F)>0x09 or H. Since we may have added 0x60 already, need to re-evaluate low nibble after? Implement standard: if H or low>9 add 6.
            // Use current a's low nibble after first adjust for second condition? Let's do sequential: if H or (original low)>9, then add 6.
            // Simpler two-phase: separate flags — we already have h original.
            // We'll do: if H or (originalA low>9) adjust low.
            // But to match common correct GB DAA, we check after possible 0x60? Keep as: if h || (a &0x0f)>0x09? Actually a already incremented.
            // Many public domain correct implementations: if C||a>0x99 adjust high; if H||(a&0x0f)>0x09 adjust low.
            // That is what we have after first high adjustment: low may have changed if high adjust carried? 0x60 doesn't affect low nibble.
            // So safe.
          }
          // Now handle low adjustment
          // Need to recompute: can't rely on a after high adj for low condition only using H or low>9.
          // We'll redo correctly with temp original.
        }
        // Re-implement clean standard algorithm used by SameBoy/blargg:
        // Pseudocode from GBDev:
        // if N==0:
        //   if C || A>0x99: A+=0x60; C=1
        //   if H || (A&0x0f)>0x09: A+=0x06
        // else:
        //   if C: A-=0x60
        //   if H: A-=0x06
        // Z set, H=0
        // Need original A's low for second condition? Most emulators use adjusted A for second check (low >9 after high adjust unchanged anyway)
        // So we rewrite with straight:
        a = this.a; c=this.getC();
        const nFlag=this.getN(); const hFlag=this.getH();
        if (!nFlag) {
          if (c || a>0x99) { a=(a+0x60)&0xff; c=true; }
          if (hFlag || (a &0x0f)>0x09) { a=(a+0x06)&0xff; }
        } else {
          if (c) { a=(a-0x60)&0xff; }
          if (hFlag) { a=(a-0x06)&0xff; }
        }
        this.a=a &0xff;
        this.setZ(this.a===0);
        this.setH(false);
        this.setC(c);
        // N unchanged
        cycles=4; break;
      }
      case 0x28: { const off=signed8(this.fetch8()); if (this.getZ()) { this.pc=(this.pc+off)&0xffff; this.cycleOamBug(this.pc); cycles=12; } else cycles=8; break; }
      case 0x29: { const hl=this.getHL(); const res=(hl+hl)&0xffff; this.setN(false); this.setH(((hl&0xfff)+(hl&0xfff))>0xfff); this.setC((hl+hl)>0xffff); this.setHL(res); cycles=8; break; }
      case 0x2a: { const hl=this.getHL(); this.a = this.bus.read8(hl)&0xff; this.setHL((hl+1)&0xffff); cycles=8; break; }
      case 0x2b: { const hl=this.getHL(); this.cycleOamBug(hl); this.setHL((hl-1)&0xffff); cycles=8; break; }
      case 0x2c: { this.l = this.inc8(this.l); cycles=4; break; }
      case 0x2d: { this.l = this.dec8(this.l); cycles=4; break; }
      case 0x2e: { this.l = this.fetch8(); cycles=8; break; }
      case 0x2f: { this.a = (~this.a)&0xff; this.setN(true); this.setH(true); cycles=4; break; }
      // 0x3_
      case 0x30: { const off=signed8(this.fetch8()); if (!this.getC()) { this.pc=(this.pc+off)&0xffff; this.cycleOamBug(this.pc); cycles=12; } else cycles=8; break; }
      case 0x31: { const v=this.fetch16(); this.sp=v&0xffff; cycles=12; break; }
      case 0x32: { const hl=this.getHL(); this.bus.write8(hl, this.a); this.setHL((hl-1)&0xffff); cycles=8; break; }
      case 0x33: { const sp=this.sp; this.cycleOamBug(sp); this.sp=(sp+1)&0xffff; cycles=8; break; }
      case 0x34: { const hl=this.getHL(); const val=this.bus.read8(hl)&0xff; const res=this.inc8(val); this.bus.write8(hl,res); cycles=12; break; }
      case 0x35: { const hl=this.getHL(); const val=this.bus.read8(hl)&0xff; const res=this.dec8(val); this.bus.write8(hl,res); cycles=12; break; }
      case 0x36: { const v=this.fetch8(); this.bus.write8(this.getHL(),v); cycles=12; break; }
      case 0x37: { this.setN(false); this.setH(false); this.setC(true); cycles=4; break; }
      case 0x38: { const off=signed8(this.fetch8()); if (this.getC()) { this.pc=(this.pc+off)&0xffff; this.cycleOamBug(this.pc); cycles=12; } else cycles=8; break; }
      case 0x39: { const hl=this.getHL(); const sp=this.sp; const res=(hl+sp)&0xffff; this.setN(false); this.setH(((hl&0xfff)+(sp&0xfff))>0xfff); this.setC((hl+sp)>0xffff); this.setHL(res); cycles=8; break; }
      case 0x3a: { const hl=this.getHL(); this.a = this.bus.read8(hl)&0xff; this.setHL((hl-1)&0xffff); cycles=8; break; }
      case 0x3b: { const sp=this.sp; this.cycleOamBug(sp); this.sp=(sp-1)&0xffff; cycles=8; break; }
      case 0x3c: { this.a = this.inc8(this.a); cycles=4; break; }
      case 0x3d: { this.a = this.dec8(this.a); cycles=4; break; }
      case 0x3e: { this.a = this.fetch8(); cycles=8; break; }
      case 0x3f: { const oldC=this.getC(); this.setN(false); this.setH(false); this.setC(!oldC); cycles=4; break; }
      // 0x40-0x7F LD r,r / HALT
      case 0x40: this.b=this.b; cycles=4; break;
      case 0x41: this.b=this.c; cycles=4; break;
      case 0x42: this.b=this.d; cycles=4; break;
      case 0x43: this.b=this.e; cycles=4; break;
      case 0x44: this.b=this.h; cycles=4; break;
      case 0x45: this.b=this.l; cycles=4; break;
      case 0x46: this.b=this.readHL(); cycles=8; break;
      case 0x47: this.b=this.a; cycles=4; break;
      case 0x48: this.c=this.b; cycles=4; break;
      case 0x49: this.c=this.c; cycles=4; break;
      case 0x4a: this.c=this.d; cycles=4; break;
      case 0x4b: this.c=this.e; cycles=4; break;
      case 0x4c: this.c=this.h; cycles=4; break;
      case 0x4d: this.c=this.l; cycles=4; break;
      case 0x4e: this.c=this.readHL(); cycles=8; break;
      case 0x4f: this.c=this.a; cycles=4; break;
      case 0x50: this.d=this.b; cycles=4; break;
      case 0x51: this.d=this.c; cycles=4; break;
      case 0x52: this.d=this.d; cycles=4; break;
      case 0x53: this.d=this.e; cycles=4; break;
      case 0x54: this.d=this.h; cycles=4; break;
      case 0x55: this.d=this.l; cycles=4; break;
      case 0x56: this.d=this.readHL(); cycles=8; break;
      case 0x57: this.d=this.a; cycles=4; break;
      case 0x58: this.e=this.b; cycles=4; break;
      case 0x59: this.e=this.c; cycles=4; break;
      case 0x5a: this.e=this.d; cycles=4; break;
      case 0x5b: this.e=this.e; cycles=4; break;
      case 0x5c: this.e=this.h; cycles=4; break;
      case 0x5d: this.e=this.l; cycles=4; break;
      case 0x5e: this.e=this.readHL(); cycles=8; break;
      case 0x5f: this.e=this.a; cycles=4; break;
      case 0x60: this.h=this.b; cycles=4; break;
      case 0x61: this.h=this.c; cycles=4; break;
      case 0x62: this.h=this.d; cycles=4; break;
      case 0x63: this.h=this.e; cycles=4; break;
      case 0x64: this.h=this.h; cycles=4; break;
      case 0x65: this.h=this.l; cycles=4; break;
      case 0x66: this.h=this.readHL(); cycles=8; break;
      case 0x67: this.h=this.a; cycles=4; break;
      case 0x68: this.l=this.b; cycles=4; break;
      case 0x69: this.l=this.c; cycles=4; break;
      case 0x6a: this.l=this.d; cycles=4; break;
      case 0x6b: this.l=this.e; cycles=4; break;
      case 0x6c: this.l=this.h; cycles=4; break;
      case 0x6d: this.l=this.l; cycles=4; break;
      case 0x6e: this.l=this.readHL(); cycles=8; break;
      case 0x6f: this.l=this.a; cycles=4; break;
      case 0x70: this.writeHL(this.b); cycles=8; break;
      case 0x71: this.writeHL(this.c); cycles=8; break;
      case 0x72: this.writeHL(this.d); cycles=8; break;
      case 0x73: this.writeHL(this.e); cycles=8; break;
      case 0x74: this.writeHL(this.h); cycles=8; break;
      case 0x75: this.writeHL(this.l); cycles=8; break;
      case 0x76: { // HALT
        const ie=this.rawBus.read8(0xffff)&0xff;
        const iff=this.rawBus.read8(0xff0f)&0xff;
        const pending=(ie & iff)&0x1f;
        if (pending!==0) {
          if (this.ime || this.eiDelay>0) {
            // IME=1 (or EI delay expiring after this instruction,
            // SameBoy ime_toggle already applied at HALT execution)
            // + pending: don't halt; PC backs up to the HALT so
            // dispatch pushes the HALT address and RETI re-executes
            // it. Without the eiDelay case, EI;HALT with a pending
            // interrupt set the HALT bug and the handler's first
            // fetch lost its PC increment (daid ppu_scanline_bgp
            // jumped into VRAM).
            this.pc = (this.pc - 1) & 0xffff;
          } else {
            // IME=0 + pending: HALT bug, don't halt, next op fetched twice
            this.haltBug=true;
          }
        } else {
          this.halted=true;
          this.justHalted=true;
        }
        cycles=4; break;
      }
      case 0x77: this.writeHL(this.a); cycles=8; break;
      case 0x78: this.a=this.b; cycles=4; break;
      case 0x79: this.a=this.c; cycles=4; break;
      case 0x7a: this.a=this.d; cycles=4; break;
      case 0x7b: this.a=this.e; cycles=4; break;
      case 0x7c: this.a=this.h; cycles=4; break;
      case 0x7d: this.a=this.l; cycles=4; break;
      case 0x7e: this.a=this.readHL(); cycles=8; break;
      case 0x7f: this.a=this.a; cycles=4; break;
      // 0x80-0xBF
      case 0x80: this.a=this.add8(this.a,this.b); cycles=4; break;
      case 0x81: this.a=this.add8(this.a,this.c); cycles=4; break;
      case 0x82: this.a=this.add8(this.a,this.d); cycles=4; break;
      case 0x83: this.a=this.add8(this.a,this.e); cycles=4; break;
      case 0x84: this.a=this.add8(this.a,this.h); cycles=4; break;
      case 0x85: this.a=this.add8(this.a,this.l); cycles=4; break;
      case 0x86: this.a=this.add8(this.a,this.readHL()); cycles=8; break;
      case 0x87: this.a=this.add8(this.a,this.a); cycles=4; break;
      case 0x88: this.a=this.adc8(this.a,this.b); cycles=4; break;
      case 0x89: this.a=this.adc8(this.a,this.c); cycles=4; break;
      case 0x8a: this.a=this.adc8(this.a,this.d); cycles=4; break;
      case 0x8b: this.a=this.adc8(this.a,this.e); cycles=4; break;
      case 0x8c: this.a=this.adc8(this.a,this.h); cycles=4; break;
      case 0x8d: this.a=this.adc8(this.a,this.l); cycles=4; break;
      case 0x8e: this.a=this.adc8(this.a,this.readHL()); cycles=8; break;
      case 0x8f: this.a=this.adc8(this.a,this.a); cycles=4; break;
      case 0x90: this.a=this.sub8(this.a,this.b); cycles=4; break;
      case 0x91: this.a=this.sub8(this.a,this.c); cycles=4; break;
      case 0x92: this.a=this.sub8(this.a,this.d); cycles=4; break;
      case 0x93: this.a=this.sub8(this.a,this.e); cycles=4; break;
      case 0x94: this.a=this.sub8(this.a,this.h); cycles=4; break;
      case 0x95: this.a=this.sub8(this.a,this.l); cycles=4; break;
      case 0x96: this.a=this.sub8(this.a,this.readHL()); cycles=8; break;
      case 0x97: this.a=this.sub8(this.a,this.a); cycles=4; break; // sets Z
      case 0x98: this.a=this.sbc8(this.a,this.b); cycles=4; break;
      case 0x99: this.a=this.sbc8(this.a,this.c); cycles=4; break;
      case 0x9a: this.a=this.sbc8(this.a,this.d); cycles=4; break;
      case 0x9b: this.a=this.sbc8(this.a,this.e); cycles=4; break;
      case 0x9c: this.a=this.sbc8(this.a,this.h); cycles=4; break;
      case 0x9d: this.a=this.sbc8(this.a,this.l); cycles=4; break;
      case 0x9e: this.a=this.sbc8(this.a,this.readHL()); cycles=8; break;
      case 0x9f: this.a=this.sbc8(this.a,this.a); cycles=4; break;
      case 0xa0: this.a=this.and8(this.a,this.b); cycles=4; break;
      case 0xa1: this.a=this.and8(this.a,this.c); cycles=4; break;
      case 0xa2: this.a=this.and8(this.a,this.d); cycles=4; break;
      case 0xa3: this.a=this.and8(this.a,this.e); cycles=4; break;
      case 0xa4: this.a=this.and8(this.a,this.h); cycles=4; break;
      case 0xa5: this.a=this.and8(this.a,this.l); cycles=4; break;
      case 0xa6: this.a=this.and8(this.a,this.readHL()); cycles=8; break;
      case 0xa7: this.a=this.and8(this.a,this.a); cycles=4; break;
      case 0xa8: this.a=this.xor8(this.a,this.b); cycles=4; break;
      case 0xa9: this.a=this.xor8(this.a,this.c); cycles=4; break;
      case 0xaa: this.a=this.xor8(this.a,this.d); cycles=4; break;
      case 0xab: this.a=this.xor8(this.a,this.e); cycles=4; break;
      case 0xac: this.a=this.xor8(this.a,this.h); cycles=4; break;
      case 0xad: this.a=this.xor8(this.a,this.l); cycles=4; break;
      case 0xae: this.a=this.xor8(this.a,this.readHL()); cycles=8; break;
      case 0xaf: this.a=this.xor8(this.a,this.a); cycles=4; break; // clears A, Z=1
      case 0xb0: this.a=this.or8(this.a,this.b); cycles=4; break;
      case 0xb1: this.a=this.or8(this.a,this.c); cycles=4; break;
      case 0xb2: this.a=this.or8(this.a,this.d); cycles=4; break;
      case 0xb3: this.a=this.or8(this.a,this.e); cycles=4; break;
      case 0xb4: this.a=this.or8(this.a,this.h); cycles=4; break;
      case 0xb5: this.a=this.or8(this.a,this.l); cycles=4; break;
      case 0xb6: this.a=this.or8(this.a,this.readHL()); cycles=8; break;
      case 0xb7: this.a=this.or8(this.a,this.a); cycles=4; break;
      case 0xb8: this.cp8(this.a,this.b); cycles=4; break;
      case 0xb9: this.cp8(this.a,this.c); cycles=4; break;
      case 0xba: this.cp8(this.a,this.d); cycles=4; break;
      case 0xbb: this.cp8(this.a,this.e); cycles=4; break;
      case 0xbc: this.cp8(this.a,this.h); cycles=4; break;
      case 0xbd: this.cp8(this.a,this.l); cycles=4; break;
      case 0xbe: this.cp8(this.a,this.readHL()); cycles=8; break;
      case 0xbf: this.cp8(this.a,this.a); cycles=4; break;
      // 0xC_
      case 0xc0: { // RET NZ
        if (!this.getZ()) { this.pc=this.pop16(1); cycles=20; } else cycles=8; break;
      }
      case 0xc1: { this.setBC(this.pop16()); cycles=12; break; }
      case 0xc2: { const a16=this.fetch16(); if (!this.getZ()) { this.pc=a16; cycles=16; } else cycles=12; break; }
      case 0xc3: { const a16=this.fetch16(); this.pc=a16; cycles=16; break; }
      case 0xc4: { const a16=this.fetch16(); if (!this.getZ()) { this.push16(this.pc); this.pc=a16; cycles=24; } else cycles=12; break; }
      case 0xc5: { this.push16(this.getBC()); cycles=16; break; }
      case 0xc6: { const v=this.fetch8(); this.a=this.add8(this.a,v); cycles=8; break; }
      case 0xc7: { this.push16(this.pc); this.pc=0x0000; cycles=16; break; }
      case 0xc8: { if (this.getZ()) { this.pc=this.pop16(1); cycles=20; } else cycles=8; break; }
      case 0xc9: { this.pc=this.pop16(); cycles=16; break; }
      case 0xca: { const a16=this.fetch16(); if (this.getZ()) { this.pc=a16; cycles=16; } else cycles=12; break; }
      case 0xcb: { // CB prefix — decode second byte
        const cb = this.fetch8();
        cycles = this.executeCB(cb);
        break;
      }
      case 0xcc: { const a16=this.fetch16(); if (this.getZ()) { this.push16(this.pc); this.pc=a16; cycles=24; } else cycles=12; break; }
      case 0xcd: { const a16=this.fetch16(); this.push16(this.pc); this.pc=a16; cycles=24; break; }
      case 0xce: { const v=this.fetch8(); this.a=this.adc8(this.a,v); cycles=8; break; }
      case 0xcf: { this.push16(this.pc); this.pc=0x0008; cycles=16; break; }
      case 0xd0: { if (!this.getC()) { this.pc=this.pop16(1); cycles=20; } else cycles=8; break; }
      case 0xd1: { this.setDE(this.pop16()); cycles=12; break; }
      case 0xd2: { const a16=this.fetch16(); if (!this.getC()) { this.pc=a16; cycles=16; } else cycles=12; break; }
      case 0xd4: { const a16=this.fetch16(); if (!this.getC()) { this.push16(this.pc); this.pc=a16; cycles=24; } else cycles=12; break; }
      case 0xd5: { this.push16(this.getDE()); cycles=16; break; }
      case 0xd6: { const v=this.fetch8(); this.a=this.sub8(this.a,v); cycles=8; break; }
      case 0xd7: { this.push16(this.pc); this.pc=0x0010; cycles=16; break; }
      case 0xd8: { if (this.getC()) { this.pc=this.pop16(1); cycles=20; } else cycles=8; break; }
      case 0xd9: { this.pc=this.pop16(); this.ime=true; this.eiDelay=0; cycles=16; break; } // RETI
      case 0xda: { const a16=this.fetch16(); if (this.getC()) { this.pc=a16; cycles=16; } else cycles=12; break; }
      case 0xdc: { const a16=this.fetch16(); if (this.getC()) { this.push16(this.pc); this.pc=a16; cycles=24; } else cycles=12; break; }
      case 0xde: { const v=this.fetch8(); this.a=this.sbc8(this.a,v); cycles=8; break; }
      case 0xdf: { this.push16(this.pc); this.pc=0x0018; cycles=16; break; }
      case 0xe0: { const a8=this.fetch8(); this.bus.write8(0xff00+a8, this.a); cycles=12; break; }
      case 0xe1: { this.setHL(this.pop16()); cycles=12; break; }
      case 0xe2: { this.bus.write8(0xff00+this.c, this.a); cycles=8; break; }
      case 0xe5: { this.push16(this.getHL()); cycles=16; break; }
      case 0xe6: { const v=this.fetch8(); this.a=this.and8(this.a,v); cycles=8; break; }
      case 0xe7: { this.push16(this.pc); this.pc=0x0020; cycles=16; break; }
      case 0xe8: { // ADD SP,r8
        const off=signed8(this.fetch8()); const uOff=off &0xff;
        const sp=this.sp;
        const res=(sp+off)&0xffff;
        this.setZ(false); this.setN(false);
        this.setH(((sp &0xf)+(uOff &0xf))>0xf);
        this.setC(((sp &0xff)+(uOff &0xff))>0xff);
        this.sp=res;
        cycles=16; break;
      }
      case 0xe9: { this.pc=this.getHL(); cycles=4; break; }
      case 0xea: { const a16=this.fetch16(); this.bus.write8(a16, this.a); cycles=16; break; }
      case 0xee: { const v=this.fetch8(); this.a=this.xor8(this.a,v); cycles=8; break; }
      case 0xef: { this.push16(this.pc); this.pc=0x0028; cycles=16; break; }
      case 0xf0: { const a8=this.fetch8(); this.a=this.bus.read8(0xff00+a8)&0xff; cycles=12; break; }
      case 0xf1: { const v=this.pop16(); this.setAF(v); // lower nibble of F masked already in setAF
        cycles=12; break;
      }
      case 0xf2: { this.a=this.bus.read8(0xff00+this.c)&0xff; cycles=8; break; }
      case 0xf3: { this.ime=false; this.eiDelay=0; cycles=4; break; } // DI
      case 0xf5: { this.push16(this.getAF()); cycles=16; break; }
      case 0xf6: { const v=this.fetch8(); this.a=this.or8(this.a,v); cycles=8; break; }
      case 0xf7: { this.push16(this.pc); this.pc=0x0030; cycles=16; break; }
      case 0xf8: { // LD HL,SP+r8
        const off=signed8(this.fetch8()); const uOff=off &0xff;
        const sp=this.sp;
        const res=(sp+off)&0xffff;
        this.setZ(false); this.setN(false);
        this.setH(((sp &0xf)+(uOff &0xf))>0xf);
        this.setC(((sp &0xff)+(uOff &0xff))>0xff);
        this.setHL(res);
        cycles=12; break;
      }
      case 0xf9: { this.sp=this.getHL(); this.cycleOamBug(this.getHL()); cycles=8; break; }
      case 0xfa: { const a16=this.fetch16(); this.a=this.bus.read8(a16)&0xff; cycles=16; break; }
      case 0xfb: { if (!this.ime && this.eiDelay===0) this.eiDelay=2; cycles=4; break; } // EI (delay not retriggered by EI slide)
      case 0xfe: { const v=this.fetch8(); this.cp8(this.a,v); cycles=8; break; }
      case 0xff: { this.push16(this.pc); this.pc=0x0038; cycles=16; break; }
      default: {
        // Should not reach (illegal handled above), treat as NOP to keep alive
        cycles=4; break;
      }
    }

    // EI delay handling — decrement after instruction executed
    if (this.eiDelay>0) {
      this.eiDelay--;
      if (this.eiDelay===0) {
        this.ime=true;
      }
    }

    // Ensure F lower nibble always 0
    this.f &= 0xf0;

    // SameBoy: flush pending cycles at end of instruction
    if (this.pendingCycles) {
      // Pending holds the last M's 4 T not yet advanced
      this.flushPending();
    }
    // Tick any remaining internal cycles not yet accounted via bus accesses
    if (this.cyclesTickedInStep < cycles) {
      this.tick(cycles - this.cyclesTickedInStep);
    } else if (this.cyclesTickedInStep > cycles) {
      // Over-ticked due to extra reads (e.g., halt wake) – should not happen for normal opcodes
      // Clamp – we already ticked more than declared, keep as ticked
      cycles = this.cyclesTickedInStep;
    }

    // If PC increment was skipped due to HALT bug, we already left PC at opcode addr.
    // Need to ensure that for multi-byte instructions that fetched immediates, those fetches already advanced PC from that base but with off-by-one duplicate fetch.
    // Our implementation for pcIncSkipped case uses fetch8() for immediates which reads from PC (still pointing to opcode) then increments, thus duplicating opcode as immediate — hardware accurate.
    // For single-byte case, PC remains same, so next iteration will refetch same opcode (double execution). That's intended.
    // Mark if we skipped so that next step doesn't accidentally double decrement? Nothing more.

    // Return T-cycles (4 per M-cycle). Conditional calls above already set proper T-cycles.

    // Safety: cycles should be multiple of 4? Some are 12,8,16,20,24 — all multiples of 4 yes.
    return cycles;
  }

  private executeCB(cb: number): number {
    const rIdx = cb & 0x07;
    const bit = (cb>>3)&0x07;
    const isHL = rIdx===6;
    const getReg = (): number => {
      switch(rIdx){
        case 0: return this.b;
        case 1: return this.c;
        case 2: return this.d;
        case 3: return this.e;
        case 4: return this.h;
        case 5: return this.l;
        case 6: return this.readHL();
        case 7: return this.a;
        default: return 0;
      }
    };
    const setReg = (v:number): void => {
      v&=0xff;
      switch(rIdx){
        case 0: this.b=v; break;
        case 1: this.c=v; break;
        case 2: this.d=v; break;
        case 3: this.e=v; break;
        case 4: this.h=v; break;
        case 5: this.l=v; break;
        case 6: this.writeHL(v); break;
        case 7: this.a=v; break;
      }
    };

    if (cb<0x40) {
      // rot/shift/swap category
      const op = (cb>>3)&0x07;
      let val = getReg();
      let res=0; let cFlag=false;
      switch(op){
        case 0: { // RLC
          cFlag = (val>>7)&1 ? true:false;
          res = ((val<<1)|(val>>7))&0xff;
          this.setZ(res===0); this.setN(false); this.setH(false); this.setC(cFlag);
          break;
        }
        case 1: { // RRC
          cFlag = (val&1)?true:false;
          res = ((val>>1)|(val<<7))&0xff;
          this.setZ(res===0); this.setN(false); this.setH(false); this.setC(cFlag);
          break;
        }
        case 2: { // RL
          const oldC=this.getC()?1:0;
          cFlag = (val>>7)&1 ? true:false;
          res = ((val<<1)|oldC)&0xff;
          this.setZ(res===0); this.setN(false); this.setH(false); this.setC(cFlag);
          break;
        }
        case 3: { // RR
          const oldC=this.getC()?1:0;
          cFlag = (val&1)?true:false;
          res = ((val>>1)|(oldC<<7))&0xff;
          this.setZ(res===0); this.setN(false); this.setH(false); this.setC(cFlag);
          break;
        }
        case 4: { // SLA
          cFlag = (val>>7)&1 ? true:false;
          res = (val<<1)&0xff;
          this.setZ(res===0); this.setN(false); this.setH(false); this.setC(cFlag);
          break;
        }
        case 5: { // SRA
          cFlag = (val&1)?true:false;
          res = ((val>>1)|(val&0x80))&0xff;
          this.setZ(res===0); this.setN(false); this.setH(false); this.setC(cFlag);
          break;
        }
        case 6: { // SWAP
          res = ((val&0x0f)<<4)|((val>>4)&0x0f);
          this.setZ(res===0); this.setN(false); this.setH(false); this.setC(false);
          break;
        }
        case 7: { // SRL
          cFlag = (val&1)?true:false;
          res = (val>>1)&0xff;
          this.setZ(res===0); this.setN(false); this.setH(false); this.setC(cFlag);
          break;
        }
      }
      setReg(res);
      return isHL?16:8;
    } else if (cb<0x80) {
      // BIT
      const val=getReg();
      const bitSet = (val>>bit)&1;
      this.setZ(bitSet===0);
      this.setN(false);
      this.setH(true);
      // C unchanged
      return isHL?12:8;
    } else if (cb<0xc0) {
      // RES
      const val=getReg();
      const res = val & (~(1<<bit));
      setReg(res);
      return isHL?16:8;
    } else {
      // SET
      const val=getReg();
      const res = val | (1<<bit);
      setReg(res);
      return isHL?16:8;
    }
  }
}
