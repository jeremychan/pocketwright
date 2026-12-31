// Pixel-FIFO scanline renderer.
//
// The fetcher, window, object-fetch and register-conflict behaviour follows
// SameBoy's Core/display.c (Copyright (c) 2015-2026 Lior Halphon, Expat
// License); see THIRD_PARTY_NOTICES.md for the full notice.
//
// A line is rendered in one call, shortly after mode 3 ends, by replaying the
// fetcher and FIFO dot by dot against the log of register writes the PPU
// recorded while the line was being drawn. Nothing here may depend on which
// ROM is running, on what a particular test writes, or on specific screen
// coordinates: every rule must be a statement about the hardware.
import { FB_W } from "./framebuffer.js";

export interface RegWrite {
  dot: number;
  ly: number;
  val: number;
}

export interface PaletteWrite {
  dot: number;
  ly: number;
  idx: number;
  snap: Uint8Array;
  prevVal: number;
}

/** PPU state the renderer reads, plus the window state it carries over lines. */
export interface ScanlineContext {
  model: string;
  cgbDoubleSpeed: boolean;
  fb: Uint8Array;
  vram: Uint8Array;
  oam: Uint8Array;
  scxLineStart: number;
  scyLineStart: number;
  wxLineStart: number;
  lcdcLineStart: number;
  bgpLineStart: number;
  obp0LineStart: number;
  obp1LineStart: number;
  scxWrites: RegWrite[];
  scyWrites: RegWrite[];
  wxWrites: RegWrite[];
  lcdcWrites: RegWrite[];
  bgpWrites: RegWrite[];
  obp0Writes: RegWrite[];
  obp1Writes: RegWrite[];
  bgPalette: Uint8Array;
  objPalette: Uint8Array;
  bgPaletteWrites: PaletteWrite[];
  objPaletteWrites: PaletteWrite[];
  initialBgPalettePerLine: Map<number, Uint8Array>;
  initialObjPalettePerLine: Map<number, Uint8Array>;
  wyTriggered: boolean;
  window_y: number;
  window_tile_x: number;
  wx_triggered: boolean;
  scanSprites: { idx: number; x: number; y: number; tall: boolean }[] | null;
  scanLy: number;
  scanSerial: number;
  lineSerial: number;
  dmaLog: { startAbs: number }[];
  lineStartAbs: number;
  mode2YBus: number;
}

const LCDC_BG_EN = 0x01;
const LCDC_OBJ_EN = 0x02;
const LCDC_OBJ_SIZE = 0x04;
const LCDC_BG_MAP = 0x08;
const LCDC_TILE_SEL = 0x10;
const LCDC_WIN_EN = 0x20;
const LCDC_WIN_MAP = 0x40;
// LCDC bits a CGB applies on the write dot itself; the others lag one dot.
const CGB_LCDC_IMMEDIATE = LCDC_BG_EN | LCDC_BG_MAP | LCDC_TILE_SEL | LCDC_WIN_MAP;

const ATTR_BANK = 0x08;
const ATTR_FLIP_X = 0x20;
const ATTR_FLIP_Y = 0x40;
const ATTR_PRIORITY = 0x80;

const DMG_SHADES = [0xff, 0xaa, 0x55, 0x00];

const enum Fetch {
  TileT1,
  TileT2,
  LowT1,
  LowT2,
  HighT1,
  HighT2,
  Push,
}

interface FifoPixel {
  pixel: number;
  pal: number;
  /** BG: tile attribute priority. OBJ: "behind BG" flag. */
  bgPri: boolean;
  /** OBJ only: lower wins (CGB OAM order; always 0 on DMG). */
  priority: number;
}

class PixelFifo {
  private items: FifoPixel[] = Array.from({ length: 8 }, () => ({ pixel: 0, pal: 0, bgPri: false, priority: 0 }));
  private readEnd = 0;
  size = 0;

  clear(): void {
    this.readEnd = 0;
    this.size = 0;
  }

  pop(): FifoPixel {
    const item = this.items[this.readEnd];
    this.readEnd = (this.readEnd + 1) & 7;
    this.size--;
    return item;
  }

  /** Load a full tile row into an empty BG FIFO. */
  pushRow(low: number, high: number, pal: number, bgPri: boolean, flipX: boolean): void {
    this.clear();
    this.size = 8;
    for (let i = 0; i < 8; i++) {
      const bit = flipX ? i : 7 - i;
      const it = this.items[i];
      it.pixel = ((low >> bit) & 1) | (((high >> bit) & 1) << 1);
      it.pal = pal;
      it.bgPri = bgPri;
      it.priority = 0;
    }
  }

  /** Merge an object row over whatever object pixels are already queued. */
  overlayRow(low: number, high: number, pal: number, bgPri: boolean, priority: number, flipX: boolean): void {
    while (this.size < 8) {
      const it = this.items[(this.readEnd + this.size) & 7];
      it.pixel = 0;
      it.pal = 0;
      it.bgPri = false;
      it.priority = 0;
      this.size++;
    }
    for (let i = 0; i < 8; i++) {
      const bit = flipX ? i : 7 - i;
      const pixel = ((low >> bit) & 1) | (((high >> bit) & 1) << 1);
      if (pixel === 0) continue;
      const it = this.items[(this.readEnd + i) & 7];
      if (it.pixel === 0 || it.priority > priority) {
        it.pixel = pixel;
        it.pal = pal;
        it.bgPri = bgPri;
        it.priority = priority;
      }
    }
  }
}

const u8 = (v: number): number => v & 0xff;
const i8 = (v: number): number => (v << 24) >> 24;

/** Index of the last write on line `ly` visible at `dot`, or -1. */
function lastWrite(log: { dot: number; ly: number }[], ly: number, dot: number): number {
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].ly === ly && log[i].dot <= dot) return i;
  }
  return -1;
}

function sample(log: RegWrite[], ly: number, dot: number, lineStart: number): number {
  if (log.length === 0) return lineStart;
  const i = lastWrite(log, ly, dot);
  return i < 0 ? lineStart : log[i].val;
}

// Scratch FIFOs, reused across lines. Rendering is synchronous and never
// re-entered, so sharing them between PPU instances is safe.
const bgFifo = new PixelFifo();
const objFifo = new PixelFifo();

export function renderScanline(ly: number, ctx: ScanlineContext): void {
  const isCgb = ctx.model === "CGB";
  const { fb, vram, oam, lcdcLineStart, lcdcWrites } = ctx;

  // DMG write-log dots are recorded one dot after the dot at which the PPU
  // sees the write, so DMG samples look one dot ahead in the log.
  const phase = isCgb ? 0 : 1;

  // DMG blob revision: an object fetch stalls the BG fetcher one dot longer
  // than on DMG-B, but the extra dot does not delay pixel output. Registers
  // read by the fetcher sample one dot later after each object, while those
  // read at pixel output use the unshifted dot: render dot minus the number of
  // object fetches already done on the line.
  let fetchedObjs = 0;
  const outputDot = (dot: number): number => dot + phase - (isCgb ? 0 : fetchedObjs);

  // --- register sampling ---
  const scxAt = (dot: number): number => sample(ctx.scxWrites, ly, outputDot(dot), ctx.scxLineStart);
  // The fine-scroll discard comparison sees SCX two dots later on DMG.
  const scxFineAt = (dot: number): number =>
    sample(ctx.scxWrites, ly, dot + (isCgb ? 2 : -1), ctx.scxLineStart) & 7;
  // The live SCY read includes a write landing on the read's own dot, except
  // for the CGB tile-index and low-byte reads.
  const scyAt = (dot: number, inclusive: boolean): number =>
    sample(ctx.scyWrites, ly, dot + phase - (inclusive ? 0 : 1), ctx.scyLineStart);
  const wxAt = (dot: number): number => sample(ctx.wxWrites, ly, dot + 1, ctx.wxLineStart);
  const lcdcAt = (dot: number): number => {
    if (lcdcWrites.length === 0) return lcdcLineStart;
    const d = dot + phase;
    const i = lastWrite(lcdcWrites, ly, d);
    if (i < 0) return lcdcLineStart;
    const cur = lcdcWrites[i].val;
    if (!isCgb || lcdcWrites[i].dot !== d) return cur;
    const prev = previousLcdc(i);
    return (prev & ~CGB_LCDC_IMMEDIATE) | (cur & CGB_LCDC_IMMEDIATE);
  };
  const previousLcdc = (i: number): number =>
    i > 0 && lcdcWrites[i - 1].ly === ly ? lcdcWrites[i - 1].val : lcdcLineStart;
  const winEnAt = (dot: number): boolean =>
    (sample(lcdcWrites, ly, dot + phase, lcdcLineStart) & LCDC_WIN_EN) !== 0;
  const bgEnAt = (dot: number): boolean => {
    if (isCgb) return true; // on CGB the bit only affects priority
    // The first pixel is sampled at its real render dot: an object fetch that
    // stalls before x=0 delays it by the full stall.
    const d = lcdX === 0 ? dot + phase : outputDot(dot);
    return (sample(lcdcWrites, ly, d, lcdcLineStart) & LCDC_BG_EN) !== 0;
  };
  // OBJ_EN takes effect one dot after the write, except that DMG drops it at
  // once while an object fetch is in progress or before the first pixel.
  const objEnAt = (dot: number): boolean => {
    if (lcdcWrites.length === 0) return (lcdcLineStart & LCDC_OBJ_EN) !== 0;
    const d = dot + phase;
    const i = lastWrite(lcdcWrites, ly, d);
    if (i < 0) return (lcdcLineStart & LCDC_OBJ_EN) !== 0;
    const cur = (lcdcWrites[i].val & LCDC_OBJ_EN) !== 0;
    if (lcdcWrites[i].dot !== d) return cur;
    const prev = (previousLcdc(i) & LCDC_OBJ_EN) !== 0;
    if (prev && !cur && !isCgb && (duringObjectFetch || pos === 0 || lcdX === 0)) return false;
    return prev;
  };

  const vramRead = (addr: number): number => vram[addr & 0x3fff];

  // --- pixel output ---
  // CGB palette RAM as of the pixel's dot, from the per-write snapshots.
  const paletteRamAt = (obj: boolean, dot: number): Uint8Array => {
    const writes = obj ? ctx.objPaletteWrites : ctx.bgPaletteWrites;
    const current = obj ? ctx.objPalette : ctx.bgPalette;
    if (writes.length === 0) return current;
    const i = lastWrite(writes, ly, dot);
    if (i >= 0) return writes[i].snap;
    return (obj ? ctx.initialObjPalettePerLine : ctx.initialBgPalettePerLine).get(ly) ?? current;
  };
  const writePixel = (x: number, obj: boolean, pal: number, color: number, dot: number): void => {
    const off = (ly * FB_W + x) * 4;
    if (isCgb) {
      const ram = paletteRamAt(obj, dot);
      const p = (pal * 4 + color) * 2;
      const c = ram[p] | (ram[p + 1] << 8);
      const r = c & 31;
      const g = (c >> 5) & 31;
      const b = (c >> 10) & 31;
      fb[off] = (r << 3) | (r >> 2);
      fb[off + 1] = (g << 3) | (g >> 2);
      fb[off + 2] = (b << 3) | (b >> 2);
    } else {
      const d = outputDot(dot);
      const reg = !obj
        ? sample(ctx.bgpWrites, ly, d, ctx.bgpLineStart)
        : pal === 0
          ? sample(ctx.obp0Writes, ly, d, ctx.obp0LineStart)
          : sample(ctx.obp1Writes, ly, d, ctx.obp1LineStart);
      const shade = DMG_SHADES[(reg >> (color * 2)) & 3];
      fb[off] = shade;
      fb[off + 1] = shade;
      fb[off + 2] = shade;
    }
    fb[off + 3] = 0xff;
  };

  // --- objects on this line, in fetch order (last element first) ---
  const objects: { idx: number; x: number; y: number }[] = [];
  // DMG: with OBJ_EN off at line start no object is fetched on the line.
  if (isCgb || (lcdcLineStart & LCDC_OBJ_EN) !== 0) {
    if (ctx.scanSprites && ctx.scanLy === ly && ctx.scanSerial === ctx.lineSerial) {
      // Mode-2 scan snapshot: already has the OAM DMA conflict rules applied.
      for (const s of ctx.scanSprites) objects.push({ idx: s.idx, x: s.x, y: s.y - 16 });
    } else {
      for (let i = 0; i < 40 && objects.length < 10; i++) {
        const y = oam[i * 4] - 16;
        const tall = (sample(lcdcWrites, ly, i * 2, lcdcLineStart) & LCDC_OBJ_SIZE) !== 0;
        if (ly >= y && ly < y + (tall ? 16 : 8)) objects.push({ idx: i, x: oam[i * 4 + 1], y });
      }
    }
    objects.sort((a, b) => b.x - a.x || b.idx - a.idx);
  }
  let objectsLeft = objects.length;

  // --- fetcher and window state ---
  let pos = -16; // position in line, SameBoy position_in_line
  let lcdX = 0;
  let dots = 9; // dots since the end of mode 2; first tile fetch at dot 89
  let windowY = u8(ctx.window_y);
  let windowTileX = ctx.window_tile_x;
  let wxTriggered = ctx.wx_triggered; // set at line start only by WX=166 carryover
  let windowActivated = false;
  let windowBeingFetched = false;
  let suppressPixelInsertion = false;
  let insertBgPixel = false;
  let fractionalScroll = false;
  let duringObjectFetch = false;

  let state: Fetch = Fetch.TileT1;
  let tileMapAddr = 0;
  let tile = 0;
  let tileAttr = 0;
  let tileSel = false;
  let tileDataAddr = 0;
  let dataLow = 0;
  let dataHigh = 0;

  let tileSelGlitch = false;
  let tileSelGlitchTimer = 0;
  let prevTileSel = (lcdcLineStart & LCDC_TILE_SEL) !== 0;
  let glitchData = 0;
  let cgbWxGlitch = false;

  bgFifo.clear();
  objFifo.clear();
  bgFifo.pushRow(0, 0, 0, false, false);

  const updateWxGlitch = (dot: number): void => {
    if (!isCgb) return;
    if (!wxTriggered || (lcdcAt(dot) & LCDC_WIN_EN) === 0) {
      cgbWxGlitch = false;
      return;
    }
    const wx = wxAt(dot);
    if (wx === 0) cgbWxGlitch = u8(pos + 16) <= 8 || (pos === -7 && fractionalScroll);
    else cgbWxGlitch = u8(pos + 7 + (windowBeingFetched ? 1 : 0)) === wx;
  };

  const tileRowAddr = (dot: number, inclusive: boolean): number => {
    const y = wxTriggered ? windowY : u8(ly + scyAt(dot, inclusive));
    let addr = tileSel ? tile * 16 : 0x1000 + i8(tile) * 16;
    if (isCgb && tileAttr & ATTR_BANK) addr += 0x2000;
    const row = isCgb && tileAttr & ATTR_FLIP_Y ? (y & 7) ^ 7 : y & 7;
    return addr + row * 2;
  };

  /** CGB TILE_SEL write glitch: the byte the fetcher sees instead of VRAM, or -1. */
  const glitchedByte = (): number => {
    if (!tileSelGlitch) return -1;
    if (!tileSel) return glitchData;
    return tile & 0x80 ? -1 : tile;
  };

  /** Advance the BG/window fetcher by one dot (SameBoy advance_fetcher_state_machine). */
  const stepFetcher = (): void => {
    const dot = 80 + dots;
    switch (state) {
      case Fetch.TileT1: {
        updateWxGlitch(dot);
        // WIN_EN is read live here: with the window off this tile is BG.
        if (wxTriggered && !winEnAt(dot + 1)) {
          wxTriggered = false;
          windowBeingFetched = false;
        }
        const lcdc = lcdcAt(dot);
        let map: number;
        let x: number;
        let y: number;
        if (wxTriggered) {
          map = lcdc & LCDC_WIN_MAP ? 0x1c00 : 0x1800;
          x = windowTileX;
          y = windowY;
        } else {
          map = lcdc & LCDC_BG_MAP ? 0x1c00 : 0x1800;
          const scx = scxAt(dot);
          x = u8(pos + 16) < 8
            ? scx >> 3
            : u8(scx + pos + 8 - (isCgb && !duringObjectFetch ? 1 : 0)) >> 3;
          y = u8(ly + scyAt(dot, !isCgb));
        }
        tileMapAddr = map + x + (y >> 3) * 32;
        state = Fetch.TileT2;
        break;
      }
      case Fetch.TileT2:
        if (!cgbWxGlitch) {
          tile = vramRead(tileMapAddr);
          if (isCgb) tileAttr = vramRead(tileMapAddr + 0x2000);
        }
        state = Fetch.LowT1;
        break;
      case Fetch.LowT1:
        updateWxGlitch(dot);
        tileSel = (lcdcAt(dot) & LCDC_TILE_SEL) !== 0;
        tileDataAddr = tileRowAddr(dot, !isCgb);
        state = Fetch.LowT2;
        break;
      case Fetch.LowT2: {
        if (cgbWxGlitch) {
          dataLow = dataHigh;
        } else {
          const glitched = glitchedByte();
          const byte = vramRead(tileDataAddr);
          if (tileSelGlitch && tileSel) glitchData = byte;
          dataLow = glitched >= 0 ? glitched : byte;
        }
        state = Fetch.HighT1;
        break;
      }
      case Fetch.HighT1:
        updateWxGlitch(dot);
        tileSel = (lcdcAt(dot) & LCDC_TILE_SEL) !== 0;
        tileDataAddr = tileRowAddr(dot, true) + 1;
        state = Fetch.HighT2;
        break;
      case Fetch.HighT2:
        if (cgbWxGlitch) {
          dataHigh = dataLow;
        } else {
          const glitched = glitchedByte();
          const byte = vramRead(tileDataAddr);
          if (glitched < 0 || tileSel) glitchData = byte;
          dataHigh = glitched >= 0 ? glitched : byte;
        }
        if (wxTriggered) windowTileX = (windowTileX + 1) & 31;
        state = Fetch.Push;
        break;
      case Fetch.Push:
        break;
    }
    if (state === Fetch.Push && bgFifo.size === 0) {
      bgFifo.pushRow(
        dataLow,
        dataHigh,
        tileAttr & 7,
        (tileAttr & ATTR_PRIORITY) !== 0,
        (tileAttr & ATTR_FLIP_X) !== 0,
      );
      tileSelGlitch = false;
      cgbWxGlitch = false;
      state = Fetch.TileT1;
    }
  };

  // --- window activation ---
  const checkWindow = (dot: number): void => {
    if (!wxTriggered && !ctx.wyTriggered) return;
    const winEn = winEnAt(dot);
    const wx = wxAt(dot);
    if (!winEn && wxTriggered && windowBeingFetched) suppressPixelInsertion = true;

    if (!wxTriggered && ctx.wyTriggered && winEn) {
      let activate = false;
      if (wx === 0) {
        const fine = scxAt(dot) & 7;
        activate = pos === -7 || (pos === -16 && fine !== 0) || (pos >= -15 && pos <= -8);
      } else if (wx < 166 + (isCgb ? 1 : 0)) {
        if (wx === u8(pos + 7)) {
          activate = true;
        } else if (!isCgb && wx === u8(pos + 6) && !wxJustChanged(dot)) {
          // DMG late trigger: the window starts one pixel late and LCD output
          // slips back by one, unless activation was held off by WIN_EN and
          // this is the first dot it is on.
          activate = true;
          if (winEnAt(dot - 1) && lcdX > 0) lcdX--;
        }
      }
      if (activate) {
        windowY = u8(windowY + 1);
        windowTileX = 0;
        bgFifo.clear();
        if (!isCgb && wx === 0 && (scxAt(dot) & 7) !== 0) dots++;
        wxTriggered = true;
        windowActivated = true;
        windowBeingFetched = true;
        state = Fetch.TileT1;
      } else if (!isCgb && wx === 166 && wx === u8(pos + 7)) {
        windowY = u8(windowY + 1);
      }
    }

    // WX matching at a tile boundary inserts a blank pixel: with the window
    // already active, or on DMG with WY triggered but WIN_EN off.
    if (wx === u8(pos + 7) && state === Fetch.TileT1 && bgFifo.size === 8) {
      if (wxTriggered) {
        if (!windowBeingFetched && (!isCgb || wx === 0)) insertBgPixel = true;
      } else if (!isCgb && ctx.wyTriggered && !winEn && !suppressPixelInsertion && !windowActivated) {
        insertBgPixel = true;
      }
    }
  };
  // A WX write suppresses the DMG late trigger on its own dot and the next.
  const wxJustChanged = (dot: number): boolean =>
    ctx.wxWrites.some((w) => w.ly === ly && (w.dot === dot + 1 || w.dot === dot));

  // --- object fetch ---
  // DMG aborts an object fetch when OBJ_EN is cleared during it.
  const objFetchAborted = (): boolean => {
    if (isCgb) return false;
    const d = 80 + dots + phase;
    for (let i = lcdcWrites.length - 1; i >= 0; i--) {
      const w = lcdcWrites[i];
      if (w.ly === ly && w.dot === d && !(w.val & LCDC_OBJ_EN) && previousLcdc(i) & LCDC_OBJ_EN) return true;
    }
    return false;
  };
  // OBJ_SIZE is read live for each of the two data bytes, so a write between
  // them mixes rows. Like pixel output, this read is not delayed by the blob
  // revision's extra stall dot.
  const objectRowAddr = (tileIdx: number, flags: number, y: number): number => {
    const tall = (lcdcAt(80 + dots + (isCgb ? 0 : 1 - fetchedObjs)) & LCDC_OBJ_SIZE) !== 0;
    const mask = tall ? 15 : 7;
    let row = (ly - y) & mask;
    if (flags & ATTR_FLIP_Y) row ^= mask;
    let addr = (tall ? tileIdx & 0xfe : tileIdx) * 16 + row * 2;
    if (isCgb && flags & ATTR_BANK) addr += 0x2000;
    return addr;
  };
  /** Fetch one object into the OBJ FIFO. Returns false if it was aborted. */
  const fetchObject = (obj: { idx: number; y: number }): boolean => {
    // Wait for the BG fetcher to reach its last step with pixels queued.
    while (state < Fetch.HighT2 || bgFifo.size === 0) {
      if (objFetchAborted()) return false;
      stepFetcher();
      dots++;
    }
    if (objFetchAborted()) return false;
    stepFetcher();
    dots++;
    if (objFetchAborted()) return false;
    stepFetcher();
    dots += 2;

    let tileIdx = oam[obj.idx * 4 + 2];
    let flags = oam[obj.idx * 4 + 3];
    // During OAM DMA the read returns the bytes at the DMA destination.
    const now = ctx.lineStartAbs + 80 + dots;
    for (let i = ctx.dmaLog.length - 1; i >= 0; i--) {
      const elapsed = now - ctx.dmaLog[i].startAbs;
      if (elapsed < 0 || elapsed >= 162 * 4) continue;
      const dest = (elapsed >> 2) - 1;
      if (dest > 0 && dest < 0xa0) {
        tileIdx = oam[dest & ~1];
        flags = oam[dest | 1];
      }
      break;
    }
    // The fetch leaves the tile byte on the bus the next OAM scan may reuse.
    ctx.mode2YBus = tileIdx;

    const low = vramRead(objectRowAddr(tileIdx, flags, obj.y));
    dots += 2;
    const high = vramRead(objectRowAddr(tileIdx, flags, obj.y) + 1);
    dots += isCgb ? 1 : 2; // DMG blob: one dot longer than DMG-B and CGB
    glitchData = high;
    objFifo.overlayRow(
      low,
      high,
      isCgb ? flags & 7 : (flags >> 4) & 1,
      (flags & ATTR_PRIORITY) !== 0,
      isCgb ? obj.idx : 0,
      (flags & ATTR_FLIP_X) !== 0,
    );
    return true;
  };
  const fetchObjects = (): void => {
    const matchX = pos + 8 < 0 || pos + 8 > 167 ? 0 : pos + 8;
    while (objectsLeft > 0 && objects[objectsLeft - 1].x < matchX) objectsLeft--;
    duringObjectFetch = true;
    while (objectsLeft > 0 && objects[objectsLeft - 1].x === matchX && (isCgb || objEnAt(80 + dots))) {
      const completed = fetchObject(objects[objectsLeft - 1]);
      fetchedObjs++; // an aborted fetch still consumed its stall
      objectsLeft--;
      if (!completed) {
        while (objectsLeft > 0 && objects[objectsLeft - 1].x === matchX) objectsLeft--;
        break;
      }
    }
    duringObjectFetch = false;
  };

  // --- pixel pop and mix (SameBoy render_pixel_if_possible) ---
  const renderPixel = (): void => {
    const dot = 80 + dots;
    // An object at X=0 still waiting to be fetched holds back output.
    if (objectsLeft > 0 && objects[objectsLeft - 1].x === 0 && (isCgb || objEnAt(dot))) return;
    if (bgFifo.size === 0) return;
    const inserted = insertBgPixel;
    const bg = inserted ? null : bgFifo.pop();
    const obj = objFifo.size > 0 ? objFifo.pop() : null;

    if (u8(pos + 16) < 8) {
      const fine = scxFineAt(dot);
      if ((pos & 7) === fine) pos = -8;
      else if (windowBeingFetched && (pos & 7) === 6 && fine === 7) pos = -8;
      else if (pos === -9) {
        pos = -16;
        return;
      } else fractionalScroll = true;
    }
    windowBeingFetched = false;
    insertBgPixel = false;
    if (pos < 0) {
      pos++;
      return;
    }

    const bgColor = bg && bgEnAt(dot) ? bg.pixel : 0;
    let useObj = false;
    if (obj && obj.pixel !== 0 && objEnAt(dot)) {
      // CGB: clearing LCDC bit 0 puts objects above everything.
      const behind = isCgb
        ? (lcdcAt(dot) & LCDC_BG_EN) !== 0 && (obj.bgPri || (bg !== null && bg.bgPri))
        : obj.bgPri;
      useObj = !(behind && bgColor !== 0);
    }
    if (useObj) writePixel(lcdX, true, obj!.pal, obj!.pixel, dot);
    else writePixel(lcdX, false, bg ? bg.pal : 0, bgColor, dot);
    pos++;
    lcdX++;
  };

  // The bound only guards against a line that can never finish because SCX is
  // rewritten forever; a normal line takes under 300 iterations.
  for (let guard = 0; lcdX < 160 && pos < 160 && guard < 16000; guard++) {
    const dot = 80 + dots;
    if (isCgb) {
      // TILE_SEL glitch pulse: 1->0 in single speed, any edge in double speed.
      const cur = (lcdcAt(dot) & LCDC_TILE_SEL) !== 0;
      if (cur !== prevTileSel) {
        if (ctx.cgbDoubleSpeed) tileSelGlitchTimer = 2;
        else if (prevTileSel) tileSelGlitchTimer = 1;
        prevTileSel = cur;
      }
      if (tileSelGlitchTimer > 0) {
        tileSelGlitch = true;
        tileSelGlitchTimer--;
      }
    }
    checkWindow(dot);
    fetchObjects();
    renderPixel();
    stepFetcher();
    dots++;
  }

  // --- window state carried to the next line ---
  const endDot = 80 + dots;
  ctx.window_y = windowY;
  ctx.window_tile_x = windowTileX;
  ctx.wx_triggered = false;
  if (ly === 143) {
    ctx.window_y = 0xff;
    ctx.window_tile_x = 0;
  } else if (!isCgb && ctx.wyTriggered && winEnAt(endDot) && wxAt(endDot) === 166) {
    // DMG: WX=166 leaves the window triggered for the start of the next line.
    ctx.wx_triggered = true;
    ctx.window_tile_x = 1;
    ctx.window_y = u8(windowY + 1);
  }
}
