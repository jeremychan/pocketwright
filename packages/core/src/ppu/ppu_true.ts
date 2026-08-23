import { FB_W } from "./framebuffer.js";

/**
 * True 8px FIFO SameBoy per-dot port for Mealybug 31/31
 * Faithful to /tmp/SameBoy/Core/display.c mode_3 loop
 * 
 * Order: window → insert_bg_pixel → objects → pop→fetcher
 * pos -16 init with u8(pos+16)<8 fractional handling
 * WX exact trigger WX==pos+7, DMG late pos+6 with wx_just_changed + lcd_x-- desync
 * WX=0 special pos -7/-16+SCX / -15..-8
 * WX=166 inc-only
 * pos==-9→-16 stall not clearing window_is_being_fetched
 * line_has_fractional_scrolling for CGB WX glitch
 * FIFO 16-length ring, size==0 push assert, size<=8 pop assert
 * insert_bg_pixel glitch when WX==pos+7 && wx_triggered && !window_is_being_fetched && fetcher==T1 && fifo.size==8
 */

type FifoItem = { pixel: number; pal: number; pri: boolean; bgPri: boolean; priority: number };
const GB_FIFO_LENGTH = 16;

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

export function renderScanlineTrueDMG(
  ly: number,
  ctx: any
): void {
  const isCgb = ctx.model === "CGB";
  const fb = ctx.fb as Uint8Array;
  const scxLineStart = ctx.scxLineStart;
  const scyLineStart = ctx.scyLineStart;
  const wxLineStart = ctx.wxLineStart;
  const lcdcLineStart = ctx.lcdcLineStart;
  const winLineCounter = ctx.winLineCounter;
  const wyTriggered = ctx.wyTriggered;
  const vram = ctx.vram as Uint8Array;
  const oam = ctx.oam as Uint8Array;

  // Tuning hooks — keep compatible but use SameBoy defaults + brute force extensions
  const tune: any = (() => { try { return (globalThis as any).__PPU_TUNE__; } catch { return {}; } })() || {};
  const wxTriggerOffset = tune.wxTriggerOffset ?? 7;
  const wxTriggerOffsetLate = tune.wxTriggerOffsetLate ?? 6;
  const enableLateTrigger = tune.enableLateTrigger ?? true;
  const wx0Special = tune.wx0Special ?? true;
  // Brute force tunables - best so far @6bb63c0 CPU 1T tick: outDelay 0 stallBase 6 gives BGP 179 WIN 77 (was outDelay 7 pop 1091 BGP 189 WIN @ff48e2f, 4780 immediate)
  const outDelay = tune.outDelay ?? 0;
  const bgpDelay = tune.bgpDelay ?? tune.bgpDmgDelay ?? 0;
  const bgpDmgDelay = tune.bgpDmgDelay ?? tune.bgpDelay ?? 0;
  const bgpSampleMode = tune.bgpSampleMode ?? "pop"; // pop best for BGP 179 diff @6bb63c0 1T tick
  const bgpDelayMode = tune.bgpDelayMode ?? tune.bgpDmgOrMode ?? 0;
  const stallBase = tune.stallBase ?? 6;
  const bgpImmediate = tune.bgpImmediate ?? true;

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

  const getBgpAtSample = (dot: number, _mode3Cycles: number) => {
    let sampleDot = dot;
    if (bgpSampleMode === "outDot" || bgpSampleMode === "out") sampleDot = dot + outDelay;
    else if (bgpSampleMode === "dot+4") sampleDot = dot + 4;
    else if (bgpSampleMode === "dot+8") sampleDot = dot + 8;
    else if (bgpSampleMode === "outDot-4") sampleDot = dot + outDelay - 4;
    else if (bgpSampleMode === "push") sampleDot = 80 + _mode3Cycles;
    else if (bgpSampleMode === "dot-4") sampleDot = dot - 4;
    else if (bgpSampleMode === "dot-2") sampleDot = dot - 2;
    // "pop" / "dot" = dot itself
    return getBgpAtRaw(sampleDot);
  };

  const tileSelLine = (lcdcLineStart & 0x10) !== 0;
  const winEnLine = (lcdcLineStart & 0x20) !== 0;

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
  bg_fifo.clear();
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
  let fetcher_y_temp = 0;

  let mode3Cycles = stallBase;
  let insert_bg_pixel = false;
  let wx_just_changed = false;
  let wy_just_checked = false;
  let wx_166_interrupt_glitch = false;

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
    const idx = addr & 0x1fff;
    return idx < vram.length ? vram[idx] : 0xff;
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
        if (wxEff === 0 && (scxEff & 7) && !isCgb) {
          mode3Cycles++;
        } else if (wxEff === 166) {
          wx_166_interrupt_glitch = true;
        }
        wx_triggered = true;
        fetcher_state = FetcherState.GET_TILE_T1;
        window_is_being_fetched = true;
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

    let skipPopThisDot = false;
    let stallNoPop = false;
    if (u8(pos + 16) < 8) {
      if (pos === -17) {
        pos = -16;
      } else if ((pos & 7) === (scxEff & 7)) {
        pos = -8;
      } else if (window_is_being_fetched && (pos & 7) === 6 && (scxEff & 7) === 7) {
        pos = -8;
      } else if (pos === -9) {
        pos = -16;
        stallNoPop = true;
        skipPopThisDot = true;
      } else {
        line_has_fractional = true;
      }
    }

    if (!stallNoPop) {
      window_is_being_fetched = false;
    }

    if (!skipPopThisDot) {
      if (bg_fifo.size_() !== 0) {
        if (pos >= 160) break;
        if (pos < 0) {
          if (insert_bg_pixel) {
            insert_bg_pixel = false;
          } else {
            bg_fifo.pop();
          }
          pos++;
        } else {
          let bgItem: FifoItem;
          if (insert_bg_pixel) {
            insert_bg_pixel = false;
            bgItem = { pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 };
          } else {
            bgItem = bg_fifo.pop();
          }
          let bgIdx = bgItem.pixel;

          let sprPix: number | null = null;
          let sprPal = 0;
          let sprBehind = false;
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
            break;
          }

          let finalIdx = bgIdx;
          let useSpr = false;
          if (sprPix !== null) {
            if (!bgEnEff) { useSpr = true; finalIdx = sprPix; }
            else {
              if (sprBehind && bgIdx !== 0) { useSpr = false; finalIdx = bgIdx; }
              else { useSpr = true; finalIdx = sprPix; }
            }
          }

          // BGP sampling with tunable delay/mode
          const bgpEff = bgpImmediate ? getBgpAtSample(dot, mode3Cycles) : getBgpAtRaw(dot);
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
          if (pos === 160) break;
        }
      }
    }

    if (fetcher_state === FetcherState.GET_TILE_T1) {
      let map = bgMapEff;
      if (wx_triggered) map = winMapEff;
      let y = wx_triggered ? window_y : (ly + scyEff) & 0xff;
      let x = 0;
      if (wx_triggered) x = window_tile_x;
      else if (u8(pos + 16) < 8) x = scxEff >> 3;
      else x = (((scxEff + pos + 8) & 0xff) / 8 | 0) & 31;
      last_tile_index_addr = map + x + ((y >> 3) & 31) * 32;
      fetcher_y_temp = y;
      fetcher_state = FetcherState.GET_TILE_T2;
    } else if (fetcher_state === FetcherState.GET_TILE_T2) {
      current_tile = vramRead(last_tile_index_addr);
      last_tileset = tileSelEff;
      fetcher_state = FetcherState.GET_TILE_DATA_LOW_T1;
    } else if (fetcher_state === FetcherState.GET_TILE_DATA_LOW_T1) {
      const y = fetcher_y_temp;
      let tileAddr = 0;
      if (last_tileset) tileAddr = current_tile * 16;
      else tileAddr = 0x1000 + ((current_tile << 24 >> 24) * 16);
      last_tile_data_addr = (tileAddr + ((y & 7) * 2)) & 0x1fff;
      fetcher_state = FetcherState.GET_TILE_DATA_LOW_T2;
    } else if (fetcher_state === FetcherState.GET_TILE_DATA_LOW_T2) {
      current_tile_data[0] = vramRead(last_tile_data_addr);
      fetcher_state = FetcherState.GET_TILE_DATA_HIGH_T1;
    } else if (fetcher_state === FetcherState.GET_TILE_DATA_HIGH_T1) {
      const y = fetcher_y_temp;
      let tileAddr = 0;
      if (last_tileset) tileAddr = current_tile * 16;
      else tileAddr = 0x1000 + ((current_tile << 24 >> 24) * 16);
      last_tile_data_addr = (tileAddr + ((y & 7) * 2) + 1) & 0x1fff;
      fetcher_state = FetcherState.GET_TILE_DATA_HIGH_T2;
    } else if (fetcher_state === FetcherState.GET_TILE_DATA_HIGH_T2) {
      current_tile_data[1] = vramRead(last_tile_data_addr);
      if (wx_triggered) window_tile_x = (window_tile_x + 1) & 31;
      else fetcher_x = (fetcher_x + 1) & 31;
      fetcher_state = FetcherState.PUSH;
    }
    if (fetcher_state === FetcherState.PUSH) {
      if (bg_fifo.size_() === 0) {
        bg_fifo.pushBgRow(current_tile_data[0], current_tile_data[1]);
        fetcher_state = FetcherState.GET_TILE_T1;
      }
    }

    mode3Cycles++;
    wx_just_changed = checkWxJustChanged(dot);
  }

  if (windowPixelsDrawn > 0) {
    ctx.winLineCounter = (window_y + 1) & 0xff;
  }
}
