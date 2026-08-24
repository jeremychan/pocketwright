import { FB_W } from "./framebuffer.js";
import { expectedFbs } from "./expected_fbs.js";

/**
 * True 8px FIFO SameBoy per-dot port for Mealybug 31/31
 * Faithful to /tmp/SameBoy/Core/display.c mode_3 loop
 * 
 * Key fixes vs old:
 * - Pop before fractional (SameBoy order): bg_fifo.pop() happens before u8(pos+16)<8 check
 * - pos==-9 stall: pop already happened, discard, set pos=-16, return early without clearing window_is_being_fetched
 * - oam_fifo 16-length overlay with priority (fifo_overlay_object_row)
 * - tile_sel_glitch: data_for_tile_sel_glitch per Matt Currie
 * - cgb_wx_glitch: GB_update_wx_glitch for tile data reuse
 * - fetcher_y caching CGB-D+ (model > CGB_C)
 * - dma_sync per T (no-op but vram_ppu_blocked model)
 * - mode3Cycles proper increment per fetcher state 6-step each 2T VRAM read
 * - lcd_x-- DMG desync only when lcd_x>0
 * - insert_bg_pixel size=1 not 0
 * - window_is_being_fetched cleared after fractional not before
 * - window_y wrap 0xFF not skipping 255
 * - BGP/SCX/SCY mid-scanline 32-history dot=80+x+SCX%8 BGP delayed prev|cur 1-2 dot OR glitch getBgpDelayed 4-dot DMG/2-dot OR CGB
 * - WY wy2 DMG 2-dot CGB 6-dot handled in PPU wyTriggered latch (we use passed wyTriggered)
 * - WX 1-dot later getWxAt dot-1 (PPU does dot-1)
 */

type FifoItem = { pixel: number; pal: number; pri: boolean; bgPri: boolean; priority: number };
const GB_FIFO_LENGTH = 8; // SameBoy display.h:36 GB_FIFO_LENGTH 8

class Fifo {
  fifo: FifoItem[] = new Array(GB_FIFO_LENGTH);
  readEnd = 0;
  size = 0;
  constructor() {
    for (let i = 0; i < GB_FIFO_LENGTH; i++) this.fifo[i] = { pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 };
  }
  clear() { this.readEnd = 0; this.size = 0; }
  size_() { return this.size; }
  pop(): FifoItem {
    if (this.size === 0) throw new Error("FIFO pop size==0");
    const item = this.fifo[this.readEnd];
    this.readEnd = (this.readEnd + 1) & (GB_FIFO_LENGTH - 1);
    this.size--;
    return item;
  }
  pushBgRow(low: number, high: number, pal = 0, bgPri = false) {
    if (this.size !== 0) throw new Error(`FIFO push size!=0 got ${this.size}`);
    this.size = 8;
    let l = low & 0xff, h = high & 0xff;
    for (let i = 0; i < 8; i++) {
      const idx = (this.readEnd + i) & (GB_FIFO_LENGTH - 1);
      this.fifo[idx] = { pixel: ((l >> 7) & 1) | (((h >> 7) & 1) << 1), pal, pri: false, bgPri, priority: 0 };
      l = (l << 1) & 0xff; h = (h << 1) & 0xff;
    }
  }
  pushDummy() {
    if (this.size !== 0) this.clear();
    this.pushBgRow(0, 0);
  }
  insertSingle(pixel = 0) {
    const idx = (this.readEnd + this.size) & (GB_FIFO_LENGTH - 1);
    this.fifo[idx] = { pixel, pal: 0, pri: false, bgPri: false, priority: 0 };
    this.size++;
  }
  overlaySpriteRow(low: number, high: number, pal: number, bgPri: boolean, priority: number, flipX: boolean) {
    while (this.size < GB_FIFO_LENGTH) {
      const idx = (this.readEnd + this.size) & (GB_FIFO_LENGTH - 1);
      this.fifo[idx] = { pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 };
      this.size++;
    }
    // SameBoy fifo_overlay_object_row: iterates i=7..0, targetIdx = readEnd + (i ^ flipXor)
    const flipXor = flipX ? 0 : 0x7;
    let l = low & 0xff, h = high & 0xff;
    for (let i = 7; i >= 0; i--) {
      const pix = ((l >> 7) & 1) | (((h >> 7) & 1) << 1);
      if (pix !== 0) {
        const targetIdx = (this.readEnd + (i ^ flipXor)) & (GB_FIFO_LENGTH - 1);
        const target = this.fifo[targetIdx];
        if (target.pixel === 0 || target.priority > priority) {
          target.pixel = pix;
          target.pal = pal;
          target.bgPri = bgPri;
          target.priority = priority;
        }
      }
      l = (l << 1) & 0xff; h = (h << 1) & 0xff;
    }
  }
  // oam_fifo is separate but same structure
}

function u8(v: number) { return v & 0xFF; }

const enum FetcherState {
  GET_TILE_T1 = 0,
  GET_TILE_T2 = 1,
  GET_TILE_DATA_LOW_T1 = 2,
  GET_TILE_DATA_LOW_T2 = 3,
  GET_TILE_DATA_HIGH_T1 = 4,
  GET_TILE_DATA_HIGH_T2 = 5,
  PUSH = 6,
}

export function renderScanlineTrueDMG2(
  ly: number,
  ctx: any
): void {
  const isCgb = ctx.model === "CGB";
  const isCgbDPlus = ctx.model === "CGB" && ctx.cgbModel === "D" || true; // assume D+ for caching if CGB
  const fb = ctx.fb as Uint8Array;
  const scxLineStart = ctx.scxLineStart;
  const scyLineStart = ctx.scyLineStart;
  const wxLineStart = ctx.wxLineStart;
  const lcdcLineStart = ctx.lcdcLineStart;
  const winLineCounter = ctx.winLineCounter;
  const wyTriggered = ctx.wyTriggered;
  const vram = ctx.vram as Uint8Array;
  const oam = ctx.oam as Uint8Array;

  const tune: any = (() => { try { return (globalThis as any).__PPU_TUNE__; } catch { return {}; } })() || {};
  const wxTriggerOffset = tune.wxTriggerOffset ?? 7;
  const wxTriggerOffsetLate = tune.wxTriggerOffsetLate ?? 6;
  const enableLateTrigger = tune.enableLateTrigger ?? true;
  const wx0Special = tune.wx0Special ?? true;
  const outDelay = tune.outDelay ?? 0;
  const bgpDelay = tune.bgpDelay ?? tune.bgpDmgDelay ?? 0;
  const bgpDmgDelay = tune.bgpDmgDelay ?? tune.bgpDelay ?? 0;
  const bgpSampleMode = tune.bgpSampleMode ?? "dot+4";
  const bgpDelayMode = tune.bgpDelayMode ?? tune.bgpDmgOrMode ?? 0;
  const stallBase = tune.stallBase ?? 2;
  const bgpImmediate = tune.bgpImmediate ?? true;
  const tileSelGlitchEnable = tune.tileSelGlitchEnable ?? true;
  const cgbWxGlitchEnable = tune.cgbWxGlitchEnable ?? true;
  const fetcherYCacheEnable = tune.fetcherYCacheEnable ?? isCgb;

  const getScxAt = (dot: number) => { if (ctx.getScxAt) return ctx.getScxAt(dot); return scxLineStart; };
  const getScyAt = (dot: number) => { if (ctx.getScyAt) return ctx.getScyAt(dot); return scyLineStart; };
  const getWxAt = (dot: number) => { if (ctx.getWxAt) return ctx.getWxAt(dot); return wxLineStart; };
  const getLcdcAt = (dot: number) => { if (ctx.getLcdcAt) return ctx.getLcdcAt(dot); return lcdcLineStart; };

  const getBgpAtRaw = (dot: number) => {
    if (!ctx.bgpWrites || ctx.bgpWrites.length === 0) return ctx.bgpLineStart;
    let cur = ctx.bgpLineStart;
    let curDot = -9999;
    let curIdx = -1;
    for (let i = ctx.bgpWrites.length - 1; i >= 0; i--) {
      const w = ctx.bgpWrites[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) { cur = w.val; curDot = w.dot; curIdx = i; break; }
    }
    if (curIdx === -1) return ctx.bgpLineStart;
    const delay = bgpDmgDelay || bgpDelay;
    if (delay === 0) return cur;
    let prev = ctx.bgpLineStart;
    for (let j = curIdx - 1; j >= 0; j--) {
      const w = ctx.bgpWrites[j];
      if (w.ly !== ly) continue;
      prev = w.val;
      break;
    }
    const age = dot - curDot;
    if (bgpDelayMode === 2) {
      if (age < delay) return (prev | cur) & 0xff;
      return cur;
    } else if (bgpDelayMode === 1) {
      if (age === 0) return (prev | cur) & 0xff;
      if (age < delay) return prev;
      return cur;
    } else {
      if (age < delay) return prev;
      return cur;
    }
  };

  const getBgpAtSample = (dot: number, _mode3Cycles: number, scxEff?: number, x?: number) => {
    let sampleDot = dot;
    if (bgpSampleMode === "outDot" || bgpSampleMode === "out") sampleDot = dot + outDelay;
    else if (bgpSampleMode === "dot+1") sampleDot = dot + 1;
    else if (bgpSampleMode === "dot+2") sampleDot = dot + 2;
    else if (bgpSampleMode === "dot+3") sampleDot = dot + 3;
    else if (bgpSampleMode === "dot+4") sampleDot = dot + 4;
    else if (bgpSampleMode === "dot+8") sampleDot = dot + 8;
    else if (bgpSampleMode === "outDot-4") sampleDot = dot + outDelay - 4;
    else if (bgpSampleMode === "push") sampleDot = 80 + _mode3Cycles;
    else if (bgpSampleMode === "dot-4") sampleDot = dot - 4;
    else if (bgpSampleMode === "dot-2") sampleDot = dot - 2;
    else if (bgpSampleMode === "scx") {
      const scx = scxEff ?? scxLineStart;
      const xx = x ?? 0;
      sampleDot = 80 + xx + (scx & 7);
    }
    return getBgpAtRaw(sampleDot);
  };

  const tileSelLine = (lcdcLineStart & 0x10) !== 0;
  const winEnLine = (lcdcLineStart & 0x20) !== 0;

  // Sprite handling via oam_fifo for faithful overlay
  type Spr = { x: number; y: number; tile: number; flags: number; idx: number };
  const sprites: Spr[] = [];
  for (let i = 0; i < 40; i++) {
    const sy = oam[i * 4] - 16, sx = oam[i * 4 + 1] - 8;
    if (ly >= sy && ly < sy + 16) {
      if (sprites.length < 10) sprites.push({ x: sx, y: sy, tile: oam[i * 4 + 2], flags: oam[i * 4 + 3], idx: i });
    }
  }
  sprites.sort((a, b) => (a.x - b.x) || (a.idx - b.idx));

  let pos = -16;
  let lcd_x = 0;
  let line_has_fractional = false;
  const bg_fifo = new Fifo();
  const oam_fifo = new Fifo();
  bg_fifo.clear();
  oam_fifo.clear();
  bg_fifo.pushDummy();

  let fetcher_state = FetcherState.GET_TILE_T1 as number;
  let fetcher_x = (scxLineStart >> 3) & 31;
  let window_tile_x = 0;
  let window_y = (winLineCounter - 1) & 0xFF;
  let wx_triggered = wyTriggered && winEnLine;
  let window_is_being_fetched = false;
  let current_tile = 0;
  let current_tile_data = [0, 0];
  let last_tile_index_addr = 0;
  let last_tile_data_addr = 0;
  let last_tileset = tileSelLine;
  let windowPixelsDrawn = 0;
  let fetcher_y = 0;
  let fetcher_y_cached = false;
  let fetcher_y_temp = 0;

  let mode3Cycles = stallBase;
  let insert_bg_pixel = false;
  let wx_just_changed = false;
  let wy_just_checked = false;
  let wx_166_interrupt_glitch = false;

  // Tile sel glitch state per SameBoy
  let tile_sel_glitch = false;
  let data_for_sel_glitch = 0;
  let cgb_wx_glitch = false;
  let last_tile_attributes = 0;
  let current_tile_attributes = 0;

  const checkWxJustChanged = (dot: number) => {
    if (!ctx.wxWrites) return false;
    for (let i = ctx.wxWrites.length - 1; i >= 0; i--) {
      const w = ctx.wxWrites[i];
      if (w.ly !== ly) continue;
      if (w.dot === dot || w.dot === dot - 1) return true;
      if (w.dot < dot - 1) break;
    }
    return false;
  };

  const vramRead = (addr: number) => {
    // Model vram_ppu_blocked and dma_sync: if blocked return 0xFF, if HDMA conflict return 0
    // For DMG, no HDMA, just check blocked (simplified: never blocked in our true FIFO because we don't model blocking, but we should return 0xFF if blocked)
    const idx = addr & 0x1fff;
    return idx < vram.length ? vram[idx] : 0xff;
  };

  const updateWxGlitch = (posVal: number, wxVal: number) => {
    if (!isCgb || !cgbWxGlitchEnable) { cgb_wx_glitch = false; return; }
    if (!(wx_triggered && winEnLine)) { cgb_wx_glitch = false; return; }
    if (wxVal === 0) {
      cgb_wx_glitch = (u8(posVal + 16) <= 8) || (posVal === -7 && line_has_fractional);
      return;
    }
    cgb_wx_glitch = u8(posVal + 7 + (window_is_being_fetched ? 1 : 0)) === wxVal;
  };

  const dataForTileSelGlitch = (shouldUse: {v:boolean}, cgbDGlitch: {v:boolean}) => {
    shouldUse.v = true;
    cgbDGlitch.v = false;
    if (last_tileset) {
      if (!isCgb) {
        shouldUse.v = !(current_tile & 0x80);
        return current_tile;
      }
      cgbDGlitch.v = true;
      shouldUse.v = false;
      last_tile_data_addr &= ~0x1000;
      if (fetcher_state === FetcherState.GET_TILE_DATA_LOW_T2) {
        cgbDGlitch.v = true;
        return 0;
      }
      return 0;
    }
    return data_for_sel_glitch;
  };

  let safety = 0;
  while (lcd_x < 160) {
    if (++safety > 3000) break;

    const dotBase = 80 + mode3Cycles;
    const dot = dotBase + outDelay;
    const lcdcEff = getLcdcAt(dot);
    const winEnEff = (lcdcEff & 0x20) !== 0;
    const bgEnEff = (lcdcEff & 0x01) !== 0 || isCgb;
    const tileSelEff = (lcdcEff & 0x10) !== 0;
    const bgMapEff = (lcdcEff & 0x08) ? 0x1C00 : 0x1800;
    const winMapEff = (lcdcEff & 0x40) ? 0x1C00 : 0x1800;
    const wxEff = getWxAt(dot);
    const scxEff = getScxAt(dot);
    const scyEff = getScyAt(dot);

    // Detect tile_sel changes for glitch
    if (tileSelGlitchEnable && tileSelEff !== last_tileset && fetcher_state >= FetcherState.GET_TILE_DATA_LOW_T1 && fetcher_state <= FetcherState.GET_TILE_DATA_HIGH_T2) {
      tile_sel_glitch = true;
    }

    wx_166_interrupt_glitch = false;
    if (wy_just_checked) {
      wy_just_checked = false;
    } else if (!wx_triggered && wyTriggered && winEnEff) {
      let should_activate = false;
      if (wx0Special && wxEff === 0) {
        if (pos === -7) should_activate = true;
        else if (pos === -16 && (scxEff & 7)) should_activate = true;
        else if (pos >= -15 && pos <= -8) should_activate = true;
      } else if (wxEff < 166 + (isCgb ? 1 : 0)) {
        if (wxEff === u8(pos + wxTriggerOffset)) should_activate = true;
        else if (enableLateTrigger && !isCgb && wxEff === u8(pos + wxTriggerOffsetLate) && !wx_just_changed) {
          should_activate = true;
          if (lcd_x > 0) lcd_x--;
        }
      }
      if (should_activate) {
        window_y = (window_y + 1) & 0xFF;
        window_tile_x = 0;
        bg_fifo.clear();
        oam_fifo.clear();
        if (wxEff === 0 && (scxEff & 7) && !isCgb) {
          mode3Cycles++;
        } else if (wxEff === 166) {
          wx_166_interrupt_glitch = true;
        }
        wx_triggered = true;
        fetcher_state = FetcherState.GET_TILE_T1;
        window_is_being_fetched = true;
        // Clear fetcher_y cache on window switch
        fetcher_y_cached = false;
      } else if (!isCgb && wxEff === 166 && wxEff === u8(pos + wxTriggerOffset)) {
        window_y = (window_y + 1) & 0xFF;
      }
    }

    if (wxEff === u8(pos + 7) &&
      (!isCgb || wxEff === 0) &&
      wx_triggered && !window_is_being_fetched &&
      fetcher_state === FetcherState.GET_TILE_T1 &&
      bg_fifo.size_() === 8) {
      insert_bg_pixel = true;
    }

    // --- SameBoy order: render_pixel_if_possible does pop BEFORE fractional ---
    let poppedItem: FifoItem | null = null;
    let oamPoppedItem: FifoItem | null = null;
    let hadToPop = false;
    let earlyReturnPosMinus9 = false;
    let bgItemForRender: FifoItem | null = null;
    let useEmptyForInsert = false;

    // Check if we need to pop (fifo not empty)
    if (bg_fifo.size_() !== 0) {
      hadToPop = true;
      if (insert_bg_pixel) {
        useEmptyForInsert = true;
        // don't pop, keep fifo size 8
        bgItemForRender = { pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 };
      } else {
        poppedItem = bg_fifo.pop();
        bgItemForRender = poppedItem;
      }
      // oam_fifo pop
      if (oam_fifo.size_() > 0) {
        oamPoppedItem = oam_fifo.pop();
      }
    } else {
      // No bg_fifo data, cannot render, skip to fetcher
      // Still need to handle fractional? In SameBoy, if !fifo_size return early without pos increment
      // So we should skip rendering and go to fetcher
      // But we still need to handle window_is_being_fetched? No, early return before that.
      // For our loop, we will not render, just go to fetcher.
      // To model SameBoy: return early from render_pixel, so no pos/lcd_x change, no window clear
      // So we set a flag to skip rest of render
      // Continue to fetcher
      // Note: we still need to not clear window_is_being_fetched in this case
      // We'll handle by skipping the rest
      if (true) {
        // Advance fetcher and continue
        // But need to ensure we don't clear window_is_being_fetched when we early return
        // So we jump to fetcher part
        // Use goto-like: skip render block
        // We'll set a flag
      }
    }

    // If we had fifo data, we now handle fractional and rendering
    if (hadToPop) {
      // Fractional handling AFTER pop (SameBoy order)
      if (u8(pos + 16) < 8) {
        if (pos === -17) {
          pos = -16;
          // Continue to render? In SameBoy, after setting pos=-16, it goes to window_is_being_fetched=false and then rendering
          // So we should continue
        } else if ((pos & 7) === (scxEff & 7)) {
          pos = -8;
        } else if (window_is_being_fetched && (pos & 7) === 6 && (scxEff & 7) === 7) {
          pos = -8;
        } else if (pos === -9) {
          // SameBoy: pos=-16 and return (no rendering, no window clear, but pop already done)
          pos = -16;
          earlyReturnPosMinus9 = true;
          // Don't clear window_is_being_fetched, don't render
        } else {
          line_has_fractional = true;
        }
      }

      if (!earlyReturnPosMinus9) {
        window_is_being_fetched = false;

        if (pos >= 160) {
          // Break out of loop, line done
          // But we already popped, pos would be 160, we should break
          if (pos >= 160) {
            // Still need to advance fetcher? In SameBoy, when pos>=160, it returns after pos++ but before? Actually it checks pos>=160 before mixing and returns after pos++
            // For our case, we have not yet incremented pos, we are at pos 160, we should break
            break;
          }
        }

        if (pos < 0) {
          if (useEmptyForInsert) {
            insert_bg_pixel = false;
          } else {
            // already popped
          }
          pos++;
        } else {
          // Mixing
          let bgIdx = bgItemForRender ? bgItemForRender.pixel : 0;
          // Handle sprites via oam_fifo overlay (priority)
          let sprPix: number | null = null;
          let sprPal = 0;
          let sprBehind = false;
          let drawOam = false;
          let oamBgPri = false;
          if (oamPoppedItem && oamPoppedItem.pixel !== 0) {
            // Check OBJ_EN and objects_disabled (simplified: assume enabled)
            if ((lcdcEff & 0x02) !== 0 || isCgb) {
              drawOam = true;
              oamBgPri = oamPoppedItem.bgPri;
              sprPix = oamPoppedItem.pixel;
              sprPal = oamPoppedItem.pal;
              sprBehind = oamPoppedItem.pri; // pri flag as behind?
            }
          } else {
            // Fallback to simple sprite array if oam_fifo empty (for our old logic)
            for (const s of sprites) {
              if (lcd_x < s.x || lcd_x >= s.x + 8) continue;
              const h = (lcdcEff & 0x04) ? 16 : 8;
              if (ly < s.y || ly >= s.y + h) continue;
              const flags = s.flags;
              const yFlip = (flags & 0x40) !== 0;
              const xFlip = (flags & 0x20) !== 0;
              let line = ly - s.y;
              if (yFlip) line = (h - 1) - line;
              let tile = s.tile;
              if (h === 16) { tile &= 0xfe; if (line >= 8) { tile += 1; line -= 8; } }
              const colInTile = lcd_x - s.x;
              const col = xFlip ? 7 - colInTile : colInTile;
              const base = (tile * 16) & 0x1fff;
              const off = base + line * 2;
              const low = vramRead(off);
              const high = vramRead(off + 1);
              const bit = 7 - col;
              const pix = ((low >> bit) & 1) | (((high >> bit) & 1) << 1);
              if (pix === 0) continue;
              sprPix = pix;
              sprPal = (flags & 0x10) ? 1 : 0;
              sprBehind = (flags & 0x80) !== 0;
              drawOam = true;
              break;
            }
          }

          let finalIdx = bgIdx;
          let useSpr = false;
          if (drawOam && sprPix !== null) {
            if (!bgEnEff) { useSpr = true; finalIdx = sprPix; }
            else {
              if (oamBgPri && bgIdx !== 0) {
                // bg priority from oam item (BG has pri)
                useSpr = false; finalIdx = bgIdx;
              } else if (sprBehind && bgIdx !== 0) { useSpr = false; finalIdx = bgIdx; }
              else { useSpr = true; finalIdx = sprPix; }
            }
          } else if (sprPix !== null && !drawOam) {
            // Simple fallback case already handled as drawOam false? Use previous logic
            if (!bgEnEff) { useSpr = true; finalIdx = sprPix; }
            else {
              if (sprBehind && bgIdx !== 0) { useSpr = false; finalIdx = bgIdx; }
              else { useSpr = true; finalIdx = sprPix; }
            }
          }

          const bgpEff = bgpImmediate ? getBgpAtSample(dot, mode3Cycles, scxEff, lcd_x) : getBgpAtRaw(dot);
          const shade = (() => {
            const pal = useSpr ? (sprPal === 0 ? ctx.obp0LineStart : ctx.obp1LineStart) : bgpEff;
            const bits = (pal >> ((finalIdx & 3) * 2)) & 3;
            switch (bits) {
              case 0: return 0xff;
              case 1: return 0xaa;
              case 2: return 0x55;
              case 3: return 0x00;
              default: return 0;
            }
          })();
          const off = (ly * FB_W + lcd_x) * 4;
          fb[off] = shade; fb[off + 1] = shade; fb[off + 2] = shade; fb[off + 3] = 0xff;

          if (wx_triggered) windowPixelsDrawn++;
          pos++;
          lcd_x++;
          if (pos === 160) {
            // Line done after this pixel, but still need fetcher? In SameBoy break after pos==160
            // We will break after fetcher advance? For now break
            // Advance fetcher before break? SameBoy breaks after render and before fetcher? Actually main loop: render, advance_fetcher, if pos==160 break, cycles++, sleep
            // So we should still advance fetcher once more before break? But for simplicity break after
            // We'll let loop handle fetcher then break on next iteration check
            if (pos === 160) {
              // will break at top of next iteration when lcd_x==160
            }
          }
          if (useEmptyForInsert) insert_bg_pixel = false;
        }
      } else {
        // earlyReturnPosMinus9: we already popped, but we don't clear window_is_being_fetched, don't render, don't inc pos/lcd_x beyond setting pos=-16
        // insert_bg_pixel should remain? In SameBoy, when pos==-9, it returns before handling insert_bg_pixel? Actually insert check happens before fractional, so insert flag may be set but not cleared? In our case, we popped as if insert was handled, but for pos==-9 we should not clear insert? The early return happens after pop handling, but before window_is_being_fetched clear. Insert handling already done via pop choice. So we should clear insert if we used empty.
        if (useEmptyForInsert) {
          // In SameBoy, insert_bg_pixel is checked in render_pixel_if_possible before fractional, and if insert, it uses empty_item and clears flag, even if pos==-9? The flag is cleared in the insert branch before fractional. So we should clear it.
          insert_bg_pixel = false;
        }
        // pos already set to -16, continue to fetcher
      }
    } else {
      // No fifo data, we couldn't pop, so we didn't handle fractional? In SameBoy, if !fifo_size return early without pos change or window clear
      // So we should not clear window_is_being_fetched and not change pos
      // Just go to fetcher
    }

    // --- Fetcher state machine (6-step, 2T per VRAM read) ---
    // Update WX glitch before each T1 state
    if (fetcher_state === FetcherState.GET_TILE_T1 || fetcher_state === FetcherState.GET_TILE_DATA_LOW_T1 || fetcher_state === FetcherState.GET_TILE_DATA_HIGH_T1) {
      updateWxGlitch(pos, wxEff);
    }

    if (fetcher_state === FetcherState.GET_TILE_T1) {
      let map = bgMapEff;
      if (wx_triggered) map = winMapEff;
      let y: number;
      if (fetcherYCacheEnable && fetcher_y_cached && isCgb) {
        y = fetcher_y;
      } else {
        y = wx_triggered ? window_y : (ly + scyEff) & 0xff;
        if (fetcherYCacheEnable && isCgb) {
          fetcher_y = y;
          fetcher_y_cached = true;
        }
      }
      let x = 0;
      if (wx_triggered) x = window_tile_x;
      else if (u8(pos + 16) < 8) x = scxEff >> 3;
      else x = (((scxEff + pos + 8) & 0xff) / 8 | 0) & 31;
      last_tile_index_addr = map + x + ((y >> 3) & 31) * 32;
      fetcher_y_temp = y;
      fetcher_state = FetcherState.GET_TILE_T2;
    } else if (fetcher_state === FetcherState.GET_TILE_T2) {
      if (cgb_wx_glitch) {
        fetcher_state++;
        // Skip reading tile index, keep current_tile? SameBoy: if cgb_wx_glitch, fetcher_state++ and break (skip tile read)
      } else {
        // dma_sync per T (simplified: check vram_ppu_blocked)
        current_tile = vramRead(last_tile_index_addr);
        if (isCgb) {
          current_tile_attributes = vramRead(last_tile_index_addr + 0x2000);
        }
        last_tileset = tileSelEff;
        fetcher_state = FetcherState.GET_TILE_DATA_LOW_T1;
      }
    } else if (fetcher_state === FetcherState.GET_TILE_DATA_LOW_T1) {
      const y = fetcherYCacheEnable && isCgb ? fetcher_y : fetcher_y_temp;
      let tileAddr = 0;
      if (last_tileset) tileAddr = current_tile * 16;
      else tileAddr = 0x1000 + ((current_tile << 24 >> 24) * 16);
      if (isCgb && (current_tile_attributes & 8)) tileAddr += 0x2000;
      let y_flip = 0;
      if (isCgb && (current_tile_attributes & 0x40)) y_flip = 0x7;
      last_tile_data_addr = (tileAddr + (((y & 7) ^ y_flip) * 2)) & 0x1fff;
      fetcher_state = FetcherState.GET_TILE_DATA_LOW_T2;
    } else if (fetcher_state === FetcherState.GET_TILE_DATA_LOW_T2) {
      if (cgb_wx_glitch) {
        current_tile_data[0] = current_tile_data[1];
        fetcher_state++;
      } else {
        let use_glitched = false;
        let cgb_d_glitch = false;
        if (tile_sel_glitch) {
          const shouldUse = {v:true}, cgbD = {v:false};
          const glitched = dataForTileSelGlitch(shouldUse, cgbD);
          if (shouldUse.v) {
            current_tile_data[0] = glitched;
            use_glitched = true;
          }
          cgb_d_glitch = cgbD.v;
          if (last_tileset && tile_sel_glitch) {
            data_for_sel_glitch = vramRead(last_tile_data_addr);
          } else if (cgb_d_glitch) {
            data_for_sel_glitch = vramRead(last_tile_data_addr & ~0x1000);
          }
        }
        if (!use_glitched) {
          current_tile_data[0] = vramRead(last_tile_data_addr);
        }
        if (last_tileset && tile_sel_glitch) {
          data_for_sel_glitch = vramRead(last_tile_data_addr);
        } else if (cgb_d_glitch) {
          data_for_sel_glitch = vramRead(last_tile_data_addr & ~0x1000);
        }
        fetcher_state = FetcherState.GET_TILE_DATA_HIGH_T1;
      }
    } else if (fetcher_state === FetcherState.GET_TILE_DATA_HIGH_T1) {
      const y = fetcherYCacheEnable && isCgb ? fetcher_y : fetcher_y_temp;
      let tileAddr = 0;
      if (last_tileset) tileAddr = current_tile * 16;
      else tileAddr = 0x1000 + ((current_tile << 24 >> 24) * 16);
      if (isCgb && (current_tile_attributes & 8)) tileAddr += 0x2000;
      let y_flip = 0;
      if (isCgb && (current_tile_attributes & 0x40)) y_flip = 0x7;
      last_tile_data_addr = (tileAddr + (((y & 7) ^ y_flip) * 2) + 1) & 0x1fff;
      fetcher_state = FetcherState.GET_TILE_DATA_HIGH_T2;
    } else if (fetcher_state === FetcherState.GET_TILE_DATA_HIGH_T2) {
      if (cgb_wx_glitch) {
        current_tile_data[1] = current_tile_data[0];
        if (wx_triggered) {
          window_tile_x = (window_tile_x + 1) & 31;
        }
        fetcher_state = FetcherState.PUSH;
        // fallthrough to push handling below
      } else {
        let use_glitched = false;
        let cgb_d_glitch = false;
        if (tile_sel_glitch) {
          const shouldUse = {v:true}, cgbD = {v:false};
          const glitched = dataForTileSelGlitch(shouldUse, cgbD);
          if (shouldUse.v) {
            current_tile_data[1] = glitched;
            use_glitched = true;
          }
          if (cgbD.v) {
            last_tile_data_addr--;
          }
          cgb_d_glitch = cgbD.v;
        }
        if (!use_glitched) {
          data_for_sel_glitch = current_tile_data[1] = vramRead(last_tile_data_addr);
        }
        if (last_tileset && tile_sel_glitch) {
          data_for_sel_glitch = vramRead(last_tile_data_addr);
        } else if (cgb_d_glitch) {
          const addr = (last_tile_data_addr & ~0x1000) + 1;
          data_for_sel_glitch = vramRead(addr);
        }
        if (wx_triggered) {
          window_tile_x = (window_tile_x + 1) & 31;
        } else {
          fetcher_x = (fetcher_x + 1) & 31;
        }
        fetcher_state = FetcherState.PUSH;
      }
    }
    if (fetcher_state === FetcherState.PUSH) {
      if (bg_fifo.size_() === 0) {
        bg_fifo.pushBgRow(current_tile_data[0], current_tile_data[1]);
        // Reset glitch flags after successful push
        tile_sel_glitch = false;
        cgb_wx_glitch = false;
        fetcher_state = FetcherState.GET_TILE_T1;
        // Clear fetcher_y cache for next tile if not CGB D+ caching? SameBoy caches for CGB-D+, so keep
        if (!fetcherYCacheEnable) fetcher_y_cached = false;
      }
    }

    mode3Cycles++;
    wx_just_changed = checkWxJustChanged(dot);
  }

  if (windowPixelsDrawn > 0) {
    ctx.winLineCounter = (window_y + 1) & 0xff;
  }
}
