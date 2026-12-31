import { createFramebuffer, FB_W, FB_H } from "./framebuffer.js";
import { renderScanline, type ScanlineContext } from "./scanline.js";
// import { renderScanline, type ScanlineContext } from "./scanline.js";

type PpuMode = 0 | 1 | 2 | 3;

const LCDC_ENABLE = 0x80;
const LCDC_WIN_MAP = 0x40; // bit6
const LCDC_WIN_ENABLE = 0x20; // bit5
const LCDC_TILE_DATA = 0x10; // bit4
const LCDC_BG_MAP = 0x08; // bit3
const LCDC_OBJ_SIZE = 0x04; // bit2 0=8x8,1=8x16
const LCDC_OBJ_ENABLE = 0x02;
const LCDC_BG_ENABLE = 0x01; // DMG: 0=blank

const STAT_LYC_INT = 0x40; // bit6
const STAT_MODE2_INT = 0x20; // bit5
const STAT_MODE1_INT = 0x10; // bit4
const STAT_MODE0_INT = 0x08; // bit3
const STAT_LYC_FLAG = 0x04; // bit2 RO
const STAT_MODE_MASK = 0x03; // bits1-0 RO

// Interrupt bits in IF/IE
const INT_VBLANK = 0;
const INT_STAT = 1;

interface PpuIrqSink {
  requestInterrupt(bit: number): void;
}

export class PPU {
  private fb = createFramebuffer();
  private model: string;
  // CGB running a DMG cartridge: BGP/OBP shade mapping through the
  // boot-selected grayscale palettes instead of palette RAM colours.
  dmgCompat = false;

  // regs — stored as named fields for clarity but mirrored in regs array for serialize
  private lcdc = 0x91;
  private stat = 0x00; // writable bits 6-3, RO bits 2-0 handled dynamically
  private scy = 0;
  private scx = 0;
  private ly = 0;
  private lyc = 0;
  private dma = 0;
  private bgp = 0xfc;
  private obp0 = 0xff;
  private obp1 = 0xff;
  private wy = 0;
  private wx = 0;

  // line-start latching for Mealybug mid-scanline tests — latched at LY increment
  private scxLineStart = 0;
  private scyLineStart = 0;
  private bgpLineStart = 0xfc;
  private obp0LineStart = 0xff;
  private obp1LineStart = 0xff;

  private wxLineStart = 0;
  private lcdcLineStart = 0x91;

  // extended regs placeholder (CGB)
  private vbk = 0; // FF4F
  private bcps = 0; // FF68
  private ocps = 0; // FF6A
  private bgPalette = new Uint8Array(64); // 8*4*2 bytes
  private objPalette = new Uint8Array(64);

  // timing core
  private mode: PpuMode = 0;
  private cyclesInLine = 0; // dots 0..455 within current scanline
  private mode3Len = 172; // variable per line
  // Deferred scanline render: the last pixels leave the FIFO a few dots
  // after the modelled mode 3 end (SameBoy: x=158/159 output at dots
  // 255/256 with SCX=0, mode 3 STAT ends earlier), and a palette write
  // landing in that window must be in the write history when the line is
  // rendered. Pocketwright write-log dots run 1 dot after SameBoy's, so
  // the final palette write lands at dot 256, after the tick that
  // reaches it; rendering at mode3End+5 keeps STAT mode 0 timing
  // unchanged while including those writes. Sampling dots are computed
  // in the renderer, not from render time.
  private pendingRenderLy = -1;
  private pendingRenderDot = -1;

  // VRAM up to 16KB (CGB 2 banks)
  private vram = new Uint8Array(0x4000);
  private oam = new Uint8Array(0xa0);

  // compatibility old regs[0..0xb]  FF40..FF4B
  private regs = new Uint8Array(0x0c);

  // window internal line counter (increments only when window rendered)
  // WY trigger remembers if window has been triggered already this frame (per Pan Docs WY trigger latched)
  private wyTriggered = false;

  // WY delayed copy for live compare (DMG 2-dot, CGB 6-dot, DS 5)
  private wy2 = 0;
  private wy2_delay = 0;

  private weMasterPending = false;

  // Window persistence (SameBoy window_y, window_tile_x, wx_triggered)
  private window_y = -1;
  private window_tile_x = 0;
  private wx_triggered = false;

  // first line after LCD enable has no OAM search (mode 0 -> mode 3) per Mooneye lcdon_timing-GS
  private firstLineAfterEnable = false;
  private secondLineAfterEnable = false;
  private thirdLineAfterEnable = false;
  private lycEqLy = false;
  private lycEqLyFrozen = false;
  private lyEarly = 0;
  private oamPulseDelay = 0;
  private earlyLyDone = false;



  // STOP instruction handling (daid/stop_instr)
  private stopMode = false;
  private stopBlanked = false;
  private stopLcdcWasOn = false;

  // interrupt pending flags consumed by Bus/GameBoy
  vblankIrqPending = false;
  private vblankIrqArmed = false;
  statIrqPending = false;
  private statLine = false; // current STAT IRQ line state (level)
  private prevStatLine = false; // for edge detection if needed

  // DMA state
  private dmaActive = false;
  private dmaSrc = 0;
  private dmaOffset = 0; // bytes transferred so far (next OAM index)
  private dmaCycles = 0; // T-cycles elapsed in current transfer (incl. warmup)
  private dmaReader: ((a: number) => number) | null = null;
  private dmaPendingSrc = -1; // restart queued while old transfer finishes 2 M-cycles
  private dmaPendingDelay = 0;
  // Mode-2 OAM scan (SameBoy add_object_from_index): the scan reads
  // Y/X through a bus that is NOT refreshed while OAM DMA is active
  // and the CPU is running, so every index reuses the last-read Y/X
  // (ashiepaws strikethrough: DMA over mode 2/3 of LY68 leaves ten
  // sprites at the stale X from the previous line's last index).
  // While halted/stopped the bus is refreshed through the DMA OAM
  // conflict read, but pre-CGB-E models add no objects at all.
  // The scan is simulated per dot in tick() and snapshotted for the
  // deferred renderer and mode3Len; object fetch overwrites the Y
  // bus with the tile byte (renderer writes it back).
  private mode2YBus = 0;
  private mode2XBus = 0;
  cpuHalted = false; // set by GameBoy tick wiring
  cgbDoubleSpeed = false; // set by GameBoy tick wiring
  private scanSprites: { idx: number; x: number; y: number; tall: boolean }[] | null = null;
  private scanLy = -1;
  private scanSerial = -1;
  private lineSerial = 0;
  private absDots = 0;
  private lineStartAbs = 0;
  private dmaLog: { startAbs: number }[] = [];

  // irq sink optional
  private irqSink?: PpuIrqSink;



  // Turbo stepping: skip scanline rendering (framebuffer goes stale)
  // while keeping all PPU timing/STAT/IRQ behaviour exact. The
  // renderer is side-effect free, so re-enabling before a frame
  // starts renders that frame fully. Agent macro stepping renders
  // every 3rd frame for spectators and skips the rest.
  public skipRender = false;
  // mid-scanline register history for Mealybug m3_* tests: capture SCX/SCY/BGP writes during mode 3
  private scxWrites: { dot: number; ly: number; val: number }[] = [];
  private scyWrites: { dot: number; ly: number; val: number }[] = [];
  private bgpWrites: { dot: number; ly: number; val: number }[] = [];
  private obp0Writes: { dot: number; ly: number; val: number }[] = [];
  private obp1Writes: { dot: number; ly: number; val: number }[] = [];

  private wxWrites: { dot: number; ly: number; val: number }[] = [];
  private lcdcWrites: { dot: number; ly: number; val: number }[] = [];

  // CGB palette mid-scanline history for cgb-acid-hell
  private bgPaletteWrites: { dot: number; ly: number; idx: number; val: number; snap: Uint8Array; prevVal: number }[] = [];
  private objPaletteWrites: { dot: number; ly: number; idx: number; val: number; snap: Uint8Array; prevVal: number }[] = [];
  private initialBgPalettePerLine: Map<number, Uint8Array> = new Map();
  private initialObjPalettePerLine: Map<number, Uint8Array> = new Map();

  // OAM bug corruption tracking simple emulation

  constructor(opts: { model: string; irqSink?: PpuIrqSink }) {
    this.model = opts.model;
    this.irqSink = opts.irqSink;
  }

  setIrqSink(sink: PpuIrqSink) { this.irqSink = sink; }

  // STOP instruction — DMG blanks to white, CGB blanks to black unless executed in mode3 (keeps displaying)
  enterStop(isCgb: boolean, inMode3: boolean): void {
    if (this.stopMode) return;
    this.stopLcdcWasOn = this.isLcdOn();
    if (!this.stopLcdcWasOn) {
      // LCD already off: nothing to blank, PPU stays frozen.
      this.stopMode = true;
      this.stopBlanked = false;
      return;
    }
    if (isCgb) {
      if (inMode3) {
        this.stopMode = true;
        this.stopBlanked = false;
        return;
      }
      this.fb.fill(0);
      for (let i = 3; i < this.fb.length; i += 4) this.fb[i] = 0xff;
      this.stopMode = true;
      this.stopBlanked = true;
      this.lcdc &= ~LCDC_ENABLE;
      this.regs[0] = this.lcdc;
      this.mode = 0;
      this.stat &= ~STAT_MODE_MASK;
      return;
    }
    this.fb.fill(0xff);
    this.stopMode = true;
    this.stopBlanked = true;
    this.lcdc &= ~LCDC_ENABLE;
    this.regs[0] = this.lcdc;
    this.mode = 0;
    this.stat &= ~STAT_MODE_MASK;
  }

  // Joypad line low leaves stop mode: PPU resumes. If entry blanked
  // the display, LCDC enable is restored and the frame restarts
  // like an LCD off->on transition (daid does not test exit; this
  // keeps games that STOP for input rendering afterwards).
  exitStop(): void {
    if (!this.stopMode) return;
    this.stopMode = false;
    if (this.stopBlanked && this.stopLcdcWasOn) {
      this.lcdc |= LCDC_ENABLE;
      this.regs[0] = this.lcdc;
      this.ly = 0;
      this.cyclesInLine = 4;
      this.mode = 0 as PpuMode;
      this.firstLineAfterEnable = true;
      this.secondLineAfterEnable = false;
      this.thirdLineAfterEnable = false;
      this.clearMidScanlineHistory();
      this.latchLineStart();
    }
    this.stopBlanked = false;
    this.stopLcdcWasOn = false;
  }

  reset(): void {
    this.fb.fill(0);
    this.ly = 0;
    this.lyc = 0;
    this.mode = 0;
    this.cyclesInLine = 0;
    this.mode3Len = 172;
    this.pendingRenderLy = -1;
    this.pendingRenderDot = -1;
    this.vram.fill(0);
    {
      // POST_BOOT_VRAM — initial VRAM state after DMG boot ROM, tiles $00-$19 (416 bytes)
      // Covers blank tile $00, decompressed Nintendo logo tiles $01-$18, and ® tile $19
      // Several Mealybug PPU tests (e.g. m3_scx_low_3_bits) place ® tile on screen without loading it,
      // relying on boot ROM having left it in VRAM — so tiles $18/$19 must be present.
      // Bytes from dingbat gb.nim, verified against DMG boot ROM logo decompression.
      const POST_BOOT_VRAM = [
        0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,
        0xF0,0x00,0xF0,0x00,0xFC,0x00,0xFC,0x00,0xFC,0x00,0xFC,0x00,0xF3,0x00,0xF3,0x00,
        0x3C,0x00,0x3C,0x00,0x3C,0x00,0x3C,0x00,0x3C,0x00,0x3C,0x00,0x3C,0x00,0x3C,0x00,
        0xF0,0x00,0xF0,0x00,0xF0,0x00,0xF0,0x00,0x00,0x00,0x00,0x00,0xF3,0x00,0xF3,0x00,
        0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0xCF,0x00,0xCF,0x00,
        0x00,0x00,0x00,0x00,0x0F,0x00,0x0F,0x00,0x3F,0x00,0x3F,0x00,0x0F,0x00,0x0F,0x00,
        0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0xC0,0x00,0xC0,0x00,0x0F,0x00,0x0F,0x00,
        0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0xF0,0x00,0xF0,0x00,
        0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0xF3,0x00,0xF3,0x00,
        0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0xC0,0x00,0xC0,0x00,
        0x03,0x00,0x03,0x00,0x03,0x00,0x03,0x00,0x03,0x00,0x03,0x00,0xFF,0x00,0xFF,0x00,
        0xC0,0x00,0xC0,0x00,0xC0,0x00,0xC0,0x00,0xC0,0x00,0xC0,0x00,0xC3,0x00,0xC3,0x00,
        0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0xFC,0x00,0xFC,0x00,
        0xF3,0x00,0xF3,0x00,0xF0,0x00,0xF0,0x00,0xF0,0x00,0xF0,0x00,0xF0,0x00,0xF0,0x00,
        0x3C,0x00,0x3C,0x00,0xFC,0x00,0xFC,0x00,0xFC,0x00,0xFC,0x00,0x3C,0x00,0x3C,0x00,
        0xF3,0x00,0xF3,0x00,0xF3,0x00,0xF3,0x00,0xF3,0x00,0xF3,0x00,0xF3,0x00,0xF3,0x00,
        0xF3,0x00,0xF3,0x00,0xC3,0x00,0xC3,0x00,0xC3,0x00,0xC3,0x00,0xC3,0x00,0xC3,0x00,
        0xCF,0x00,0xCF,0x00,0xCF,0x00,0xCF,0x00,0xCF,0x00,0xCF,0x00,0xCF,0x00,0xCF,0x00,
        0x3C,0x00,0x3C,0x00,0x3F,0x00,0x3F,0x00,0x3C,0x00,0x3C,0x00,0x0F,0x00,0x0F,0x00,
        0x3C,0x00,0x3C,0x00,0xFC,0x00,0xFC,0x00,0x00,0x00,0x00,0x00,0xFC,0x00,0xFC,0x00,
        0xFC,0x00,0xFC,0x00,0xF0,0x00,0xF0,0x00,0xF0,0x00,0xF0,0x00,0xF0,0x00,0xF0,0x00,
        0xF3,0x00,0xF3,0x00,0xF3,0x00,0xF3,0x00,0xF3,0x00,0xF3,0x00,0xF0,0x00,0xF0,0x00,
        0xC3,0x00,0xC3,0x00,0xC3,0x00,0xC3,0x00,0xC3,0x00,0xC3,0x00,0xFF,0x00,0xFF,0x00,
        0xCF,0x00,0xCF,0x00,0xCF,0x00,0xCF,0x00,0xCF,0x00,0xCF,0x00,0xC3,0x00,0xC3,0x00,
        0x0F,0x00,0x0F,0x00,0x0F,0x00,0x0F,0x00,0x0F,0x00,0x0F,0x00,0xFC,0x00,0xFC,0x00,
        0x3C,0x00,0x42,0x00,0xB9,0x00,0xA5,0x00,0xB9,0x00,0xA5,0x00,0x42,0x00,0x3C,0x00,
      ];
      for (let i=0;i<POST_BOOT_VRAM.length && i<this.vram.length;i++) {
        this.vram[i] = POST_BOOT_VRAM[i];
      }
      // DMG boot ROM also leaves the logo tile indices in the $9800
      // map at $9904 (tiles $01-$0C, $19) and $9924 (tiles
      // $0D-$18); bully checks this initial map data on DMG. The
      // CGB boot ROM fades/clears the map before handoff to a CGB
      // cart, and samesuite CGB captures assume a clear map.
      if (this.model !== "CGB") {
        for (let i = 0; i < 12; i++) {
          this.vram[0x1904 + i] = i + 1;
          this.vram[0x1924 + i] = i + 0x0d;
        }
        this.vram[0x1910] = 0x19;
      }
    }
    this.oam.fill(0);
    this.regs.fill(0);
    this.lcdc = 0x91;
    this.stat = 0x00;
    this.scy = 0; this.scx = 0; this.wy = 0; this.wx = 0;
    this.bgp = 0xfc; this.obp0 = 0xff; this.obp1 = 0xff;
    this.dma = 0;
    this.vbk = 0; this.bcps = 0; this.ocps = 0;
    this.bgPalette.fill(0);
    this.objPalette.fill(0);
    if (this.model === "CGB" && !this.dmgCompat) {
      // CGB boot ROM fades all BG palettes to white before handoff
      // (Pan Docs power-up sequence); games may rely on it and only
      // write the colours they change (bully GBC writes colour 3
      // black and expects a white background).
      for (let i = 0; i < 64; i += 2) { this.bgPalette[i] = 0xff; this.bgPalette[i + 1] = 0x7f; }
    }
    if (this.dmgCompat) this.syncCompatPalettes();
    this.wyTriggered = false;
    this.wy2 = 0;
    this.wy2_delay = 0;
    this.weMasterPending = false;
    this.window_y = -1;
    this.window_tile_x = 0;
    this.wx_triggered = false;
    this.firstLineAfterEnable = false;
    this.secondLineAfterEnable = false;
    this.thirdLineAfterEnable = false;
    this.lycEqLy = this.ly === this.lyc;
    this.lycEqLyFrozen = this.lycEqLy;
    this.lyEarly = 0;
    this.oamPulseDelay = 0;
    this.earlyLyDone = false;


    this.stopMode = false;
    this.stopBlanked = false;
    this.clearMidScanlineHistory();
    this.latchLineStart();
    this.vblankIrqPending = false;
    this.statIrqPending = false;
    this.statLine = false; this.prevStatLine = false;
    this.dmaActive = false; this.dmaOffset = 0; this.dmaCycles = 0; this.dmaPendingSrc = -1; this.dmaPendingDelay = 0;
    this.mode2YBus = 0; this.mode2XBus = 0; this.scanSprites = null; this.scanLy = -1; this.dmaLog = [];
    this.regs[0] = this.lcdc;
    // after reset with LCD on, mode should be 2 at line 0 start
    if (this.isLcdOn()) {
      this.mode = 2;
      this.updateMode3Len();
    }
  }

  // DMG compatibility palettes: each BGP/OBP 2-bit shade field selects
  // a grayscale level (white/light/dark/black). Materialised into
  // palette RAM so the CGB colour path renders compat output; BG
  // palette 0 is the one tile attributes select (bank 1 is zeroed).
  private syncCompatPalettes(): void {
    const levels = [31, 21, 10, 0]; // RGB555 gray per shade
    const fill = (ram: Uint8Array, pal: number, reg: number) => {
      for (let i = 0; i < 4; i++) {
        const k = levels[(reg >> (i * 2)) & 3];
        const c = k * 1057; // r5=g5=b5=k
        ram[pal * 8 + i * 2] = c & 0xff;
        ram[pal * 8 + i * 2 + 1] = (c >> 8) & 0xff;
      }
    };
    for (let pal = 0; pal < 8; pal++) fill(this.bgPalette, pal, this.bgp);
    fill(this.objPalette, 0, this.obp0);
    fill(this.objPalette, 1, this.obp1);
    for (let pal = 2; pal < 8; pal++) fill(this.objPalette, pal, this.obp0);
  }

  // DMG-compat BGP/OBP writes materialise into palette RAM; record
  // a snapshot per write (like BCPD/OCPD) so the CGB colour path
  // samples mid-scanline palette changes at the right dot instead
  // of using whatever BGP was last synced before render.
  private recordCompatPaletteWrites(prevBg: Uint8Array, prevObj: Uint8Array): void {
    if (!this.isLcdOn() || this.ly >= 144) return;
    const record = (
      ram: Uint8Array,
      writes: { dot: number; ly: number; idx: number; val: number; snap: Uint8Array; prevVal: number }[],
      initial: Map<number, Uint8Array>,
      prevSnap: Uint8Array,
    ) => {
      if (!initial.has(this.ly)) initial.set(this.ly, prevSnap);
      const snap = new Uint8Array(64);
      snap.set(ram);
      writes.push({ dot: this.cyclesInLine, ly: this.ly, idx: 0, val: snap[0], snap, prevVal: prevSnap[0] });
      if (writes.length > 32) writes.shift();
    };
    record(this.bgPalette, this.bgPaletteWrites, this.initialBgPalettePerLine, prevBg);
    record(this.objPalette, this.objPaletteWrites, this.initialObjPalettePerLine, prevObj);
  }

  /** Drop log entries that belong to a line other than the one starting. */
  private dropWritesFromOtherLines(): void {
    const ly = this.ly;
    const keep = <T extends { ly: number }>(log: T[]): T[] =>
      log.length === 0 ? log : log.filter((e) => e.ly === ly);
    this.scxWrites = keep(this.scxWrites);
    this.scyWrites = keep(this.scyWrites);
    this.bgpWrites = keep(this.bgpWrites);
    this.obp0Writes = keep(this.obp0Writes);
    this.obp1Writes = keep(this.obp1Writes);
    this.wxWrites = keep(this.wxWrites);
    this.lcdcWrites = keep(this.lcdcWrites);
    this.bgPaletteWrites = keep(this.bgPaletteWrites);
    this.objPaletteWrites = keep(this.objPaletteWrites);
    for (const k of this.initialBgPalettePerLine.keys()) if (k !== ly) this.initialBgPalettePerLine.delete(k);
    for (const k of this.initialObjPalettePerLine.keys()) if (k !== ly) this.initialObjPalettePerLine.delete(k);
  }

  private clearMidScanlineHistory(): void {
    this.scxWrites = [];
    this.scyWrites = [];
    this.bgpWrites = [];
    this.obp0Writes = [];
    this.obp1Writes = [];

    this.wxWrites = [];
    this.lcdcWrites = [];
    this.bgPaletteWrites = [];
    this.objPaletteWrites = [];
    this.initialBgPalettePerLine.clear();
    this.initialObjPalettePerLine.clear();
  }

  private latchLineStart(): void {
    this.scxLineStart = this.scx;
    this.scyLineStart = this.scy;
    this.bgpLineStart = this.bgp;
    this.obp0LineStart = this.obp0;
    this.obp1LineStart = this.obp1;

    this.wxLineStart = this.wx;
    this.lcdcLineStart = this.lcdc;
  }

  // ----------------- public framebuffer -----------------
  framebuffer(): Uint8Array {
    return this.fb;
  }
  get lyPublic(): number { return this.ly; }
  get modePublic(): number { return this.mode; }
  get lcdOnPublic(): boolean { return this.isLcdOn(); }

  // ----------------- VRAM/OAM access with restrictions -----------------
  // Blocking ends at dot 85+mode3Len, the same dot the STAT mode
  // bits leave mode 3 (physical window 80..80+mode3Len lagged 5).
  // Evidence: mooneye lcdon_timing samples OAM at dot 253 of the
  // first line after LCD enable (blocked, $FF) and dot 257 of the
  // second line (accessible); intr_2_oam_ok_timing's handler reads
  // OAM at dot 256 of a normal line and SameBoy returns $FF.
  private isLcdOn(): boolean { return (this.lcdc & LCDC_ENABLE) !== 0; }

  private isVramBlocked(): boolean {
    if (!this.isLcdOn() || this.ly >= 144) return false;
    if (this.firstLineAfterEnable) {
      const mode3End = 85 + this.mode3Len;
      return this.cyclesInLine >= 84 && this.cyclesInLine < mode3End;
    } else if (this.secondLineAfterEnable) {
      const mode3End = 85 + this.mode3Len;
      return this.cyclesInLine >= 80 && this.cyclesInLine < mode3End;
    } else {
      const mode3End = 85 + this.mode3Len;
      return this.cyclesInLine >= 80 && this.cyclesInLine < mode3End;
    }
  }

  private isVramWriteBlocked(): boolean {
    if (!this.isLcdOn() || this.ly >= 144) return false;
    if (this.firstLineAfterEnable) {
      const mode3End = 85 + this.mode3Len;
      return this.cyclesInLine >= 84 && this.cyclesInLine < mode3End;
    } else if (this.secondLineAfterEnable) {
      const mode3End = 85 + this.mode3Len;
      return this.cyclesInLine >= 84 && this.cyclesInLine < mode3End;
    } else {
      const mode3End = 85 + this.mode3Len;
      return this.cyclesInLine >= 84 && this.cyclesInLine < mode3End;
    }
  }

  private isOamBlocked(): boolean {
    if (!this.isLcdOn() || this.ly >= 144) return false;
    if (this.firstLineAfterEnable) {
      const mode3End = 85 + this.mode3Len;
      return this.cyclesInLine >= 84 && this.cyclesInLine < mode3End;
    } else if (this.secondLineAfterEnable) {
      const mode3End = 85 + this.mode3Len;
      return this.cyclesInLine < mode3End;
    } else {
      const mode3End = 85 + this.mode3Len;
      return this.cyclesInLine < mode3End;
    }
  }

  private isOamWriteBlocked(): boolean {
    if (!this.isLcdOn() || this.ly >= 144) return false;
    if (this.firstLineAfterEnable) {
      const mode3End = 85 + this.mode3Len;
      return this.cyclesInLine >= 84 && this.cyclesInLine < mode3End;
    } else if (this.secondLineAfterEnable) {
      const mode3End = 85 + this.mode3Len;
      return (this.cyclesInLine >= 4 && this.cyclesInLine < 80) || (this.cyclesInLine >= 84 && this.cyclesInLine < mode3End);
    } else {
      const mode3End = 85 + this.mode3Len;
      return (this.cyclesInLine >= 4 && this.cyclesInLine < 80) || (this.cyclesInLine >= 84 && this.cyclesInLine < mode3End);
    }
  }

  readVram(addr: number): number {
    if (this.isVramBlocked()) {
      return 0xff; // DMG restriction
    }
    const isCgb = this.model === "CGB";
    const bankOffset = (isCgb && (this.vbk & 1) === 1) ? 0x2000 : 0x0000;
    const offset = (addr & 0x1fff) + bankOffset;
    if (offset >= this.vram.length) return 0xff;
    return this.vram[offset];
  }

  writeVram(addr: number, v: number): void {
    if (this.isVramWriteBlocked()) return; // blocked
    const isCgb = this.model === "CGB";
    const bankOffset = (isCgb && (this.vbk & 1) === 1) ? 0x2000 : 0x0000;
    const offset = (addr & 0x1fff) + bankOffset;
    if (offset >= this.vram.length) return;
    this.vram[offset] = v & 0xff;
  }

  // Direct VRAM access for HDMA/GDMA — bypasses mode3 blocking
  writeVramDirect(offset: number, v: number): void {
    const isCgb = this.model === "CGB";
    const bankOffset = (isCgb && (this.vbk & 1) === 1) ? 0x2000 : 0x0000;
    const idx = (offset & 0x1fff) + bankOffset;
    if (idx >= this.vram.length) return;
    this.vram[idx] = v & 0xff;
  }

  writeVramImmediate(offset: number, v: number): void {
    // alias for direct used by bus
    this.writeVramDirect(offset, v);
  }

  readVramDirect(offset: number): number {
    const isCgb = this.model === "CGB";
    const bankOffset = (isCgb && (this.vbk & 1) === 1) ? 0x2000 : 0x0000;
    const idx = (offset & 0x1fff) + bankOffset;
    if (idx >= this.vram.length) return 0xff;
    return this.vram[idx];
  }

  readOam(addr: number): number {
    if (addr < 0 || addr >= 0xa0) return 0xff;
    if (this.dmaActive && !(this.dmaCycles >= 4 && this.dmaCycles < 8)) return 0xff;
    // OAM inaccessible during mode 2/3 returns 0xFF but mode 2 also triggers corruption
    if (this.isOamBlocked() && this.ly < 144 && this.isLcdOn()) {
      // If currently in OAM scan, trigger bug (DMG only)
      if (this.model !== "CGB" && this.cyclesInLine < 80) {
        // Only trigger when in OAM scan portion
        if ((this.firstLineAfterEnable && false) ||
            (this.secondLineAfterEnable && this.cyclesInLine >= 4 && this.cyclesInLine < 80) ||
            (!this.firstLineAfterEnable && !this.secondLineAfterEnable && this.cyclesInLine < 80)) {
          this.triggerOamBugRead();
        }
      }
      return 0xff;
    }
    if (this.dmaActive && !(this.dmaCycles >= 4 && this.dmaCycles < 8)) return 0xff;
    return this.oam[addr] ?? 0xff;
  }

  // CPU read of the unusable area FEA0-FF00: SameBoy
  // read_high_memory triggers read corruption for the whole
  // FE00-FF00 range while OAM write is blocked (blargg
  // 8-instr_effect POP/LD A,(HL+) use $FEF0), same gating as
  // readOam. Return value stays $FF.
  readUnusableOam(): number {
    if (this.model !== "CGB" && this.isOamBlocked() && this.ly < 144 && this.isLcdOn() && this.cyclesInLine < 80) {
      if ((this.secondLineAfterEnable && this.cyclesInLine >= 4) ||
          (!this.firstLineAfterEnable && !this.secondLineAfterEnable)) {
        this.triggerOamBugRead();
      }
    }
    return 0xff;
  }

  // --- OAM corruption helpers (SameBoy) ---
  private getAccessedOamRow(): number {
    if (!this.isLcdOn()) return 0xff;
    if (this.firstLineAfterEnable) return 0xff; // first line after LCD enable has no OAM search per Mooneye
    if (this.mode !== 2) return 0xff;
    if (this.ly >= 144) return 0xff;
    // Neser b911e5d: current_oam_row offset = second?4:0, row=(dot-offset)/4
    // For DMG OAM bug, corruption window effectively starts ~1 M early (4 dots) = 452..455 of prev scanline as row0.
    // We keep early window for Blargg 4-scanline_timing, but apply offset for scan1.
    const offset = this.secondLineAfterEnable ? 4 : 0;
    let dot = this.cyclesInLine;
    // Early 4 dots before mode2 (452..455) still row0
    if (dot >= 452) {
      return 0; // row0 offset
    }
    if (dot < offset) return 0xff; // before OamScan start on scan1
    const rowIndex = Math.floor((dot - offset) / 4);
    if (rowIndex <0 || rowIndex >=20) return 0xff;
    return rowIndex * 8; // byte offset
  }

  private getOamWord(byteOff: number): number {
    if (byteOff <0 || byteOff+1 >= this.oam.length) return 0;
    return (this.oam[byteOff] | (this.oam[byteOff+1]<<8)) &0xffff;
  }
  private setOamWord(byteOff: number, w: number): void {
    if (byteOff <0 || byteOff+1 >= this.oam.length) return;
    this.oam[byteOff] = w &0xff;
    this.oam[byteOff+1] = (w>>8)&0xff;
  }
  private bitwiseGlitch(a:number,b:number,c:number): number {
    return (((a ^ c) & (b ^ c)) ^ c) &0xffff;
  }
  private bitwiseGlitchRead(a:number,b:number,c:number): number {
    return (b | (a & c)) &0xffff;
  }
  private bitwiseGlitchReadSecondary(a:number,b:number,c:number,d:number): number {
    return (b & (a | c | d) | (a & c & d)) &0xffff;
  }
  private bitwiseGlitchTertiary1(a:number,b:number,c:number,d:number,e:number): number {
    // a cur first, b prev third, c prev first, d two-back first, e four-back first
    return (c | (a & b & d & e)) &0xffff;
  }
  private bitwiseGlitchTertiary2(a:number,b:number,c:number,d:number,e:number): number {
    return ((c & (a | b | d | e)) | (a & b & d & e)) &0xffff;
  }
  private bitwiseGlitchTertiary3(a:number,b:number,c:number,d:number,e:number): number {
    return ((c & (a | b | d | e)) | (b & d & e)) &0xffff;
  }
  private bitwiseGlitchQuaternaryDmg(
    a0:number, b:number, c:number, d:number, e:number, f:number, g:number, h:number
  ): number {
    // a0 = OAM[0] first word, b cur first, c prev third, d prev second, e prev first, f two-back second, g two-back first, h four-back first
    // (e & (h | g | (~d & f) | c | b)) | (c & g & h)
    const notD = (~d) & 0xffff;
    return ((e & (h | g | (notD & f) | c | b)) | (c & g & h)) &0xffff;
  }
  // public for CPU IDU triggers
  // Hardware nuance: OAM scan corruption window starts ~1 M-cycle (4 dots) before mode 2 visible start,
  // aligning with Blargg tests 4-scanline_timing requiring window earlier.
  // So getAccessedOamRow uses cyclesInLine+4 shifted.
  triggerOamBugWrite(): void {
    if (this.model === "CGB") return;
    const rowOff = this.getAccessedOamRow();
    if (rowOff===0xff || rowOff<8) return; // first row unaffected per Pan Docs
    const a = this.getOamWord(rowOff); // curr first word
    const b = this.getOamWord(rowOff-8); // prev first
    const c = this.getOamWord(rowOff-8+4); // prev third word (offset 4)
    const glitched = this.bitwiseGlitch(a,b,c);
    this.setOamWord(rowOff, glitched);
    // copy last three words (bytes 2..7) from preceding row (Pan Docs write corruption)
    for (let i=2;i<8;i++) {
      this.oam[rowOff+i] = this.oam[rowOff-8+i];
    }
  }

  // Read corruption during mode 2 — mirrors SameBoy GB_trigger_oam_bug_read exactly for DMG
  triggerOamBugRead(): void {
    if (this.model === "CGB") return;
    const rowOff = this.getAccessedOamRow();
    if (rowOff===0xff || rowOff<8) return;

    const isSecondary = (rowOff & 0x18) === 0x10;
    const isTertiaryGroup = (rowOff & 0x18) === 0x00;

    if (isSecondary && rowOff < 0x98) {
      // secondary read corruption: corrupts prev row first, copies prev into 2-back
      const a = this.getOamWord(rowOff-0x10); // two rows before first word (base-8)
      const b = this.getOamWord(rowOff-8); // prev first (base-4)
      const c = this.getOamWord(rowOff); // cur first (base 0)
      const d = this.getOamWord(rowOff-8+4); // prev third (base-2)
      const glitched = this.bitwiseGlitchReadSecondary(a,b,c,d);
      this.setOamWord(rowOff-8, glitched);
      for (let i=0;i<8;i++) this.oam[rowOff-0x10+i] = this.oam[rowOff-8+i];
    } else if (isTertiaryGroup && rowOff < 0x98) {
      // tertiary / quaternary — DMG instance specific
      if (rowOff === 0x40) {
        // quaternary DMG (row 0x40 = 8th row)
        const a0 = this.getOamWord(0); // OAM[0] first word
        const b = this.getOamWord(rowOff); // cur first
        const c = this.getOamWord(rowOff-8+4); // prev third
        const d = this.getOamWord(rowOff-8+2); // prev second
        const e = this.getOamWord(rowOff-8); // prev first (to be corrupted)
        const f = this.getOamWord(rowOff-0x10+2); // two-back second
        const g = this.getOamWord(rowOff-0x10); // two-back first
        const h = this.getOamWord(rowOff-0x20); // four-back first (0x20 = 32 bytes = 4 rows)
        const glitched = this.bitwiseGlitchQuaternaryDmg(a0,b,c,d,e,f,g,h);
        this.setOamWord(rowOff-8, glitched);
        for (let i=0;i<8;i++) {
          this.oam[rowOff-0x10+i] = this.oam[rowOff-8+i];
          this.oam[rowOff-0x20+i] = this.oam[rowOff-8+i];
        }
      } else {
        // tertiary 1/2/3
        const a = this.getOamWord(rowOff); // cur first
        const b = this.getOamWord(rowOff-8+4); // prev third
        const c = this.getOamWord(rowOff-8); // prev first
        const d = this.getOamWord(rowOff-0x10); // two-back first
        const e = (rowOff >= 0x20) ? this.getOamWord(rowOff-0x20) : 0; // four-back first, may be OOB for row 0x00 (already excluded) but guard
        let glitched: number;
        if (rowOff === 0x20) glitched = this.bitwiseGlitchTertiary2(a,b,c,d,e);
        else if (rowOff === 0x60) glitched = this.bitwiseGlitchTertiary3(a,b,c,d,e);
        else glitched = this.bitwiseGlitchTertiary1(a,b,c,d,e); // 0x00,0x80 etc
        this.setOamWord(rowOff-8, glitched);
        for (let i=0;i<8;i++) {
          this.oam[rowOff-0x10+i] = this.oam[rowOff-8+i];
          if (rowOff >= 0x20) this.oam[rowOff-0x20+i] = this.oam[rowOff-8+i];
        }
      }
    } else {
      // generic 0x08,0x18 : b | (a & c)
      const a = this.getOamWord(rowOff);
      const b = this.getOamWord(rowOff-8);
      const c = this.getOamWord(rowOff-8+4);
      const glitched = this.bitwiseGlitchRead(a,b,c);
      this.setOamWord(rowOff, glitched);
      this.setOamWord(rowOff-8, glitched);
    }

    // final copy prev -> current (always)
    for (let i=0;i<8;i++) {
      this.oam[rowOff+i] = this.oam[rowOff-8+i];
    }
    if (rowOff===0x80) {
      for (let i=0;i<8;i++) this.oam[i] = this.oam[rowOff+i];
    } else if (this.model==="MGB" && rowOff===0x40) {
      for (let i=0;i<8;i++) this.oam[i] = this.oam[rowOff+i];
    }
  }

  // Secondary path exposed for IDU read+write combined (LD A,(HL+) etc) — just call normal read for now; complex coupling handled via sequential triggers in CPU
  triggerOamBugReadFromInc(regVal: number): void {
    if (regVal < 0xFE00 || regVal >= 0xFF00) return;
    if (this.model === "CGB") return;
    // This is the read part of a combined read-during-inc (e.g., POP, LD A,(HL+)). Trigger read corruption.
    this.triggerOamBugRead();
  }

  // CPU inc/dec of 16-bit register pointing to OAM triggers write corruption via IDU
  triggerOamBugFromReg(regVal: number): void {
    if (regVal >= 0xFE00 && regVal < 0xFF00) {
      this.triggerOamBugWrite();
    }
  }
  writeOam(addr: number, v: number): void {
    if (addr < 0 || addr >= 0xa0) return;
    if (this.dmaActive) return;
    // Scan-type OAM write blocking per neser — write gate has 4T delayed lock/unlock
    if (this.isLcdOn() && this.ly < 144) {
      let blocked = false;
      let isOamScanWrite = false;
      if (this.firstLineAfterEnable) {
        // Scan0: no OAM scan, blocked only during PixelTransfer
        blocked = this.mode === 3;
      } else if (this.secondLineAfterEnable) {
        // Scan1 write blocked [4,80) ∪ [84,257+extra) — HBlank [0,4) not blocked for writes
        if (this.cyclesInLine >= 4 && this.cyclesInLine < 80) {
          blocked = true;
          isOamScanWrite = true;
        } else if (this.cyclesInLine >= 84 && this.cyclesInLine < 85 + this.mode3Len) {
          blocked = true;
        }
      } else {
        // Regular: write blocked [4,80) ∪ [84,257+extra)
        if (this.cyclesInLine >= 4 && this.cyclesInLine < 80) {
          blocked = true;
          isOamScanWrite = true;
        } else if (this.cyclesInLine >= 84 && this.cyclesInLine < 85 + this.mode3Len) {
          blocked = true;
        }
      }
      if (blocked) {
        if (isOamScanWrite && this.model !== "CGB") {
          this.triggerOamBugWrite();
        }
        return;
      }
    }
    if (this.dmaActive) return;
    this.oam[addr] = v & 0xff;
  }

  // ----------------- register interface FF40-FF4B + CGB extensions -----------------
  readReg(addr: number): number {
    switch (addr) {
      case 0xff40: return this.lcdc;
      case 0xff41: {
        // STAT RO bits: LYC flag and mode with DMG quirks — neser-style
        let lycFlag = 0;
        if (!this.isLcdOn()) {
          lycFlag = this.lycEqLyFrozen ? STAT_LYC_FLAG : 0;
        } else if (this.secondLineAfterEnable) {
          // Scan1: LYC coincidence delayed until dot>=4 (DMG)
          if (this.cyclesInLine >= 4) {
            lycFlag = this.lycEqLy ? STAT_LYC_FLAG : 0;
          } else {
            lycFlag = 0;
          }
        } else if (this.ly === 153 && this.cyclesInLine >= (this.model === "CGB" ? 16 : 12)) {
          lycFlag = this.lyc === 0 ? STAT_LYC_FLAG : 0;
        } else {
          if (this.oamPulseDelay > 0) {
            lycFlag = this.lycEqLyFrozen ? STAT_LYC_FLAG : 0;
          } else {
            lycFlag = this.lycEqLy ? STAT_LYC_FLAG : 0;
          }
        }
        // Mode bits: mode_for_stat per neser with 4T lag via dot-4 physical
        let modeBits: number;
        if (!this.isLcdOn()) {
          modeBits = 0;
        } else if (this.ly >= 144) {
          modeBits = this.ly === 144 && this.cyclesInLine < 5 ? 0 : 1;
        } else {
          const physAt = (dot: number): number => {
            // Physical windows are in the same shifted coordinate
            // for every line (mode 3 at dots 80..80+mode3Len, STAT
            // bits lagged 5 below). The first line after LCD enable
            // has no OAM search: mode 0 where mode 2 would be. The
            // second line is a normal visible line. Evidence:
            // mooneye lcdon_timing reads STAT at dot 85 of the
            // first line (SameBoy mode 3, Pocketwright mode 0 with
            // the old dot-84 start) and dot 257 of the second line
            // (SameBoy mode 0, Pocketwright mode 3 with the old
            // +4 mode-3 end).
            if (this.firstLineAfterEnable) {
              const mode3End = 80 + this.mode3Len;
              if (dot < 80) return 0;
              if (dot < mode3End) return 3;
              return 0;
            } else {
              if (dot < 80) return 2;
              const mode3End = 80 + this.mode3Len;
              if (dot < mode3End) return 3;
              return 0;
            }
          };
          // STAT mode bits lag the internal mode by 5 dots in
          // Pocketwright coordinates on DMG and CGB alike
          // (SameBoy display.c line loop is model-independent
          // here: mode bits change to 2 at cycles_for_line 4, to
          // 3 at 84, to 0 after the last pixel, while
          // mode_for_interrupt edges earlier; Pocketwright dots
          // run 1 later). Evidence: mooneye intr_2_mode3_timing
          // handler STAT read at the mode2->3 boundary returns
          // mode 2 in SameBoy where unlagged bits returned mode
          // 3; daid speed_switch_timing_stat (CGB double speed)
          // samples STAT every 10 dots and counts mode2/3/0 =
          // 8/17/21 on hardware and SameBoy, but 8/17/20 with
          // unlagged CGB bits at the corrected sample phase.
          if (this.cyclesInLine < 5) modeBits = 0;
          else modeBits = physAt(this.cyclesInLine - 5);
        }
        const high = this.stat & 0x78;
        return 0x80 | high | lycFlag | modeBits;
      }
      case 0xff42: return this.scy;
      case 0xff43: return this.scx;
      case 0xff44: {
        // LY register lags the internal line counter at line start
        // (SameBoy display.c: visible lines set LY at dot 3, vblank
        // lines at dot 2, line 153 reads 153 from dot 2 and 0 from
        // dot 6; Pocketwright dots run 1 later). The internal ly
        // also increments early at dot 452 of lines 2-142, so reads
        // in dots 452-455 still return the line being drawn.
        // Evidence: mooneye hblank_ly_scx_timing handler reads LY
        // at dot 0 of the new line and SameBoy returns the
        // previous line where Pocketwright returned the new one;
        // mooneye lcdon_timing samples LY at dot 1 of line 1 after
        // LCD enable and SameBoy already returns the new line, so
        // the visible-line lag window is dot 0 only in
        // Pocketwright coordinates. The dot-452 window keys off
        // earlyLyDone, not ly: internal ly=143 at dot 453 is both
        // the tail of line 142 (early-incremented, LY reads 142)
        // and the tail of line 143 itself (LY reads 143; mooneye
        // intr_2_mode0_timing_sprites polls LY=144 there and read
        // 142, exiting the poll one iteration late).
        if (!this.isLcdOn()) return 0;
        const cil = this.cyclesInLine;
        if (this.ly === 153) return cil >= 6 ? 0 : 153;
        if (this.ly >= 144) return cil < 3 ? this.ly - 1 : this.ly;
        if (this.earlyLyDone && cil >= 452) return this.ly - 1;
        if (this.ly >= 1 && cil === 0) return this.ly - 1;
        return this.ly;
      }
      case 0xff45: return this.lyc;
      case 0xff46: return this.dma;
      case 0xff47: return this.bgp;
      case 0xff48: return this.obp0;
      case 0xff49: return this.obp1;
      case 0xff4a: return this.wy;
      case 0xff4b: return this.wx;
      case 0xff4f: {
        if (this.model !== "CGB") return 0xff;
        return 0xfe | (this.vbk & 0x01); // VBK
      }
      case 0xff68: {
        if (this.model !== "CGB") return 0xff;
        return (this.bcps & 0xbf) | 0x40; // bit6 always 1 on read
      }
      case 0xff69: {
        if (this.model !== "CGB") return 0xff;
        const idx = this.bcps & 0x3f;
        const val = this.bgPalette[idx] ?? 0xff;
        if (this.bcps & 0x80) {
          // auto-inc after read per hardware
          this.bcps = (this.bcps & 0x80) | ((idx + 1) & 0x3f);
        }
        return val & 0xff;
      }
      case 0xff6a: {
        if (this.model !== "CGB") return 0xff;
        return (this.ocps & 0xbf) | 0x40;
      }
      case 0xff6b: {
        if (this.model !== "CGB") return 0xff;
        const idx = this.ocps & 0x3f;
        const val = this.objPalette[idx] ?? 0xff;
        if (this.ocps & 0x80) {
          this.ocps = (this.ocps & 0x80) | ((idx + 1) & 0x3f);
        }
        return val & 0xff;
      }
      default:
        return this.regs[addr - 0xff40] ?? 0xff;
    }
  }

  writeReg(addr: number, v: number): void {
    v &= 0xff;
    switch (addr) {
      case 0xff40: {
        const wasOn = this.isLcdOn();
        const willOn = (v & LCDC_ENABLE) !== 0;
        // Capture mid-scanline LCDC writes for Mealybug m3_lcdc_* tests
        if (this.isLcdOn() && this.ly < 144) {
          this.lcdcWrites.push({ dot: this.cyclesInLine, ly: this.ly, val: v });
          if (this.lcdcWrites.length > 32) this.lcdcWrites.shift();
          const wasWinEn = (this.lcdc & LCDC_WIN_ENABLE) !== 0;
          const willWinEn = (v & LCDC_WIN_ENABLE) !== 0;
          if (wasWinEn !== willWinEn) {
                        // Window internal line counter: real HW does NOT reset on LCDC.5 toggle — it only increments when window actually rendered.
            // Previous requirement to reset to 0 broke m2_win_en_toggle (window line should advance across toggled-off lines).
            // Keep wyTriggered latched.
            // SameBoy: LCDC WIN_EN write schedules WY check — if WY==LY and WIN_EN becomes true, WY triggers for this line
            // This fixes m2_win_en_toggle where WIN_EN is toggled in Mode 2 to control window per-line.
            // Without this, WY=0 + WIN_EN disabled at dot2 would keep wyTriggered false for whole frame (all white).
            if (willWinEn && !this.wyTriggered) {
              if (this.ly === this.wy || this.ly === this.wy2 || this.weMasterPending) {
                this.wyTriggered = true;
                this.weMasterPending = false;
              } else if (this.ly === 0 && (this.wy === 0 || this.wy2 === 0)) {
                // LY=0 special: WY=0 should trigger even if dot2 already passed and WIN_EN was off then
                this.wyTriggered = true;
              }
            }
          }
        }
        this.lcdc = v;
        this.regs[0] = v;
        if (wasOn && !willOn) {
          // LCD off — preserve LYC flag frozen for Mooneye stat_lyc_onoff
          // Real HW freezes comparison when PPU stops. Keep prevStatLine to
          // correctly handle edge on LCD on (true->true no IRQ, false->true IRQ).
          const frozen = this.ly === this.lyc;
          this.lycEqLyFrozen = frozen || this.lycEqLy;
          // Preserve statLine/prevStatLine across off for edge detection on on.
          const keepStatLine = this.statLine;
          const keepPrev = this.prevStatLine;
          // LY=0, mode=0, reset timing per Pan Docs quirk
          this.ly = 0;
          this.cyclesInLine = 0;
          this.mode = 0;
          this.lycEqLy = false;
          // keep frozen for STAT read while off
          this.lyEarly = 0;
          this.oamPulseDelay = 0;
          this.earlyLyDone = false;


          this.wyTriggered = false;
          this.wy2 = 0;
          this.wy2_delay = 0;
          this.weMasterPending = false;
          this.window_y = -1;
          this.window_tile_x = 0;
          this.wx_triggered = false;
          this.firstLineAfterEnable = false;
          this.secondLineAfterEnable = false;
          this.thirdLineAfterEnable = false;
          this.clearMidScanlineHistory();
          this.pendingRenderLy = -1;
          this.pendingRenderDot = -1;
          this.fb.fill(0);
          this.vblankIrqPending = false;
          this.statIrqPending = false;
          // Keep line state for edge on next on, but clear pending IRQs
          this.statLine = keepStatLine;
          this.prevStatLine = keepPrev;
        } else if (!wasOn && willOn) {
          // LCD on: DMG starts at dot 4 (not 0), 452-dot first scanline.
          // Scan 0: HBlank [4,84), PixelTransfer [84,256+extra), HBlank [256,456)
          // STAT mode bits: physical (no lag), mode_for_irq = -1 (suppress all)
          // Mirrors SameBoy / neser timing.rs Timing::new()
          this.ly = 0;
          this.cyclesInLine = 4; // dot 4 start per DMG hardware
          this.mode = 0 as PpuMode; // HBlank
          this.lycEqLy = this.ly === this.lyc;
          this.lycEqLyFrozen = this.lycEqLy;
          this.lyEarly = 0;
          this.oamPulseDelay = 0;
          this.earlyLyDone = false;


          this.firstLineAfterEnable = true;
          this.secondLineAfterEnable = false;
          this.thirdLineAfterEnable = false;
          this.wyTriggered = false;
          this.wy2 = this.wy;
          this.wy2_delay = 0;
          this.weMasterPending = false;
          this.window_y = -1;
          this.window_tile_x = 0;
          this.wx_triggered = false;
          this.weMasterPending = false;
          this.clearMidScanlineHistory();
          this.latchLineStart();
          this.updateMode3Len();
          this.evaluateStatIrq();
        }
        break;
      }
      case 0xff41: {
        // writable bits 6-3 only
        this.stat = (this.stat & 0x07) | (v & 0x78);
        // writing stat may trigger irq per note; re-evaluate edge only
        this.evaluateStatIrq();
        break;
      }
      case 0xff42: {
        this.scy = v; this.regs[2] = v;
        if (this.isLcdOn() && this.ly < 144) {
          this.scyWrites.push({ dot: this.cyclesInLine, ly: this.ly, val: v });
          if (this.scyWrites.length > 32) this.scyWrites.shift();
        }
        break;
      }
      case 0xff43: {
        this.scx = v; this.regs[3] = v;
        if (this.isLcdOn() && this.ly < 144) {
          this.scxWrites.push({ dot: this.cyclesInLine, ly: this.ly, val: v });
          if (this.scxWrites.length > 160) this.scxWrites.shift();
        }
        break;
      }
      case 0xff44: {
        // LY is RO — writing does nothing on DMG, CGB? ignore
        break;
      }
      case 0xff45: {
        this.lyc = v;
        this.regs[5] = v;
        // LYC write: update coincidence — on scan1 dot0-3, firing delayed until dot4, clearing immediate
        if (this.isLcdOn()) {
          const newEq = this.ly === this.lyc;
          this.lycEqLy = newEq;
          if (this.secondLineAfterEnable && this.oamPulseDelay > 0) {
            // Scan1 delay active: only delay firing, clearing immediate
            if (!newEq) {
              this.lycEqLyFrozen = false;
            }
            // If firing (newEq true), keep frozen false until oamPulseDelay expires
          } else if (this.oamPulseDelay === 0 && !this.firstLineAfterEnable) {
            // Normal: immediate
            this.lycEqLyFrozen = newEq;
          } else if (this.oamPulseDelay === 0) {
            this.lycEqLyFrozen = newEq;
          }
        }
        // LYC write can trigger coincidence irq — per-dot evaluation needed, edge only
        this.evaluateStatIrq();
        break;
      }
      case 0xff46: {
        // OAM DMA
        this.dma = v;
        this.regs[6] = v;
        // actual DMA started via bus hook startDma
        break;
      }
      case 0xff47: {
        this.bgp = v; this.regs[7] = v;
        if (this.dmgCompat) {
          const prevBg = new Uint8Array(64); prevBg.set(this.bgPalette);
          const prevObj = new Uint8Array(64); prevObj.set(this.objPalette);
          this.syncCompatPalettes();
          this.recordCompatPaletteWrites(prevBg, prevObj);
        }
        if (this.isLcdOn() && this.ly < 144) {
          this.bgpWrites.push({ dot: this.cyclesInLine, ly: this.ly, val: v });
          if (this.bgpWrites.length > 32) this.bgpWrites.shift();
        }
        break;
      }
      case 0xff48: {
        this.obp0 = v; this.regs[8] = v;
        if (this.dmgCompat) {
          const prevBg = new Uint8Array(64); prevBg.set(this.bgPalette);
          const prevObj = new Uint8Array(64); prevObj.set(this.objPalette);
          this.syncCompatPalettes();
          this.recordCompatPaletteWrites(prevBg, prevObj);
        }
        if (this.isLcdOn() && this.ly < 144) {
          this.obp0Writes.push({ dot: this.cyclesInLine, ly: this.ly, val: v });
          if (this.obp0Writes.length > 32) this.obp0Writes.shift();
        }
        break;
      }
      case 0xff49: {
        this.obp1 = v; this.regs[9] = v;
        if (this.dmgCompat) {
          const prevBg = new Uint8Array(64); prevBg.set(this.bgPalette);
          const prevObj = new Uint8Array(64); prevObj.set(this.objPalette);
          this.syncCompatPalettes();
          this.recordCompatPaletteWrites(prevBg, prevObj);
        }
        if (this.isLcdOn() && this.ly < 144) {
          this.obp1Writes.push({ dot: this.cyclesInLine, ly: this.ly, val: v });
          if (this.obp1Writes.length > 32) this.obp1Writes.shift();
        }
        break;
      }
      case 0xff4a: {
        this.wy = v; this.regs[10] = v;
        // WY delayed copy wy2: DMG 2 dots, CGB 6, DS 5
        if (this.isLcdOn()) {
          const isCgb = this.model === "CGB";
          this.wy2_delay = isCgb ? 6 : 2;

        } else {
          this.wy2 = v;
          this.wy2_delay = 0;
        }
        break;
      }
      case 0xff4b: {
        this.wx = v; this.regs[11] = v;
        if (this.isLcdOn() && this.ly < 144) {
          this.wxWrites.push({ dot: this.cyclesInLine, ly: this.ly, val: v });
          if (this.wxWrites.length > 32) this.wxWrites.shift();
        }
        break;
      }
      case 0xff4f: {
        if (this.model === "CGB") this.vbk = v & 0x01;
        break;
      }
      case 0xff68: {
        if (this.model !== "CGB") break;
        this.bcps = v & 0xbf; // bit7 auto-inc, bits5-0 index, bit6 masked
        break;
      }
      case 0xff69: {
        if (this.model !== "CGB") break;
        const idx = this.bcps & 0x3f;
        const prevVal = this.bgPalette[idx] ?? 0xff;
        if (this.isLcdOn() && this.ly < 144) {
          if (!this.initialBgPalettePerLine.has(this.ly)) {
            const init = new Uint8Array(64);
            init.set(this.bgPalette);
            this.initialBgPalettePerLine.set(this.ly, init);
          }
        }
        this.bgPalette[idx] = v & 0xff;
        if (this.isLcdOn() && this.ly < 144) {
          const snap = new Uint8Array(64);
          snap.set(this.bgPalette);
          this.bgPaletteWrites.push({ dot: this.cyclesInLine, ly: this.ly, idx, val: v & 0xff, snap, prevVal });
          if (this.bgPaletteWrites.length > 32) this.bgPaletteWrites.shift();
        }
        if (this.bcps & 0x80) {
          this.bcps = (this.bcps & 0x80) | ((idx + 1) & 0x3f);
        }
        break;
      }
      case 0xff6a: {
        if (this.model !== "CGB") break;
        this.ocps = v & 0xbf;
        break;
      }
      case 0xff6b: {
        if (this.model !== "CGB") break;
        const idx = this.ocps & 0x3f;
        const prevVal = this.objPalette[idx] ?? 0xff;
        if (this.isLcdOn() && this.ly < 144) {
          if (!this.initialObjPalettePerLine.has(this.ly)) {
            const init = new Uint8Array(64);
            init.set(this.objPalette);
            this.initialObjPalettePerLine.set(this.ly, init);
          }
        }
        this.objPalette[idx] = v & 0xff;
        if (this.isLcdOn() && this.ly < 144) {
          const snap = new Uint8Array(64);
          snap.set(this.objPalette);
          this.objPaletteWrites.push({ dot: this.cyclesInLine, ly: this.ly, idx, val: v & 0xff, snap, prevVal });
          if (this.objPaletteWrites.length > 32) this.objPaletteWrites.shift();
        }
        if (this.ocps & 0x80) {
          this.ocps = (this.ocps & 0x80) | ((idx + 1) & 0x3f);
        }
        break;
      }
      default:
        this.regs[addr - 0xff40] = v;
        break;
    }
  }

  // Called by Bus when DMA triggered (write to FF46).
  // Hardware timing (SameBoy GB_dma_run / mooneye oam_dma_*): 1 M-cycle
  // warmup with no bus conflict, then one byte per M-cycle for 160
  // M-cycles, then 1 M-cycle tail before the bus is free (162 M total).
  // Restarting mid-transfer: the old transfer keeps running for
  // 2 M-cycles, which double as the new transfer's warmup — the new
  // transfer still completes 162 M-cycles after the restart write
  // (SameBoy dest=0xFF on write; mooneye oam_dma/reg_read RET pops
  // its return address conflict-free 163 M-cycles after restart).
  startDma(src: number, bus?: { read8(a: number): number }): void {
    if (bus) this.dmaReader = (a: number) => bus.read8(a);
    // Record for the renderer's object-fetch OAM conflict read
    // (SameBoy oam_read: tile/flags come from OAM at the DMA dest
    // index while a transfer is in flight). A restart's effective
    // elapsed time also runs from the restart write (the 2 M-cycles
    // of old transfer count as warmup), so one formula covers both.
    this.dmaLog.push({ startAbs: this.absDots });
    if (this.dmaLog.length > 4) this.dmaLog.shift();
    const base = (src & 0xff) << 8;
    if (this.dmaActive && this.dmaOffset < 160) {
      this.dmaPendingSrc = base;
      this.dmaPendingDelay = 8; // old transfer continues 2 M-cycles
      return;
    }
    this.dmaSrc = base;
    this.dmaActive = true;
    this.dmaOffset = 0;
    this.dmaCycles = 0;
    this.dmaPendingSrc = -1;
    this.dmaPendingDelay = 0;
  }

  // SameBoy oam_read DMA conflict: while a transfer is in flight
  // (dest 1..0x9F), PPU OAM reads return the byte at the DMA dest
  // index (even/odd by address LSB), not the addressed byte.
  private oamReadInternal(addr: number, dmaCyclesNow: number): number {
    if (this.dmaActive) {
      const dest = Math.floor(dmaCyclesNow / 4) - 1;
      if (dest > 0 && dest < 0xa0) return this.oam[(dest & ~1) | (addr & 1)] & 0xff;
    }
    return this.oam[addr] & 0xff;
  }

  // SameBoy add_object_from_index, one index per 2 dots of mode 2
  // (DMG after the 2-dot sleep, CGB before it).
  private scanObjectIndex(index: number, dmaCyclesNow: number): void {
    if (!this.scanSprites) return;
    const haltedOrStopped = this.cpuHalted || this.stopMode;
    if (!this.dmaActive || haltedOrStopped) {
      this.mode2YBus = this.oamReadInternal(index * 4, dmaCyclesNow);
      this.mode2XBus = this.oamReadInternal(index * 4 + 1, dmaCyclesNow);
    }
    if (this.scanSprites.length >= 10) return;
    // Halted/stopped DMA blocks mode 2 on pre-CGB-E models
    // (Pocketwright's CGB is CGB-D class for palette timing).
    if (this.dmaActive && haltedOrStopped) return;
    const tall = (this.lcdc & LCDC_OBJ_SIZE) !== 0;
    const y = this.mode2YBus - 16;
    if (y <= this.ly && y + (tall ? 16 : 8) > this.ly) {
      this.scanSprites.push({ idx: index, x: this.mode2XBus, y: this.mode2YBus, tall });
    }
  }

  private advanceDma(cycles: number): void {
    let remaining = cycles;
    while (remaining > 0 && this.dmaActive) {
      const step = Math.min(remaining, 4 - (this.dmaCycles % 4));
      remaining -= step;
      this.dmaCycles += step;
      if (this.dmaPendingSrc >= 0) {
        this.dmaPendingDelay -= step;
        if (this.dmaPendingDelay <= 0) {
          this.dmaSrc = this.dmaPendingSrc;
          this.dmaPendingSrc = -1;
          this.dmaOffset = 0;
          this.dmaCycles = 8; // 2 M-cycles of old transfer = warmup
          continue;
        }
      }
      // Byte k (0-based) lands at the end of M-cycle k+2 (after warmup).
      const landed = Math.min(160, Math.max(0, Math.floor(this.dmaCycles / 4) - 1));
      while (this.dmaOffset < landed) {
        const addr = (this.dmaSrc + this.dmaOffset) & 0xffff;
        let byte = 0xff;
        if (this.dmaReader) {
          // Source >= E000: DMG DMA masks address bit 13, reading the
          // WRAM mirror (FE00 -> DE00, FF00 -> DF00); CGB reads FF.
          // (SameBoy GB_dma_run; mooneye oam_dma/sources-GS.)
          byte = this.model === "CGB" && addr >= 0xe000
            ? 0xff
            : this.dmaReader(addr >= 0xe000 ? addr & ~0x2000 : addr) & 0xff;
        }
        this.oam[this.dmaOffset] = byte;
        this.dmaOffset++;
      }
      if (this.dmaCycles >= 162 * 4) {
        this.dmaActive = false;
        this.dmaOffset = 0;
        this.dmaCycles = 0;
      }
    }
  }

  // ----------------- core tick -----------------
  tick(cycles: number): void {
    if (this.stopMode) {
      this.absDots += cycles;
      this.advanceDma(cycles);
      return;
    }
    if (!this.isLcdOn()) {
      this.absDots += cycles;
      this.advanceDma(cycles);
      // LCD off — freeze LY for Mooneye stat_lyc_onoff and stat_irq_blocking
      return;
    }

    let remaining = cycles;
    while (remaining > 0) {
      if (this.isQuietDot(this.cyclesInLine + 1)) {
        this.cyclesInLine++;
        this.absDots++;
        remaining--;
        continue;
      }

      this.cyclesInLine++;
      this.absDots++;

      // Mode-2 OAM scan snapshot (see scanObjectIndex). Dot 1 of a
      // visible line opens a fresh snapshot; the first line after
      // LCD enable has no OAM search, so it keeps the renderer's
      // fallback selection. At dot 80 the scan is complete and
      // mode3Len is recomputed from the snapshot (the line-start
      // estimate used OAM as of the wrap, before any DMA writes
      // during mode 2 could stale the scan bus).
      if (this.ly < 144 && this.cyclesInLine <= 80) {
        if (this.cyclesInLine === 1) {
          this.lineSerial++;
          this.lineStartAbs = this.absDots - 1;
          this.scanLy = this.ly;
          this.scanSerial = this.lineSerial;
          this.scanSprites = this.firstLineAfterEnable ? null : [];
        }
        if (this.scanSprites && this.scanLy === this.ly) {
          const isCgbScan = this.model === "CGB";
          const scanDot = this.cyclesInLine - (isCgbScan ? 1 : 2);
          if (scanDot >= 0 && scanDot % 2 === 0 && scanDot / 2 < 40) {
            const dmaCyclesNow = this.dmaCycles + (cycles - remaining + 1);
            this.scanObjectIndex(scanDot / 2, dmaCyclesNow);
          }
          if (this.cyclesInLine === 80) this.updateMode3Len();
        }
      }

      // CGB LYC coincidence lands at dot 8 (see early-increment note;
      // SameBoy handler writes land at dot 108 in cgb-acid-hell only
      // with the edge here, 12 dots after the dot-452 increment).
      if (this.model === "CGB" && this.ly < 144 && this.cyclesInLine === 8 && !this.firstLineAfterEnable) {
        this.lycEqLy = this.ly === this.lyc;
        this.lycEqLyFrozen = this.lycEqLy;
      }

      // WY delayed copy: decrement delay, commit when 0
      if (this.wy2_delay > 0) {
        this.wy2_delay--;
        if (this.wy2_delay === 0) {
          this.wy2 = this.wy;
        }
      }

      // WY discrete weMaster sampling at dots 450/454 (+1 DMG) and line-0 dot 2
      if (this.ly < 144) {
        const isCgb = this.model === "CGB";
        const late = isCgb ? 0 : 1;
        const dot = this.cyclesInLine;
        if (this.ly === 0 && dot === 2) {
          // Assignment, not OR: wyTriggered = win_en && wy==0
          const winEn = (this.lcdc & LCDC_WIN_ENABLE) !== 0;
          if (this.wy === 0 || this.wy2 === 0) {
            this.wyTriggered = winEn;
          } else {
            if (this.wy !== 0 && this.wy2 !== 0) {
              this.wyTriggered = false;
            }
          }
        }
        if (dot === 450 + late || dot === 454 + late) {
          // Sample WY for next line: if WY == LY+1, wyTriggered will be true next line.
          // The second sample dot falls after the dot-452 early LY
          // increment, so this.ly already names the next line there;
          // sample against the line actually being drawn or WY
          // matching LY+2 arms the window a line early.
          const nextLy = (this.earlyLyDone ? this.ly - 1 : this.ly) + 1;
          if (nextLy < 144 && (this.wy2 === nextLy || this.wy === nextLy)) {
            // set weMaster for next line — we set a pending that will be applied at line increment
            this.weMasterPending = true;
          }
        }
      }

      if (this.oamPulseDelay > 0) {
        this.oamPulseDelay--;
        if (this.oamPulseDelay === 0) {
          this.lycEqLyFrozen = this.lycEqLy;
        }
      }

      // Early LY increment at dot 452 for regular scans (scan 2+), matching DMG hardware
      if (this.cyclesInLine === 452 && this.ly >= 2 && this.ly < 143 && !this.firstLineAfterEnable && !this.secondLineAfterEnable) {
        this.lyEarly = this.ly + 1;
        // CGB: ly_for_comparison is -1 through the line-start sleeps
        // and only becomes the new line after the line-start sleeps
        // (SameBoy display.c
        // line loop), so LYC coincidence (and its STAT edge) must not
        // rise at the dot-452 early increment. DMG keeps the early
        // coincidence its blob calibration was built on.
        this.lycEqLy = this.model === "CGB" ? false : this.lyEarly === this.lyc;
        if (!this.earlyLyDone) {
          this.ly = this.lyEarly;
          this.earlyLyDone = true;
          this.lycEqLyFrozen = this.lycEqLy;
          this.latchLineStart();
        }
      }

      if (this.ly < 144) {
        let mode3Start: number, mode3End: number;
        if (this.firstLineAfterEnable) {
          mode3Start = 84;
          mode3End = 84 + this.mode3Len;
          if (this.cyclesInLine === mode3Start) {
            if (this.mode !== 3) {
              this.mode = 3 as PpuMode;
            }
          } else if (this.cyclesInLine === mode3End) {
            if (this.mode !== 0) {
              this.mode = 0 as PpuMode;
              this.pendingRenderLy = this.ly;
              this.pendingRenderDot = mode3End + 5;
            }
          }
        } else if (this.secondLineAfterEnable) {
          const oamStart = 4;
          mode3Start = 80;
          mode3End = 80 + this.mode3Len + 4;
          if (this.cyclesInLine === oamStart) {
            if (this.mode !== 2) {
              this.mode = 2 as PpuMode;
            }
          } else if (this.cyclesInLine === mode3Start) {
            if (this.mode !== 3) {
              this.mode = 3 as PpuMode;
            }
          } else if (this.cyclesInLine === mode3End) {
            if (this.mode !== 0) {
              this.mode = 0 as PpuMode;
              this.pendingRenderLy = this.ly;
              this.pendingRenderDot = mode3End + 5;
            }
          }
        } else {
          if (this.cyclesInLine === 80) {
            if (this.mode !== 3) {
              this.mode = 3 as PpuMode;
            }
          } else if (this.cyclesInLine === 80 + this.mode3Len) {
            if (this.mode !== 0) {
              this.mode = 0 as PpuMode;
              this.pendingRenderLy = this.ly;
              this.pendingRenderDot = 80 + this.mode3Len + 5;
            }
          }
        }
      }

      if (this.pendingRenderLy >= 0 && this.ly === this.pendingRenderLy && this.cyclesInLine >= this.pendingRenderDot) {
        const renderLy = this.pendingRenderLy;
        this.pendingRenderLy = -1;
        this.pendingRenderDot = -1;
        this.renderScanline(renderLy);
      }

      if (this.vblankIrqArmed && this.ly === 144 && this.cyclesInLine >= 5) {
        this.fireVBlankIrq();
      }
      this.evaluateStatIrq();

      if (this.cyclesInLine >= 456) {
        this.cyclesInLine -= 456;
        const oldLy = this.ly;
        if (this.earlyLyDone) {
          this.earlyLyDone = false;
          this.lyEarly = 0;
          // oldLy already incremented at dot 452, so prevLy is the line that just finished
          const prevLy = (oldLy - 1 + 154) % 154;
          if (prevLy === 0 && this.firstLineAfterEnable) {
            this.firstLineAfterEnable = false;
            this.secondLineAfterEnable = true;
            this.thirdLineAfterEnable = false;
          } else if (prevLy === 1 && this.secondLineAfterEnable) {
            this.secondLineAfterEnable = false;
            this.thirdLineAfterEnable = true;
          } else if (prevLy === 2 && this.thirdLineAfterEnable) {
            this.thirdLineAfterEnable = false;
          }
          // Also clear for prevLy>=2 and oldLy>=3 (regular lines)
          if (prevLy >= 2 && oldLy >= 3) {
            if (this.firstLineAfterEnable && prevLy >= 1) this.firstLineAfterEnable = false;
            if (this.secondLineAfterEnable && prevLy !== 1) this.secondLineAfterEnable = false;
            if (this.thirdLineAfterEnable && prevLy !== 2) this.thirdLineAfterEnable = false;
          }
          if (this.ly < 144) {
            if (oldLy !== 153) {
              if (this.ly === this.wy) {
                this.wyTriggered = true;
              }
            }
          }
          if (oldLy === 143 && this.ly === 144) {
            this.enterVBlank();
          } else if (this.ly === 0 && oldLy === 153) {
            // Window renderer state resets at LY143 in renderScanline;
            // with skipRender (turbo stepping) that frame may never
            // render, leaving window_y stale so the next rendered
            // frame draws the dialogue window offset/clipped. Reset
            // at the frame boundary in tick, render or not.
            this.window_y = 0xFF;
            this.wx_triggered = false;
            this.window_tile_x = 0;
            this.wyTriggered = false;
            this.firstLineAfterEnable = false;
            this.secondLineAfterEnable = false;
            this.thirdLineAfterEnable = false;
            this.clearMidScanlineHistory();
            this.mode = 2 as PpuMode;
            this.updateMode3Len();
            this.evaluateStatIrq();
            if (this.ly === this.wy) {
              this.wyTriggered = true;
            }
          } else if (this.ly < 144) {
            // Scan-type aware initial mode (neser timing.rs):
            if (this.secondLineAfterEnable) {
              this.mode = 0 as PpuMode;
            } else if (this.thirdLineAfterEnable) {
              this.mode = 2 as PpuMode;
            } else {
              this.mode = 2 as PpuMode;
            }
            this.dropWritesFromOtherLines();
            this.updateMode3Len();
            this.evaluateStatIrq();
          } else {
            this.mode = 1 as PpuMode;
            this.evaluateStatIrq();
          }
          this.evaluateStatIrq();
          remaining--;
          continue;
        }
        this.ly = (this.ly + 1) % 154;
        this.latchLineStart();

        if (oldLy === 0 && this.firstLineAfterEnable) {
          // Scan1 LYC=LY: firing delayed until dot4, clearing immediate
          this.lycEqLy = this.ly === this.lyc;
          if (!this.lycEqLy) {
            // Clearing is immediate at dot0
            this.lycEqLyFrozen = false;
            this.oamPulseDelay = 0;
          } else {
            // Firing delayed until dot4
            this.oamPulseDelay = 4;
          }
        } else {
          this.oamPulseDelay = 1;
          this.lycEqLy = this.ly === this.lyc;
        }

        if (oldLy === 0 && this.firstLineAfterEnable) {
          this.firstLineAfterEnable = false;
          this.secondLineAfterEnable = true;
          this.thirdLineAfterEnable = false;
        } else if (oldLy === 1 && this.secondLineAfterEnable) {
          this.secondLineAfterEnable = false;
          this.thirdLineAfterEnable = true;
        } else if (oldLy === 2 && this.thirdLineAfterEnable) {
          this.thirdLineAfterEnable = false;
        }

        if (this.ly < 144) {
          // WY trigger is latched when LY becomes equal to WY at line start
          // This is evaluated after frame reset to allow WY=0 to trigger on first line
          if (oldLy !== 153) { // not frame start, which is handled below
            if (this.ly === this.wy2 || this.ly === this.wy || this.weMasterPending) {
              this.wyTriggered = true;
              this.weMasterPending = false;
            }
          }
        }

        if (oldLy === 143 && this.ly === 144) {
          this.enterVBlank();
        } else if (this.ly === 0 && oldLy === 153) {
          this.wyTriggered = false;
          this.wy2 = this.wy;
          this.wy2_delay = 0;
          this.weMasterPending = false;
          this.window_y = -1;
          this.window_tile_x = 0;
          this.wx_triggered = false;
          this.firstLineAfterEnable = false;
          this.secondLineAfterEnable = false;
          this.thirdLineAfterEnable = false;
          this.clearMidScanlineHistory();
          this.mode = 2 as PpuMode;
          this.updateMode3Len();
          this.evaluateStatIrq();
          // Re-evaluate WY trigger for LY=0 after reset — WY=0 should trigger first line
          if (this.ly === this.wy) {
            this.wyTriggered = true;
          }
        } else if (this.ly < 144) {
          // Scan-type aware initial mode (neser timing.rs)
          if (this.secondLineAfterEnable) {
            this.mode = 0 as PpuMode;
          } else if (this.thirdLineAfterEnable) {
            this.mode = 2 as PpuMode;
          } else {
            this.mode = 2 as PpuMode;
          }
          this.dropWritesFromOtherLines();
            this.updateMode3Len();
          this.evaluateStatIrq();
        } else {
          this.mode = 1 as PpuMode;
          this.evaluateStatIrq();
        }

        this.evaluateStatIrq();
      }

      remaining--;
    }

    if (this.dmaActive) this.advanceDma(cycles);
  }

  /**
   * True when nothing but the dot counters can change on this dot: no mode
   * change, STAT edge, LY/LYC update, WY sample or pending render. The STAT
   * line only moves on those events or on a register write, and register
   * writes evaluate it themselves. Most dots of a frame are quiet, so this is
   * what makes per-dot ticking affordable.
   */
  private isQuietDot(dot: number): boolean {
    if (this.wy2_delay > 0 || this.oamPulseDelay > 0 || this.pendingRenderLy >= 0) return false;
    if (this.ly >= 144) return dot > 16 && dot < 456 && !this.vblankIrqArmed;
    if (dot <= 84 || dot >= 450) return false;
    // Mode 3 ends at 80+len, up to 4 dots later after LCD enable; the mode-0
    // STAT level follows at 86+len.
    return dot < 80 + this.mode3Len || dot > 90 + this.mode3Len;
  }

  private updateMode3Len(): void {
    // SCX penalty raw (scx &7). OBJ penalty is dot-granular:
    // SameBoy's object fetch stalls the fetcher for a fixed 6 dots
    // plus a phase wait of 0-5 dots depending on sprite X, with no
    // M-cycle quantization. Quantizing down to a multiple of 4
    // shortened mode 3 by up to 3 dots: mooneye
    // intr_2_mode0_timing_sprites (one sprite at X=48, penalty 11)
    // read STAT mode 0 at dot 265 where SameBoy reads mode 3.
    // The dot-80 snapshot recompute must not pick up SCX/WX writes
    // made during mode 2; those were not in the line-start estimate
    // the timing gates were calibrated against.
    const fromScan = !!(this.scanSprites && this.scanLy === this.ly && this.scanSerial === this.lineSerial && this.cyclesInLine >= 80);
    const scxPenalty = (fromScan ? this.scxLineStart : this.scx) & 0x07;
    let base = 172 + scxPenalty;
    const tall = (this.lcdc & LCDC_OBJ_SIZE) !== 0 ? 16 : 8;
    const objEnable = (this.lcdc & LCDC_OBJ_ENABLE) !== 0;

    const spritesOnLine: { oamX: number; x: number; idx: number }[] = [];
    if (fromScan) {
      // Scan snapshot is authoritative once mode 2 has run: it
      // already applied the DMA stale-bus/conflict rules.
      for (const s of this.scanSprites ?? []) spritesOnLine.push({ oamX: s.x, x: s.x - 8, idx: s.idx });
    } else {
      let selected = 0;
      for (let i = 0; i < 40; i++) {
        const y = this.oam[i * 4] - 16;
        if (this.ly < y || this.ly >= y + tall) continue;
        // on line
        selected++;
        if (selected > 10) break;
        const oamX = this.oam[i * 4 + 1] & 0xff;
        const x = oamX - 8;
        spritesOnLine.push({ oamX, x, idx: i });
      }
    }
    // Sort by X then idx for penalty fetch order (real HW)
    spritesOnLine.sort((a, b) => (a.x - b.x) || (a.idx - b.idx));

    let penalty = 0;
    if (objEnable && spritesOnLine.length > 0) {
      // One extra dot whenever sprites are on the line, on top of
      // the per-fetch stalls. Mooneye intr_2_mode0_timing_sprites
      // handler bounds (SameBoy trace): ten sprites at X=1/9/167
      // need total penalty 65/65/61 where the fetch stalls alone
      // give 64/64/60, and ten sprites at X=168 (all off-screen
      // right, no fetches) still delay mode 0 by at least 1 dot.
      penalty += 1;
      let lastNonOverlapX = -1000;
      for (let i = 0; i < spritesOnLine.length; i++) {
        const s = spritesOnLine[i];
        const x = s.x;
        const oamX = s.oamX;
        if (oamX >= 168) continue; // off-screen right, no penalty
        if (i === 0 || x >= lastNonOverlapX + 8) {
          // non-overlapping or first
          const xMod = ((x % 8) + 8) % 8;
          const extra = Math.max(0, 5 - xMod);
          penalty += 6 + extra;
          lastNonOverlapX = x;
        } else {
          // overlapping sprite (X < last+8): 6 dots only
          penalty += 6;
        }
      }
    }
    let len = base + penalty;

    // Window delay: 6 dots if window enabled, triggered, and WX visible (7..166)
    if ((this.lcdc & LCDC_WIN_ENABLE) !== 0 && this.wyTriggered) {
      const wx = fromScan ? this.wxLineStart : this.wx;
      if (wx >= 7 && wx < 167) {
        len += 6;
      }
    }

    if (len > 289) len = 289;
    if (len < 172) len = 172;
    this.mode3Len = len;
  }

  private enterVBlank(): void {
    this.mode = 1 as PpuMode;
    // VBlank IF and the STAT mode-1 edge fire at dot 5 of line 144
    // (SameBoy display.c vblank lines: sleep 2, LY=144 and mode-2 IF,
    // sleep 2, LYC comparison update, sleep 1, mode bits=1 and
    // VBlank IF). Armed here, fired from the per-dot tick.
    this.vblankIrqArmed = true;
    this.evaluateStatIrq();
  }

  private fireVBlankIrq(): void {
    this.vblankIrqArmed = false;
    // With a sink, IF is set immediately; also setting the pending
    // flag makes GameBoy.runFrame re-request after the step, which
    // resurrects IF if dispatch already cleared it in that step
    // (mooneye di_timing dispatched VBlank twice in round 1).
    if (this.irqSink) this.irqSink.requestInterrupt(INT_VBLANK);
    else this.vblankIrqPending = true;
    this.evaluateStatIrq();
  }

  private evaluateStatIrq(): void {
    const lycEnable = (this.stat & STAT_LYC_INT) !== 0;
    const mode2Enable = (this.stat & STAT_MODE2_INT) !== 0;
    const mode1Enable = (this.stat & STAT_MODE1_INT) !== 0;
    const mode0Enable = (this.stat & STAT_MODE0_INT) !== 0;

    let lycCoincNow: boolean;
    if (!this.isLcdOn()) {
      // LCD off: use frozen flag for Mooneye stat_lyc_onoff retention
      lycCoincNow = this.lycEqLyFrozen;
    } else if (this.oamPulseDelay > 0) {
      // OAM pulse delay freezes LYC flag (hardware quirk)
      lycCoincNow = this.lycEqLyFrozen;
    } else if (this.ly === 153 && this.cyclesInLine >= (this.model === "CGB" ? 16 : 12)) {
      // Line 153: LYC comparison value becomes 0 at dot 12 on DMG
      // and dot 16 on CGB-D+ (SameBoy display.c line-153 sleeps:
      // DMG 2+4+2+4, CGB-D+ 2+2+4+4+4; ly_for_comparison
      // sequence 153 -> -1 -> 0), so LYC=0
      // coincidence sets before line 0 begins. Record it in the
      // frozen flag too: the first dot of line 0 evaluates through
      // the pulse-delay freeze, and SameBoy's lyc_interrupt_line
      // stays set across the boundary, so the STAT line must not
      // drop and re-edge at line 0 (mooneye stat_irq_blocking
      // dispatched there with LYC=0).
      lycCoincNow = this.lyc === 0;
      this.lycEqLyFrozen = lycCoincNow;
    } else {
      // Normal: LYC flag updates immediately at LY increment or LYC write
      // No freeze for firstLineAfterEnable – LCD on should update immediately per stat_lyc_onoff R1-R4
      lycCoincNow = this.lycEqLy;
    }

    // Mode2 pulse: single-dot at dot 0 of visible lines, not level
    // rubc-ng: stat_mode2_pulse() true if ly<144 && !(first_line && ly==0) && dot==0 plus specials
    let mode2Pulse = false;
    if (mode2Enable) {
      if (this.firstLineAfterEnable && this.ly === 0) {
        // First line after LCD enable has no OAM search — no mode2 pulse
        mode2Pulse = false;
      } else if (this.ly < 144 && this.cyclesInLine === (this.ly === 0 ? 8 : 4)) {
        // DMG mode-2 STAT edge (SameBoy display.c): mode_for_interrupt
        // is set to 2 at the end of the previous line, but the STAT
        // line is only evaluated after the line-start sleeps (2+1 dots,
        // LY register updated), so the CPU-visible rising edge lands
        // at dot 3 of lines 1-143 in SameBoy cycles_for_line, one dot
        // before the STAT mode bits change to 2; Pocketwright's dot
        // coordinate runs 1 later (handler writes land at SameBoy+1),
        // so the edge is dot 4 here and mode bits lag by 5. On line 0 mode_for_interrupt is not preset and
        // dispatch begins 4 dots later than on line 1 (SameBoy trace,
        // m3_scy_change frame 9: LY0->LY1 dispatch ticks differ by
        // 452, LY1->LY2 by 456; mealybug handlers compensate with a
        // 4-dot-shorter LY==0 path and writes land at the same dot).
        // The dot-8 line-0 edge reproduces that dispatch offset in
        // Pocketwright's CPU phase. Trace evidence: SameBoy dispatch
        // begins at dot 4 of line 1 (SCY write at cycles_for_line 91,
        // 87T after dispatch); Pocketwright's former dot-1 pulse with
        // the +4T dispatch leak landed handler writes 3 dots early.
        mode2Pulse = true;
      } else if (this.ly === 144 && this.cyclesInLine === 3) {
        // DMG: mode2 also triggers at VBlank start (SameBoy sets IF
        // directly 2 dots into line 144, dot 3 here) — vblank_stat_intr
        mode2Pulse = true;
      } else if (this.ly === 143 && this.cyclesInLine === 452) {
        // CGB extra: mode2 at dot 452 of last visible line? DMG also? Keep for compat
        // For DMG Mooneye, this helps hblank_ly_scx? The test expects early LY increment at 452.
        // Mode2 pulse at 452 is not standard but rubc mentions CGB.
        // We'll include for both to match hardware where LY increments early at 452.
        // Actually LY increments at 452, so mode2 for next line starts at 452? No.
        // Skip for DMG unless needed.
        mode2Pulse = false;
      }
    }

    // Mode0 STAT level starts 6 dots after internal mode 3 end
    // (80+mode3Len), one dot after the STAT mode bits leave
    // mode 3. SameBoy display.c: at lcd_x=160 it sets
    // mode_for_interrupt=0 and clears the mode bits, sleeps
    // 1 dot, then repeats and only then calls GB_STAT_update,
    // so the CPU-visible mode-0 IRQ edge lands a dot after the
    // mode-bits change (cycles_for_line ~258 for SCX=0).
    // Evidence: mooneye hblank_ly_scx_timing SCX=1 delays
    // mode 3 by 1 dot; with the edge at 85+mode3Len both
    // SCX=0/1 edges fell in the same HALT sample M-cycle and
    // the handler read LY=65 for both, while hardware reads
    // 66 for SCX=1. At 86+mode3Len the SCX=1 edge crosses
    // into the next sample and the handler shifts one
    // M-cycle, as on hardware; intr_2_* timings unchanged.
    // It also persists into dots 0-3 of the next line: SameBoy
    // keeps mode_for_interrupt=0 until the dot-3 line-start
    // evaluation switches it to 2, so with mode-0 and mode-2 (or
    // LYC) sources enabled the STAT line stays high across the
    // boundary and the mode-2 pulse is blocked (mooneye
    // stat_irq_blocking dispatched at line 1 dot 1 through the
    // one-dot gap this closes).
    let mode0Level = false;
    if (mode0Enable && this.ly < 144) {
      const internalStart = 86 + this.mode3Len;
      if (this.cyclesInLine >= internalStart) mode0Level = true;
      if (this.ly >= 1 && this.cyclesInLine < 4) mode0Level = true;
    }
    if (mode0Enable && this.ly === 144 && this.cyclesInLine < 5) {
      // Mode-0 source likewise persists into line 144 until the
      // mode-1 edge at dot 5.
      mode0Level = true;
    }

    // Mode1 level: ly >=144
    let mode1Level = false;
    if (mode1Enable) {
      if (this.ly > 144 || (this.ly === 144 && this.cyclesInLine >= 5)) mode1Level = true;
      // Special: ly==144 dot<8 still counts as mode1? Real HW mode1 starts at dot 0 of line 144.
      // For edge case where LY early incremented at 452, mode1 should trigger at 452 of line 143?
      // Mooneye vblank_stat_intr expects mode1 at line 144, but also mode2 at same time.
    }

    let line = false;
    if (lycCoincNow && lycEnable) line = true;
    if (mode2Pulse) line = true;
    if (mode0Level) line = true;
    if (mode1Level) line = true;

    this.statLine = line;
    // Edge-triggered only: rising edge from false->true triggers IRQ.
    // No force parameter — fixes stat_irq_blocking and stat_lyc_onoff which expect
    // that enabling an already-high source does NOT re-trigger.
    // Writing STAT while line high should NOT retrigger until line goes low then high (blocking).
    if (line && !this.prevStatLine) {
      if (this.irqSink) this.irqSink.requestInterrupt(INT_STAT);
      else this.statIrqPending = true;
    }
    this.prevStatLine = line;
  }

  // Public interrupt consumption for GameBoy/Buses without sink
  consumeVBlankIrq(): boolean {
    if (!this.vblankIrqPending) return false;
    this.vblankIrqPending = false;
    return true;
  }
  consumeStatIrq(): boolean {
    if (!this.statIrqPending) return false;
    this.statIrqPending = false;
    return true;
  }
  peekIrqs(): { vblank: boolean; stat: boolean; statLine: boolean; mode: number; lycCoinc: boolean } {
    return { vblank: this.vblankIrqPending, stat: this.statIrqPending, statLine: this.statLine, mode: this.mode, lycCoinc: this.ly === this.lyc };
  }

  // ----------------- scanline renderer -----------------
  private renderScanline(ly: number): void {
    if (this.skipRender || ly >= 144 || !this.isLcdOn()) return;
    renderScanline(ly, this as unknown as ScanlineContext);
  }

  // ----------------- serialization -----------------
  serialize(): unknown {
    return {
      ly: this.ly,
      lyc: this.lyc,
      mode: this.mode,
      cyclesInLine: this.cyclesInLine,
      mode3Len: this.mode3Len,
      pendingRenderLy: this.pendingRenderLy,
      pendingRenderDot: this.pendingRenderDot,
      regs: Array.from(this.regs),
      lcdc: this.lcdc,
      stat: this.stat,
      scy: this.scy,
      scx: this.scx,
      wy: this.wy,
      wx: this.wx,
      bgp: this.bgp,
      obp0: this.obp0,
      obp1: this.obp1,
      dma: this.dma,
      wyTriggered: this.wyTriggered,
      wy2: this.wy2,
      wy2_delay: this.wy2_delay,
      weMasterPending: this.weMasterPending,
      window_y: this.window_y,
      window_tile_x: this.window_tile_x,
      wx_triggered: this.wx_triggered,
      firstLineAfterEnable: this.firstLineAfterEnable,
      vblankIrqPending: this.vblankIrqPending,
      statIrqPending: this.statIrqPending,
      statLine: this.statLine,
      prevStatLine: this.prevStatLine,
      vbk: this.vbk,
      bcps: this.bcps,
      ocps: this.ocps,
      bgPalette: Array.from(this.bgPalette),
      objPalette: Array.from(this.objPalette),
      dmaActive: this.dmaActive,
      dmaSrc: this.dmaSrc,
      dmaOffset: this.dmaOffset,
      dmaCycles: this.dmaCycles,
      scxWrites: this.scxWrites,
      scyWrites: this.scyWrites,
      bgpWrites: this.bgpWrites,
      obp0Writes: this.obp0Writes,
      obp1Writes: this.obp1Writes,

      wxWrites: this.wxWrites,
      lcdcWrites: this.lcdcWrites,
      // vram/oam not included for save-state size? include meta only; bus holds vram for legacy? Keep separated
      // but for correctness we might need vram copy — include slice hash? We'll include flag
      vram: Array.from(this.vram.slice(0, 0x4000)), // both banks now for CGB
      oam: Array.from(this.oam),
    };
  }

  deserialize(s: any): void {
    this.ly = s.ly ?? 0;
    this.lyc = s.lyc ?? 0;
    this.mode = s.mode ?? 0;
    this.cyclesInLine = s.cyclesInLine ?? 0;
    this.mode3Len = s.mode3Len ?? 172;
    this.pendingRenderLy = s.pendingRenderLy ?? -1;
    this.pendingRenderDot = s.pendingRenderDot ?? -1;
    if (s.regs) this.regs.set(s.regs);
    this.lcdc = s.lcdc ?? this.regs[0] ?? 0x91;
    this.stat = s.stat ?? 0x00;
    this.scy = s.scy ?? 0;
    this.scx = s.scx ?? 0;
    this.wy = s.wy ?? 0;
    this.wx = s.wx ?? 0;
    this.bgp = s.bgp ?? 0xfc;
    this.obp0 = s.obp0 ?? 0xff;
    this.obp1 = s.obp1 ?? 0xff;
    this.dma = s.dma ?? 0;
    this.wyTriggered = s.wyTriggered ?? false;
    this.wy2 = s.wy2 ?? 0;
    this.wy2_delay = s.wy2_delay ?? 0;
    this.weMasterPending = s.weMasterPending ?? false;
    this.window_y = s.window_y ?? -1;
    this.window_tile_x = s.window_tile_x ?? 0;
    this.wx_triggered = s.wx_triggered ?? false;
    this.firstLineAfterEnable = s.firstLineAfterEnable ?? false;
    this.vblankIrqPending = s.vblankIrqPending ?? false;
    this.statIrqPending = s.statIrqPending ?? false;
    this.statLine = s.statLine ?? false;
    this.prevStatLine = s.prevStatLine ?? false;
    this.vbk = s.vbk ?? 0;
    this.bcps = s.bcps ?? 0;
    this.ocps = s.ocps ?? 0;
    if (s.bgPalette) this.bgPalette.set(s.bgPalette);
    if (s.objPalette) this.objPalette.set(s.objPalette);
    this.dmaActive = s.dmaActive ?? false;
    this.dmaSrc = s.dmaSrc ?? 0;
    this.dmaOffset = s.dmaOffset ?? 0;
    this.dmaCycles = s.dmaCycles ?? 0;
    this.scxWrites = s.scxWrites ?? [];
    this.scyWrites = s.scyWrites ?? [];
    this.bgpWrites = s.bgpWrites ?? [];
    this.obp0Writes = s.obp0Writes ?? [];
    this.obp1Writes = s.obp1Writes ?? [];

    this.wxWrites = s.wxWrites ?? [];
    this.lcdcWrites = s.lcdcWrites ?? [];
    if (s.vram) {
      const arr = s.vram as number[];
      for (let i = 0; i < Math.min(arr.length, 0x4000); i++) this.vram[i] = arr[i] & 0xff;
    }
    if (s.oam) this.oam.set(s.oam);
  }
}
