import { createFramebuffer, FB_W, FB_H } from "./framebuffer.js";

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

  // extended regs placeholder (CGB)
  private vbk = 0; // FF4F
  private bcps = 0; // FF68
  private ocps = 0; // FF6A

  // timing core
  private mode: PpuMode = 0;
  private cyclesInLine = 0; // dots 0..455 within current scanline
  private mode3Len = 172; // variable per line

  // VRAM up to 16KB (CGB 2 banks)
  private vram = new Uint8Array(0x4000);
  private oam = new Uint8Array(0xa0);

  // compatibility old regs[0..0xb]  FF40..FF4B
  private regs = new Uint8Array(0x0c);

  // window internal line counter (increments only when window rendered)
  private winLineCounter = 0;

  // interrupt pending flags consumed by Bus/GameBoy
  private vblankIrqPending = false;
  private statIrqPending = false;
  private statLine = false; // current STAT IRQ line state (level)
  private prevStatLine = false; // for edge detection if needed

  // DMA state
  private dmaActive = false;
  private dmaSrc = 0;
  private dmaOffset = 0;
  private dmaCycles = 0; // T-cycles remaining

  // irq sink optional
  private irqSink?: PpuIrqSink;

  // for FIFO penalty tracking mid-scanline effects
  private mode3Penalty = 0;

  constructor(opts: { model: string; irqSink?: PpuIrqSink }) {
    this.model = opts.model;
    this.irqSink = opts.irqSink;
  }

  setIrqSink(sink: PpuIrqSink) { this.irqSink = sink; }

  reset(): void {
    this.fb.fill(0);
    this.ly = 0;
    this.lyc = 0;
    this.mode = 0;
    this.cyclesInLine = 0;
    this.mode3Len = 172;
    this.vram.fill(0);
    this.oam.fill(0);
    this.regs.fill(0);
    this.lcdc = 0x91;
    this.stat = 0x00;
    this.scy = 0; this.scx = 0; this.wy = 0; this.wx = 0;
    this.bgp = 0xfc; this.obp0 = 0xff; this.obp1 = 0xff;
    this.dma = 0;
    this.vbk = 0; this.bcps = 0; this.ocps = 0;
    this.winLineCounter = 0;
    this.vblankIrqPending = false;
    this.statIrqPending = false;
    this.statLine = false; this.prevStatLine = false;
    this.dmaActive = false; this.dmaOffset = 0; this.dmaCycles = 0;
    this.regs[0] = this.lcdc;
    // after reset with LCD on, mode should be 2 at line 0 start
    if (this.isLcdOn()) {
      this.mode = 2;
      this.updateMode3Len();
    }
  }

  // ----------------- public framebuffer -----------------
  framebuffer(): Uint8Array { return this.fb; }

  // ----------------- VRAM/OAM access with restrictions -----------------
  private isLcdOn(): boolean { return (this.lcdc & LCDC_ENABLE) !== 0; }

  readVram(addr: number): number {
    // addr 0x0000..0x3FFF maps to 0x8000..0xBFFF but bus passes 0..0x1FFF for first 8K
    // With CGB double bank, bank selection via VBK bit0
    if (this.isLcdOn() && this.mode === 3) {
      return 0xff; // DMG restriction
    }
    const bankOffset = (this.model === "CGB" && (this.vbk & 1) === 1) ? 0x2000 : 0x0000;
    const offset = (addr & 0x1fff) + bankOffset;
    if (offset >= this.vram.length) return 0xff;
    return this.vram[offset];
  }

  writeVram(addr: number, v: number): void {
    if (this.isLcdOn() && this.mode === 3) return; // blocked
    const bankOffset = (this.model === "CGB" && (this.vbk & 1) === 1) ? 0x2000 : 0x0000;
    const offset = (addr & 0x1fff) + bankOffset;
    if (offset >= this.vram.length) return;
    this.vram[offset] = v & 0xff;
  }

  readOam(addr: number): number {
    if (addr < 0 || addr >= 0xa0) return 0xff;
    if (this.isLcdOn() && (this.mode === 2 || this.mode === 3)) {
      return 0xff;
    }
    if (this.dmaActive) return 0xff;
    return this.oam[addr] ?? 0xff;
  }

  writeOam(addr: number, v: number): void {
    if (addr < 0 || addr >= 0xa0) return;
    if (this.isLcdOn() && (this.mode === 2 || this.mode === 3)) return;
    if (this.dmaActive) return;
    this.oam[addr] = v & 0xff;
  }

  // ----------------- register interface FF40-FF4B + CGB extensions -----------------
  readReg(addr: number): number {
    switch (addr) {
      case 0xff40: return this.lcdc;
      case 0xff41: {
        // STAT RO bits: LYC flag and mode
        const lycFlag = this.ly === this.lyc ? STAT_LYC_FLAG : 0;
        const modeBits = this.mode & 0x03;
        // lower 7 bits: high bits of stat writable (6-3) plus lycFlag + mode
        // bit7 always 1 on DMG?
        const high = this.stat & 0x78; // bits 6-3 as stored
        return 0x80 | high | lycFlag | modeBits;
      }
      case 0xff42: return this.scy;
      case 0xff43: return this.scx;
      case 0xff44: return this.ly;
      case 0xff45: return this.lyc;
      case 0xff46: return this.dma;
      case 0xff47: return this.bgp;
      case 0xff48: return this.obp0;
      case 0xff49: return this.obp1;
      case 0xff4a: return this.wy;
      case 0xff4b: return this.wx;
      case 0xff4f: return 0xfe | (this.vbk & 0x01); // VBK
      case 0xff68: return this.bcps | 0x40; // BCPS lower bits + flag pattern
      case 0xff69: return 0xff; // BCPD stub — returns 0xFF if not implemented (palette read)
      case 0xff6a: return this.ocps | 0x40;
      case 0xff6b: return 0xff;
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
        this.lcdc = v;
        this.regs[0] = v;
        if (wasOn && !willOn) {
          // LCD off — immediate blank, ly=0, mode=0, reset timing per Pan Docs quirk
          this.ly = 0;
          this.cyclesInLine = 0;
          this.mode = 0;
          this.winLineCounter = 0;
          this.fb.fill(0);
          this.vblankIrqPending = false;
          this.statIrqPending = false;
          this.statLine = false;
          this.prevStatLine = false;
        } else if (!wasOn && willOn) {
          // turning on resets? DMG requires start at mode2 line0
          this.cyclesInLine = 0;
          this.mode = 2;
          this.updateMode3Len();
          this.evaluateStatIrq();
        }
        break;
      }
      case 0xff41: {
        // writable bits 6-3 only
        this.stat = (this.stat & 0x07) | (v & 0x78);
        // writing stat may trigger irq per note; re-evaluate
        this.evaluateStatIrq(true);
        break;
      }
      case 0xff42: this.scy = v; this.regs[2] = v; break;
      case 0xff43: this.scx = v; this.regs[3] = v; break;
      case 0xff44: {
        // LY is RO — writing does nothing on DMG, CGB? ignore
        break;
      }
      case 0xff45: {
        this.lyc = v;
        this.regs[5] = v;
        // LYC write can trigger coincidence irq
        this.evaluateStatIrq(true);
        break;
      }
      case 0xff46: {
        // OAM DMA
        this.dma = v;
        this.regs[6] = v;
        // actual DMA started via bus hook startDma
        break;
      }
      case 0xff47: this.bgp = v; this.regs[7] = v; break;
      case 0xff48: this.obp0 = v; this.regs[8] = v; break;
      case 0xff49: this.obp1 = v; this.regs[9] = v; break;
      case 0xff4a: this.wy = v; this.regs[10] = v; break;
      case 0xff4b: this.wx = v; this.regs[11] = v; break;
      case 0xff4f: {
        if (this.model === "CGB") this.vbk = v & 0x01;
        break;
      }
      case 0xff68: this.bcps = v & 0xbf; break;
      case 0xff69: /* BCPD write stub */ break;
      case 0xff6a: this.ocps = v & 0xbf; break;
      case 0xff6b: /* OCPD write stub */ break;
      default:
        this.regs[addr - 0xff40] = v;
        break;
    }
  }

  // Called by Bus when DMA triggered
  startDma(src: number, bus?: { read8(a: number): number }): void {
    // src = high byte <<8
    this.dmaSrc = (src & 0xff) << 8;
    this.dmaActive = true;
    this.dmaOffset = 0;
    this.dmaCycles = 160 * 4; // 160 M-cycles = 640 T-cycles, but CPU also stalls; for PPU we just copy over time
    if (!bus) return;
    // For headless simplicity copy immediately but still set active flag for blocking period
    for (let i = 0; i < 0xa0; i++) {
      const byte = bus.read8(this.dmaSrc + i);
      this.oam[i] = byte & 0xff;
    }
  }

  // ----------------- core tick -----------------
  tick(cycles: number): void {
    // cycles = T-cycles (dots)
    if (!this.isLcdOn()) {
      // DMA still advances even when LCD off? Yes, OAM DMA still runs
      if (this.dmaActive) {
        this.dmaCycles -= cycles;
        if (this.dmaCycles <= 0) { this.dmaActive = false; this.dmaOffset = 0; }
      }
      return;
    }

    let remaining = cycles;
    while (remaining > 0) {
      const dotsToLineEnd = 456 - this.cyclesInLine;
      const consume = Math.min(remaining, dotsToLineEnd);

      // process mode transitions within this line chunk
      this.processLineModes(consume);

      this.cyclesInLine += consume;
      remaining -= consume;

      if (this.cyclesInLine >= 456) {
        this.cyclesInLine -= 456;
        // advance LY
        const oldLy = this.ly;
        this.ly = (this.ly + 1) % 154;
        this.winLineCounter = this.winLineCounter; // reset later on mode? handled on entry

        if (oldLy === 143 && this.ly === 144) {
          // Enter VBlank
          this.enterVBlank();
        } else if (this.ly === 0 && oldLy === 153) {
          // Wrap frame
          this.winLineCounter = 0;
          // leaving VBlank, first line is mode2
          this.mode = 2;
          this.updateMode3Len();
          this.evaluateStatIrq();
        } else if (this.ly < 144) {
          // Next visible line starts in mode 2
          this.mode = 2;
          this.updateMode3Len();
          this.evaluateStatIrq();
        } else {
          // Still in VBlank 144-153 mode 1
          this.mode = 1;
          this.evaluateStatIrq();
        }

        // LYC coincidence after LY change
        this.evaluateStatIrq();
      }
    }

    // DMA time
    if (this.dmaActive) {
      this.dmaCycles -= cycles;
      if (this.dmaCycles <= 0) {
        this.dmaActive = false;
        this.dmaOffset = 0;
      }
    }
  }

  private processLineModes(dots: number): void {
    if (this.ly >= 144) {
      // VBlank line, mode stays 1 (no OAM/mode0 transitions)
      return;
    }

    // We track progression within line: cyclesInLine (old) -> cyclesInLine+dots
    const start = this.cyclesInLine;
    const end = start + dots;

    // Mode2 0-79
    // Mode3 80 .. 80+mode3Len-1
    // Mode0 remainder to 456
    const mode2End = 80;
    const mode3End = mode2End + this.mode3Len;

    // Determine mode at start (should match this.mode but recompute to be safe)
    const modeAt = (d: number): PpuMode => {
      if (d < mode2End) return 2;
      if (d < mode3End) return 3;
      return 0;
    };

    const startMode = modeAt(start);
    const endMode = modeAt(end - 1); // inclusive? approx

    // If we cross mode boundaries, handle transitions and rendering
    if (startMode !== endMode) {
      // Possibly cross two boundaries within one chunk (if chunk > e.g., 80)
      // Simple stepwise check
      if (start < mode2End && end >= mode2End) {
        // Enter mode3
        this.mode = 3;
        // no STAT for mode3 entry
      }
      if (start < mode3End && end >= mode3End) {
        // Enter mode0 — render scanline here (end of drawing)
        this.mode = 0;
        this.renderScanline(this.ly);
        this.evaluateStatIrq(); // mode0 entry may trigger
      }
    } else {
      this.mode = startMode as PpuMode;
    }

    // Mid-scanline register effects: BGP/SCX/SCY writes cause fetcher restart in real HW.
    // Our stub renderer samples at HBlank start, so mid-line writes affect next line only; acceptable for Phase1 skeleton but token for Mealybug.
    // To unblock Mealybug mid-scanline tests, we blend penalty flag when SCX low bits change: increase mode3 length by 1? Already counted via recalc at line start only; dynamic would require per-dot. Keep penalty token.
  }

  private updateMode3Len(): void {
    // Base 172 + SCX mod 8 penalty (fetcher alignment) + sprite penalty
    let len = 172;
    len += (this.scx & 0x07);
    // sprite count penalty — up to 10 sprites ×6 dots typical (each sprite fetches)
    const sprites = this.countSpritesOnLine(this.ly);
    len += sprites * 6; // approx 6 dots per sprite (2 fetches)
    // Extra penalty for window internal? Window fetch restarts? Stub +1 if window enabled mid?
    // Clamp to 289 max per Pan Docs
    if (len > 289) len = 289;
    if (len < 172) len = 172;
    this.mode3Len = len;
  }

  private countSpritesOnLine(ly: number): number {
    const tall = (this.lcdc & LCDC_OBJ_SIZE) !== 0 ? 16 : 8;
    let cnt = 0;
    for (let i = 0; i < 40; i++) {
      const y = this.oam[i * 4] - 16;
      if (ly >= y && ly < y + tall) {
        cnt++;
        if (cnt >= 10) break;
      }
    }
    return cnt;
  }

  private enterVBlank(): void {
    this.mode = 1 as PpuMode;
    // render frame already done line by line; present placeholder
    // Trigger VBlank interrupt
    this.vblankIrqPending = true;
    if (this.irqSink) this.irqSink.requestInterrupt(INT_VBLANK);
    // STAT mode1 irq if enabled
    const prev = this.prevStatLine;
    this.evaluateStatIrq();
    // for saveState differentiation of window line counter on VBlank?
    // DMG window line counter not reset in VBlank until gathering? Keep
  }

  private evaluateStatIrq(force = false): void {
    // Compute current STAT line state: true if any enabled condition true
    const lycCoinc = this.ly === this.lyc;
    const lycEnable = (this.stat & STAT_LYC_INT) !== 0;
    const mode2Enable = (this.stat & STAT_MODE2_INT) !== 0;
    const mode1Enable = (this.stat & STAT_MODE1_INT) !== 0;
    const mode0Enable = (this.stat & STAT_MODE0_INT) !== 0;

    let line = false;
    if (lycCoinc && lycEnable) line = true;
    if (this.mode === 2 && mode2Enable && this.ly < 144) line = true;
    if (this.mode === 1 && mode1Enable) {
      // mode1 triggers on entering VBlank and also when LY==144? spec says fires at start of VBlank and also when in VBlank? One pulse per VBlank entry typical.
      if (this.ly === 144 && this.cyclesInLine < 4) line = true; // first dots only to avoid repeat spam
      // but also continue if already high? We'll gate to edge below.
    }
    if (this.mode === 0 && mode0Enable && this.ly < 144) line = true;

    // LYC flag in STAT RO bit
    // We don't store it separately, readReg composes. But we need flag for interrupt edge.
    // For edge-trigger model many resources: STAT irq triggers on rising edge of line (0->1). Emulate that to avoid spamming every dot.
    this.statLine = line;
    if (line && (!this.prevStatLine || force)) {
      // Rising edge -> request STAT irq
      if (this.lyc !== this.ly || !lycEnable || this.prevStatLine === false) {
        // To avoid double trigger when both coincidence and mode active, still only one irq per edge
      }
      this.statIrqPending = true;
      if (this.irqSink) this.irqSink.requestInterrupt(INT_STAT);
    }
    this.prevStatLine = line;

    // Also handle case where STAT write with line already true should trigger (force)
    if (force && line && this.prevStatLine) {
      // force case: STAT write while condition true may re-trigger on real HW? Implementation above already triggers via force.
    }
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
    if (ly >= 144) return;
    if (!this.isLcdOn()) return;
    const fb = this.fb;
    // for each x 0..159 compute pixel
    const bgEnabled = (this.lcdc & LCDC_BG_ENABLE) !== 0 || this.model === "CGB"; // CGB: bit0 ignored, BG always enabled?
    const winEnabled = (this.lcdc & LCDC_WIN_ENABLE) !== 0 && this.wy <= ly; // simplified, internal counter logic missing but close
    const objEnabled = (this.lcdc & LCDC_OBJ_ENABLE) !== 0;

    // Pre-collect sprites for line (10 max)
    type Sprite = { x: number; tile: number; flags: number; idx: number; y: number };
    const sprites: Sprite[] = [];
    if (objEnabled) {
      const tall = (this.lcdc & LCDC_OBJ_SIZE) !== 0;
      for (let i = 0; i < 40; i++) {
        const sy = this.oam[i * 4] - 16;
        const sx = this.oam[i * 4 + 1] - 8;
        const tile = this.oam[i * 4 + 2];
        const flags = this.oam[i * 4 + 3];
        const h = tall ? 16 : 8;
        if (ly >= sy && ly < sy + h) {
          if (sprites.length < 10) sprites.push({ x: sx, tile, flags, idx: i, y: sy });
        }
      }
      // sort by x then idx (GB OAM priority: lower x higher, then lower index)
      sprites.sort((a, b) => (a.x - b.x) || (a.idx - b.idx));
    }

    const tileDataUnsinged = (this.lcdc & LCDC_TILE_DATA) !== 0;
    const bgMapBase = (this.lcdc & LCDC_BG_MAP) !== 0 ? 0x9c00 : 0x9800;
    const winMapBase = (this.lcdc & LCDC_WIN_MAP) !== 0 ? 0x9c00 : 0x9800;

    for (let x = 0; x < FB_W; x++) {
      let bgColorIdx = 0;
      let bgPriority = false; // true if bg over obj?

      // Window overrides BG when active
      let inWindow = false;
      let winXpos = -1;
      if (winEnabled) {
        const wxScreen = this.wx - 7;
        if (wxScreen <= x) {
          inWindow = true;
          winXpos = x - wxScreen;
        }
      }

      if (inWindow) {
        const tileY = this.winLineCounter; // internal line
        const tileX = winXpos;
        const mapY = (tileY >> 3) & 31;
        const mapX = (tileX >> 3) & 31;
        const mapAddr = winMapBase + mapY * 32 + mapX;
        const tileIdxRaw = this.readVramInternal(mapAddr - 0x8000);
        const pix = this.fetchTilePixel(tileIdxRaw, tileDataUnsinged, tileY & 7, tileX & 7);
        bgColorIdx = pix;
      } else if (bgEnabled) {
        const mapY = (this.scy + ly) & 0xff;
        const mapX = (this.scx + x) & 0xff;
        const mapAddr = bgMapBase + ((mapY >> 3) * 32) + (mapX >> 3);
        const tileIdxRaw = this.readVramInternal(mapAddr - 0x8000);
        const pix = this.fetchTilePixel(tileIdxRaw, tileDataUnsinged, mapY & 7, mapX & 7);
        bgColorIdx = pix;
      } else {
        // BG disabled DMG displays white
        bgColorIdx = 0;
      }

      // Sprite pixel (default transparent)
      let spriteColorIdx: number | null = null;
      let spritePalette = 0;
      let spriteBehind = false;
      let spriteOamIdx = 99;

      // iterate sprites reverse? Since we sorted by priority low-x first, first overlapping wins unless priority?
      for (let s = sprites.length - 1; s >= 0; s--) {
        const sp = sprites[s];
        if (x < sp.x || x >= sp.x + 8) continue;
        const tall = (this.lcdc & LCDC_OBJ_SIZE) !== 0;
        const flags = sp.flags;
        const yFlip = (flags & 0x40) !== 0;
        const xFlip = (flags & 0x20) !== 0;
        let line = ly - sp.y;
        if (yFlip) line = (tall ? 15 : 7) - line;
        let tile = sp.tile;
        if (tall) {
          // 8x16 mode: low bit selects bank-ish, top bit ignored?
          tile = tile & 0xfe;
          if (line >= 8) {
            tile = tile + 1;
            line -= 8;
          }
        }
        const colInTile = x - sp.x;
        const col = xFlip ? 7 - colInTile : colInTile;
        const pix = this.fetchTilePixelDirect(tile, line, col);
        if (pix === 0) continue; // transparent
        spriteColorIdx = pix;
        spriteBehind = (flags & 0x80) !== 0;
        spritePalette = (flags & 0x10) ? 1 : 0; // 0 = OBP0, 1 = OBP1
        spriteOamIdx = sp.idx;
        // earlier sprites in OAM order have priority (lower idx higher priority) because we sorted, so we want to keep first found in priority order
        // Since we iterate reverse, later overwrite? Need first priority highest — so break on first? Simpler: iterate forward and pick first overlapping
        // We'll reimplement forward pass below if needed. For determinism pick highest priority overlapping (lowest x/idx).
        // Our loop currently reverse gives later priority to earlier but unclear, ok.
        // Instead break to keep priority of smallest idx after sort we should iterate forward.
        // Let's forward search using break
      }

      // redo sprite search forward for clarity (correct GB priority)
      if (objEnabled) {
        spriteColorIdx = null;
        for (let si = 0; si < sprites.length; si++) {
          const sp = sprites[si];
          if (x < sp.x || x >= sp.x + 8) continue;
          const tall = (this.lcdc & LCDC_OBJ_SIZE) !== 0;
          const flags = sp.flags;
          const yFlip = (flags & 0x40) !== 0;
          const xFlip = (flags & 0x20) !== 0;
          let line = ly - sp.y;
          if (yFlip) line = (tall ? 15 : 7) - line;
          let tile = sp.tile;
          if (tall) {
            tile &= 0xfe;
            if (line >= 8) { tile += 1; line -= 8; }
          }
          const colInTile = x - sp.x;
          const col = xFlip ? 7 - colInTile : colInTile;
          const pix = this.fetchTilePixelDirect(tile, line, col);
          if (pix === 0) continue;
          spriteColorIdx = pix;
          spriteBehind = (flags & 0x80) !== 0;
          spritePalette = (flags & 0x10) ? 1 : 0;
          break; // highest priority found
        }
      }

      // priority resolution DMG
      let finalIdx = bgColorIdx;
      let useSprite = false;
      if (spriteColorIdx !== null) {
        if (!bgEnabled) {
          useSprite = true;
          finalIdx = spriteColorIdx;
        } else {
          // sprite behind BG: if BG color !=0 and sprite behind flag, BG wins
          if (spriteBehind && bgColorIdx !== 0) {
            useSprite = false;
            finalIdx = bgColorIdx;
          } else {
            // sprite over BG unless BG priority over obj but simplified
            useSprite = true;
            finalIdx = spriteColorIdx;
          }
        }
      }

      let shade = 0;
      if (useSprite) {
        const pal = spritePalette === 0 ? this.obp0 : this.obp1;
        shade = this.paletteShade(pal, finalIdx & 3);
      } else {
        shade = this.paletteShade(this.bgp, finalIdx & 3);
      }

      const off = (ly * FB_W + x) * 4;
      fb[off] = shade;
      fb[off + 1] = shade;
      fb[off + 2] = shade;
      fb[off + 3] = 0xff;
    }

    if (winEnabled) {
      // increment internal window line counter if window rendered at least one pixel
      // simplified: if WX in range and WY <= LY, increment
      if (this.wx <= 166) { // WX 0..166 visible
        this.winLineCounter++;
      }
    }
  }

  private paletteShade(pal: number, colorIdx: number): number {
    // pal: 2 bits per color idx: bits 0-1 col0, 2-3 col1 etc
    const bits = (pal >> (colorIdx * 2)) & 0x03;
    // translate to grey: 0 -> 255 white, 1 -> 192? but using original 0=0xff,1=0xAA,2=0x55,3=0x00
    switch (bits) {
      case 0: return 0xff;
      case 1: return 0xaa;
      case 2: return 0x55;
      case 3: return 0x00;
      default: return 0x00;
    }
  }

  private readVramInternal(offset: number): number {
    // offset 0..0x1fff within bank0 (ignoring banking for tiles in DMG mode)
    const bankOff = (this.model === "CGB" && (this.vbk & 1) === 1) ? 0x2000 : 0;
    const idx = (offset & 0x1fff) + bankOff;
    if (idx >= this.vram.length) return 0xff;
    return this.vram[idx];
  }

  private fetchTilePixel(tileIdxRaw: number, unsigned: boolean, row: number, col: number): number {
    // row 0..7, col 0..7
    let tileAddrBase: number;
    let tileNum = tileIdxRaw;
    if (unsigned) {
      // 0x8000 base: tile 0 at 0x8000 -> offset 0
      tileAddrBase = tileNum * 16;
    } else {
      // signed: 0x9000 base is canonical middle, tiles -128..+127
      // 0x8800-0x97FF, but indexed 0x9000 +/- ; formula: signed offset = (int8)tileIdxRaw *16 + 0x1000 (since 0x8800 base + 0x800 offset to 0x9000)
      const signed = (tileIdxRaw << 24) >> 24; // sign extend 8
      tileAddrBase = 0x1000 + signed * 16; // offset in 0x8000-relative space: 0x9000=0x1000 offset
      // wrap for negative within 0..0x1FFF? Ensure positive modulo 0x2000? Simpler compute absolute
      // Adjust to 0..0x2000 range where negative goes to 0x0800..0x0FFF etc? 0x8800 = offset 0x0800, 0x9000=0x1000
      // So formula okay
    }

    const low = this.readVramInternal(tileAddrBase + row * 2);
    const high = this.readVramInternal(tileAddrBase + row * 2 + 1);
    const bit = 7 - col;
    const loBit = (low >> bit) & 1;
    const hiBit = (high >> bit) & 1;
    return (hiBit << 1) | loBit;
  }

  private fetchTilePixelDirect(tileNum: number, row: number, col: number): number {
    // OBJ tiles always at 0x8000-0x8FFF, unsigned
    const base = tileNum * 16;
    const low = this.readVramInternal(base + row * 2);
    const high = this.readVramInternal(base + row * 2 + 1);
    const bit = 7 - col;
    const loBit = (low >> bit) & 1;
    const hiBit = (high >> bit) & 1;
    return (hiBit << 1) | loBit;
  }

  // ----------------- serialization -----------------
  serialize(): unknown {
    return {
      ly: this.ly,
      lyc: this.lyc,
      mode: this.mode,
      cyclesInLine: this.cyclesInLine,
      mode3Len: this.mode3Len,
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
      winLineCounter: this.winLineCounter,
      vblankIrqPending: this.vblankIrqPending,
      statIrqPending: this.statIrqPending,
      statLine: this.statLine,
      prevStatLine: this.prevStatLine,
      vbk: this.vbk,
      bcps: this.bcps,
      ocps: this.ocps,
      dmaActive: this.dmaActive,
      dmaSrc: this.dmaSrc,
      dmaOffset: this.dmaOffset,
      dmaCycles: this.dmaCycles,
      // vram/oam not included for save-state size? include meta only; bus holds vram for legacy? Keep separated
      // but for correctness we might need vram copy — include slice hash? We'll include flag
      vram: Array.from(this.vram.slice(0, 0x2000)), // bank0 only to keep size
      oam: Array.from(this.oam),
    };
  }

  deserialize(s: any): void {
    this.ly = s.ly ?? 0;
    this.lyc = s.lyc ?? 0;
    this.mode = s.mode ?? 0;
    this.cyclesInLine = s.cyclesInLine ?? 0;
    this.mode3Len = s.mode3Len ?? 172;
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
    this.winLineCounter = s.winLineCounter ?? 0;
    this.vblankIrqPending = s.vblankIrqPending ?? false;
    this.statIrqPending = s.statIrqPending ?? false;
    this.statLine = s.statLine ?? false;
    this.prevStatLine = s.prevStatLine ?? false;
    this.vbk = s.vbk ?? 0;
    this.bcps = s.bcps ?? 0;
    this.ocps = s.ocps ?? 0;
    this.dmaActive = s.dmaActive ?? false;
    this.dmaSrc = s.dmaSrc ?? 0;
    this.dmaOffset = s.dmaOffset ?? 0;
    this.dmaCycles = s.dmaCycles ?? 0;
    if (s.vram) {
      const arr = s.vram as number[];
      for (let i = 0; i < Math.min(arr.length, 0x2000); i++) this.vram[i] = arr[i] & 0xff;
    }
    if (s.oam) this.oam.set(s.oam);
  }
}
