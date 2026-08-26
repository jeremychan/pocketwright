// ppu_true2_new.ts - faithful SameBoy Mode-3 DMG implementation using shared fetcher
// Spec: SameBoy display.c 1830-2150 ordering, DMG fidelity priority, CGB fallback to DMG
import { FB_W } from "./framebuffer.js";
import { FS, type FetcherState, type BgFifo, advanceFetcherOneTCycle } from "./fetcher.js";

type Item = { pixel: number; pal: number; bgPri: boolean; pri: boolean; priority: number; bgPriority?: boolean };

function u8(v: number): number { return v & 0xff; }

// BG FIFO conforming exactly to shared fetcher's BgFifo interface
class BgFifoCompat implements BgFifo {
  fifo: Item[] = Array.from({ length: 8 }, () => ({ pixel: 0, pal: 0, bgPri: false, pri: false, priority: 0 }));
  readEnd = 0;
  private _size = 0;
  sizeProp = 0;
  size(): number { return this._size; }
  size_(): number { return this._size; }
  clear() { this.readEnd = 0; this._size = 0; this.sizeProp = 0; }
  pop(): Item {
    if (this._size <= 0) throw new Error("bg pop empty");
    const r = this.fifo[this.readEnd];
    this.readEnd = (this.readEnd + 1) & 7;
    this._size--;
    this.sizeProp = this._size;
    return r;
  }
  pushBgRow(low: number, high: number, pal = 0, bgPri = false, flipX = false): void {
    if (this._size !== 0) this.clear();
    this._size = 8;
    this.sizeProp = 8;
    let l = low & 0xff, h = high & 0xff;
    if (!flipX) {
      for (let i = 0; i < 8; i++) {
        this.fifo[i] = { pixel: ((l >> 7) & 1) | (((h >> 7) & 1) << 1), pal, bgPri, pri: false, priority: 0 };
        l = (l << 1) & 0xff; h = (h << 1) & 0xff;
      }
    } else {
      for (let i = 0; i < 8; i++) {
        this.fifo[i] = { pixel: (l & 1) | ((h & 1) << 1), pal, bgPri, pri: false, priority: 0 };
        l >>= 1; h >>= 1;
      }
    }
    this.readEnd = 0;
  }
}

class OamFifo {
  fifo: Item[] = Array.from({ length: 16 }, () => ({ pixel: 0, pal: 0, bgPri: false, pri: false, priority: 0 }));
  readEnd = 0;
  private _size = 0;
  size(): number { return this._size; }
  size_(): number { return this._size; }
  clear() { this.readEnd = 0; this._size = 0; }
  pop(): Item {
    if (this._size <= 0) throw new Error("oam pop empty");
    const r = this.fifo[this.readEnd];
    this.readEnd = (this.readEnd + 1) & 15;
    this._size--;
    return r;
  }
  // SameBoy overlay: extend to 8 entries, only replace if incoming non-zero and target transparent or lower priority (smaller idx = higher priority)
  overlaySpriteRow(low: number, high: number, pal: number, bgPri: boolean, priority: number, flipX: boolean): void {
    while (this._size < 8) {
      const idx = (this.readEnd + this._size) & 15;
      this.fifo[idx] = { pixel: 0, pal: 0, bgPri: false, pri: false, priority: 0 };
      this._size++;
    }
    const xor = flipX ? 0 : 0x7;
    let l = low & 0xff, h = high & 0xff;
    for (let i = 7; i >= 0; i--) {
      const pix = ((l >> 7) & 1) | (((h >> 7) & 1) << 1);
      if (pix !== 0) {
        const ti = (this.readEnd + (i ^ xor)) & 15;
        const t = this.fifo[ti];
        if (t.pixel === 0 || t.priority > priority) {
          t.pixel = pix;
          t.pal = pal;
          t.bgPri = bgPri;
          t.priority = priority;
        }
      }
      l = (l << 1) & 0xff; h = (h << 1) & 0xff;
    }
  }
}

export function renderScanlineTrueDMG2(ly: number, ctx: any): void {
  const isCgb = ctx.model === "CGB";
  const isCgbD = (ctx as any).cgbModel === "D";
  const isCgbDPlus = isCgbD || (ctx as any).cgbModel === "E";
  const isDoubleSpeed = !!((ctx as any).isDoubleSpeed || (ctx as any).doubleSpeed || (ctx as any).cgbDoubleSpeed);
  const fb = ctx.fb as Uint8Array;
  const vram = ctx.vram as Uint8Array;
  const oam = ctx.oam as Uint8Array;

  const scxLineStart = ctx.scxLineStart ?? 0;
  const scyLineStart = ctx.scyLineStart ?? 0;
  const wxLineStart = ctx.wxLineStart ?? 0;
  const wyLineStart = ctx.wyLineStart ?? 0;
  const lcdcLineStart = ctx.lcdcLineStart ?? 0x91;
  const winLineCounter = ctx.winLineCounter ?? 0xff;

  // --- history lookups (exact, no synthesis) ---
  const getLcdcExact = (dot: number): number => {
    if (!ctx.lcdcWrites || ctx.lcdcWrites.length === 0) return lcdcLineStart;
    for (let i = ctx.lcdcWrites.length - 1; i >= 0; i--) {
      const w = ctx.lcdcWrites[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) return w.val & 0xff;
    }
    return lcdcLineStart;
  };
  const getScxExact = (dot: number): number => {
    const eff = dot + (isCgb ? 0 : 2);
    if (!ctx.scxWrites || ctx.scxWrites.length === 0) return scxLineStart & 0xff;
    for (let i = ctx.scxWrites.length - 1; i >= 0; i--) {
      const w = ctx.scxWrites[i];
      if (w.ly !== ly) continue;
      if (w.dot <= eff) return w.val & 0xff;
    }
    return scxLineStart & 0xff;
  };
  const getScyExact = (dot: number): number => {
    const eff = dot; // DMG live, no +2, CGB 0
    if (!ctx.scyWrites || ctx.scyWrites.length === 0) return scyLineStart & 0xff;
    for (let i = ctx.scyWrites.length - 1; i >= 0; i--) {
      const w = ctx.scyWrites[i];
      if (w.ly !== ly) continue;
      if (w.dot <= eff) return w.val & 0xff;
    }
    return scyLineStart & 0xff;
  };
  const getWxAt = (dot: number): number => {
    if (!ctx.wxWrites || ctx.wxWrites.length === 0) return wxLineStart & 0xff;
    for (let i = ctx.wxWrites.length - 1; i >= 0; i--) {
      const w = ctx.wxWrites[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) return w.val & 0xff;
    }
    return wxLineStart & 0xff;
  };
  const getWyAt = (dot: number): number => {
    if (!ctx.wyWrites || ctx.wyWrites.length === 0) return wyLineStart & 0xff;
    for (let i = ctx.wyWrites.length - 1; i >= 0; i--) {
      const w = ctx.wyWrites[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) return w.val & 0xff;
    }
    return wyLineStart & 0xff;
  };
  const getLcdcAtOam = (dot: number): number => {
    let v = lcdcLineStart;
    if (!ctx.lcdcWrites) return v;
    for (const w of ctx.lcdcWrites) {
      if (w.ly !== ly) continue;
      if (w.dot <= dot) v = w.val;
    }
    return v;
  };
  const getBgpAt = (dot: number): number => {
    if (!ctx.bgpWrites || ctx.bgpWrites.length === 0) return ctx.bgpLineStart ?? 0xfc;
    for (let i = ctx.bgpWrites.length - 1; i >= 0; i--) {
      const w = ctx.bgpWrites[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) return w.val & 0xff;
    }
    return ctx.bgpLineStart ?? 0xfc;
  };
  const getObp0At = (dot: number): number => {
    if (!ctx.obp0Writes || ctx.obp0Writes.length === 0) return ctx.obp0LineStart ?? 0xff;
    for (let i = ctx.obp0Writes.length - 1; i >= 0; i--) {
      const w = ctx.obp0Writes[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) return w.val & 0xff;
    }
    return ctx.obp0LineStart ?? 0xff;
  };
  const getObp1At = (dot: number): number => {
    if (!ctx.obp1Writes || ctx.obp1Writes.length === 0) return ctx.obp1LineStart ?? 0xff;
    for (let i = ctx.obp1Writes.length - 1; i >= 0; i--) {
      const w = ctx.obp1Writes[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) return w.val & 0xff;
    }
    return ctx.obp1LineStart ?? 0xff;
  };

  const vramRead = (addr: number): number => {
    const idx = addr & 0x1fff;
    if (idx >= vram.length) return 0xff;
    // Outside/blocked returns 0xFF — caller ensures blocking returns 0xFF via ctx if needed
    return vram[idx] & 0xff;
  };

  // Sprite selection: max 10 per line, sort by X then OAM index, reverse/descending for stack
  type Spr = { x: number; y: number; tile: number; flags: number; idx: number; isTall: boolean };
  const sprites: Spr[] = [];
  let isObjSizeChangeLy = false;
  {
    let prevSize = (lcdcLineStart & 0x04) !== 0;
    if (ctx.lcdcWrites) {
      for (const w of ctx.lcdcWrites) {
        if (w.ly !== ly) continue;
        const curSize = (w.val & 0x04) !== 0;
        if (curSize !== prevSize) { isObjSizeChangeLy = true; break; }
        prevSize = curSize;
      }
    }
  }
  for (let i = 0; i < 40; i++) {
    const sy = oam[i * 4] - 16, sx = oam[i * 4 + 1] - 8, tile = oam[i * 4 + 2] & 0xff, flags = oam[i * 4 + 3] & 0xff;
    const isTallLatched = (getLcdcAtOam(i * 2) & 0x04) !== 0;
    const h = isTallLatched ? 16 : 8;
    if (ly >= sy && ly < sy + h) {
      if (sprites.length < 10) sprites.push({ x: sx, y: sy, tile, flags, idx: i, isTall: isTallLatched });
    }
  }
  sprites.sort((a, b) => (a.x - b.x) || (a.idx - b.idx));
  const visibleDesc = [...sprites].sort((a, b) => (b.x - a.x) || (b.idx - a.idx));
  let n_visible_objs = visibleDesc.length;
  if (!isCgb && (lcdcLineStart & 0x02) === 0) n_visible_objs = 0;

  const objects_x = visibleDesc.map(s => s.x + 8);
  const objects_y = visibleDesc.map(s => s.y);
  const visible_objs = visibleDesc.map(s => s.idx);

  // Position / LCD X
  let pos = -16; // position_in_line
  let lcd_x = 0;
  let line_has_fractional = false;

  const bg_fifo = new BgFifoCompat();
  const oam_fifo = new OamFifo();
  bg_fifo.clear();
  oam_fifo.clear();
  // Fill with junk 8 pixels (SameBoy mode_3_start)
  bg_fifo.pushBgRow(0, 0, 0, false, false);

  // Window persistence from ctx (SameBoy window_y, window_tile_x, wx_triggered)
  let window_tile_x = (ctx as any).window_tile_x ?? 0;
  let window_y = (ctx as any).window_y ?? (winLineCounter === 0xff ? -1 : (winLineCounter - 1) & 0xff);
  if (window_y === -1) window_y = 0xff;
  let wx_triggered = (ctx as any).wx_triggered ?? false;
  if (ly === 0) {
    if ((ctx as any).window_y === undefined || (ctx as any).window_y === 0xff) window_y = 0xff;
    if ((ctx as any).wx_triggered === undefined) wx_triggered = false;
    if ((ctx as any).window_tile_x === undefined) window_tile_x = 0;
  }
  let wy_triggered = ctx.wyTriggered ?? false;

  // Fetcher state (mutable, mirrored to shared fetcher)
  let fetcher_state: number = FS.GET_TILE_T1;
  let fetcher_x = (scxLineStart >> 3) & 31;
  let current_tile = 0;
  let current_tile_attributes = 0;
  let current_tile_data: [number, number] = [0, 0];
  let last_tile_index_addr = 0;
  let last_tile_data_addr = 0;
  let last_tileset = (lcdcLineStart & 0x10) !== 0;
  let fetcher_y = 0;
  let fetcher_y_cached = false;
  let fetcher_y_temp = 0;
  let data_for_sel_glitch = 0;
  let tile_sel_glitch = false;
  let tile_sel_glitch_timer = 0;
  let prev_tile_sel = (lcdcLineStart & 0x10) !== 0;
  let cgb_wx_glitch = false;
  let window_is_being_fetched = false;
  let disable_window_pixel_insertion_glitch = false;
  let insert_bg_pixel = false;
  let wx_just_changed = false;
  let wx_166_interrupt_glitch = false;
  let during_object_fetch = false;

  let mode3Cycles = 0; // T-cycles since Mode3 start

  const buildFetcherState = (): FetcherState => {
    const dot = 80 + mode3Cycles;
    return {
      fetcher_state,
      fetcher_x,
      window_tile_x,
      last_tile_index_addr,
      fetcher_y,
      fetcher_y_cached,
      fetcher_y_temp,
      current_tile,
      current_tile_attributes,
      current_tile_data: [...current_tile_data] as [number, number],
      last_tile_data_addr,
      last_tileset,
      data_for_sel_glitch,
      tile_sel_glitch,
      cgb_wx_glitch,
      window_is_being_fetched,
      wx_triggered,
      wy_triggered,
      window_y,
      pos,
      ly,
      during_object_fetch,
      line_has_fractional,
      disable_window_pixel_insertion_glitch,
      lcdc: getLcdcExact(dot),
      scx: getScxExact(dot),
      scy: getScyExact(dot),
      wx: getWxAt(dot),
      isCgb,
      isCgbD,
      isCgbDPlus,
    } as FetcherState;
  };

  const syncFromFetcher = (s: FetcherState) => {
    fetcher_state = s.fetcher_state;
    fetcher_x = s.fetcher_x;
    window_tile_x = s.window_tile_x;
    last_tile_index_addr = s.last_tile_index_addr;
    fetcher_y = s.fetcher_y;
    fetcher_y_cached = s.fetcher_y_cached;
    fetcher_y_temp = s.fetcher_y_temp;
    current_tile = s.current_tile;
    current_tile_attributes = s.current_tile_attributes;
    current_tile_data = [...s.current_tile_data] as [number, number];
    last_tile_data_addr = s.last_tile_data_addr;
    last_tileset = s.last_tileset;
    data_for_sel_glitch = s.data_for_sel_glitch;
    cgb_wx_glitch = s.cgb_wx_glitch;
    window_is_being_fetched = s.window_is_being_fetched;
    wx_triggered = s.wx_triggered;
    window_y = s.window_y;
  };

  const advanceFetcher = () => {
    const s = buildFetcherState();
    // Wrap bg_fifo to satisfy BgFifo interface (size() method)
    const bgWrap: BgFifo = {
      size: () => bg_fifo.size(),
      size_: () => bg_fifo.size_(),
      readEnd: bg_fifo.readEnd,
      fifo: bg_fifo.fifo as any,
      sizeProp: (bg_fifo as any).sizeProp,
      pushBgRow: (lo: number, hi: number, pal?: number, bgPri?: boolean, flipX?: boolean) => bg_fifo.pushBgRow(lo, hi, pal, bgPri, flipX),
    };
    // Sync readEnd
    (bgWrap as any).readEnd = bg_fifo.readEnd;
    advanceFetcherOneTCycle(s, bgWrap, vramRead);
    // Sync back readEnd and sizeProp mutations (for window-disable zero-pixel insertion)
    bg_fifo.readEnd = (bgWrap as any).readEnd;
    if ((bgWrap as any).sizeProp !== undefined) {
      (bg_fifo as any).sizeProp = (bgWrap as any).sizeProp;
      // If fetcher set size=1 via direct assignment in PUSH glitch path, mirror to _size
      if ((bg_fifo as any).sizeProp === 1 && bg_fifo.size() === 0) {
        // Re-create internal size 1 with existing fifo entry already written by fetcher
        (bg_fifo as any)._size = 1;
      }
    }
    syncFromFetcher(s);
  };

  const checkWxJustChanged = (dot: number): boolean => {
    if (!ctx.wxWrites) return false;
    for (let i = ctx.wxWrites.length - 1; i >= 0; i--) {
      const w = ctx.wxWrites[i];
      if (w.ly !== ly) continue;
      if (w.dot === dot || w.dot === dot - 1) return true;
      if (w.dot < dot - 1) break;
    }
    return false;
  };

  const x_for_object_match = (p: number): number => {
    const ret = p + 8;
    if (ret < 0 || ret > 167) return 0;
    return ret;
  };

  let lastWinEn = (lcdcLineStart & 0x20) !== 0;

  let safety = 0;
  while (lcd_x < 160) {
    if (++safety > 9000) break;
    const dot = 80 + mode3Cycles;

    // ---- 1. Window logic (SameBoy Mode3 loop ordering) ----
    wx_166_interrupt_glitch = false;
    if (!wx_triggered && wy_triggered && (getLcdcExact(dot) & 0x20)) {
      let should_activate = false;
      const wxEff = getWxAt(dot);
      if (wxEff === 0) {
        if (pos === -7) should_activate = true;
        else if (pos === -16 && (getScxExact(dot) & 7)) should_activate = true;
        else if (pos >= -15 && pos <= -8) should_activate = true;
      } else if (wxEff < 166 + (isCgb ? 1 : 0)) {
        if (wxEff === u8(pos + 7)) should_activate = true;
        else if (!isCgb && wxEff === u8(pos + 6) && !wx_just_changed) {
          should_activate = true;
          if (lcd_x > 0) lcd_x--;
        }
      }
      if (should_activate) {
        window_y = (window_y + 1) & 0xff;
        window_tile_x = 0;
        bg_fifo.clear();
        if (wxEff === 0 && (getScxExact(dot) & 7) && !isCgb) {
          mode3Cycles++;
        } else if (wxEff === 166) {
          wx_166_interrupt_glitch = true;
        }
        wx_triggered = true;
        fetcher_state = FS.GET_TILE_T1;
        window_is_being_fetched = true;
        fetcher_y_cached = false;
      } else if (!isCgb && wxEff === 166 && wxEff === u8(pos + 7)) {
        window_y = (window_y + 1) & 0xff;
      }
    }

    // ---- 2. Window insertion check ----
    {
      const wxEff = getWxAt(dot);
      if (wxEff === u8(pos + 7) && !isCgb && wx_triggered && !window_is_being_fetched && fetcher_state === FS.GET_TILE_T1 && bg_fifo.size() === 8) {
        insert_bg_pixel = true;
      }
    }

    // ---- 3. Object handling ----
    while (n_visible_objs > 0 && objects_x[n_visible_objs - 1] < x_for_object_match(pos)) n_visible_objs--;

    const getLcdcPrevBeforeDot = (dot: number): number => {
      if (!ctx.lcdcWrites) return lcdcLineStart;
      let cur = lcdcLineStart;
      // find latest write with dot < dot
      for (let i = ctx.lcdcWrites.length - 1; i >= 0; i--) {
        const w = ctx.lcdcWrites[i];
        if (w.ly !== ly) continue;
        if (w.dot < dot) return w.val & 0xff;
      }
      return cur;
    };
    const checkObjEnAbortAtDot = (dot: number): boolean => {
      if (isCgb) return false;
      if (!ctx.lcdcWrites) return false;
      // detect 1->0 transition at exactly dot
      for (let i = ctx.lcdcWrites.length - 1; i >= 0; i--) {
        const w = ctx.lcdcWrites[i];
        if (w.ly !== ly) continue;
        if (w.dot === dot) {
          const prev = getLcdcPrevBeforeDot(dot);
          const wasOn = (prev & 0x02) !== 0;
          const nowOn = (w.val & 0x02) !== 0;
          if (wasOn && !nowOn && during_object_fetch) return true;
          return false;
        }
        if (w.dot < dot) break;
      }
      return false;
    };

    during_object_fetch = true;
    let object_fetch_aborted = false;
    let outerSafety = 0;
    while (n_visible_objs > 0 && (getLcdcExact(80 + mode3Cycles) & 0x02 || isCgb) && objects_x[n_visible_objs - 1] === x_for_object_match(pos)) {
      if (outerSafety++ > 12) { n_visible_objs--; break; }

      // While fetcher_state < HIGH_T2 or BG FIFO empty: advance, inc, then check abort
      let stallSafety = 0;
      while ((fetcher_state < FS.GET_TILE_DATA_HIGH_T2 || bg_fifo.size() === 0) && stallSafety++ < 30) {
        advanceFetcher();
        mode3Cycles++;
        if (checkObjEnAbortAtDot(80 + mode3Cycles)) { object_fetch_aborted = true; break; }
      }
      if (object_fetch_aborted) break;

      // Extra fetcher advance + one cycle + abort check
      advanceFetcher();
      mode3Cycles++;
      if (checkObjEnAbortAtDot(80 + mode3Cycles)) { object_fetch_aborted = true; break; }

      // Another fetcher advance before OAM tile/flags
      advanceFetcher();
      mode3Cycles++;
      if (checkObjEnAbortAtDot(80 + mode3Cycles)) { object_fetch_aborted = true; break; }

      // OAM tile/flags reads over two cycles with abort checks
      const objIdx = visible_objs[n_visible_objs - 1];
      const objTile = oam[objIdx * 4 + 2] & 0xff;
      const objFlags = oam[objIdx * 4 + 3] & 0xff;
      mode3Cycles++;
      if (checkObjEnAbortAtDot(80 + mode3Cycles)) { object_fetch_aborted = true; break; }
      mode3Cycles++;
      if (checkObjEnAbortAtDot(80 + mode3Cycles)) { object_fetch_aborted = true; break; }

      // Low byte read over two cycles with abort checks
      let tall = (getLcdcExact(80 + mode3Cycles) & 0x04) !== 0;
      if (!isCgb && !isObjSizeChangeLy) {
        const spr = sprites.find(s => s.idx === objIdx);
        if (spr) tall = !!spr.isTall;
      }
      const objY = objects_y[n_visible_objs - 1];
      let tile_y = (ly - objY) & (tall ? 0x0f : 0x07);
      if (objFlags & 0x40) tile_y ^= tall ? 0x0f : 0x07;
      let lineAddr = (tall ? (objTile & 0xfe) : objTile) * 16 + tile_y * 2;
      if (isCgb && (objFlags & 0x08)) lineAddr += 0x2000;
      const low = vramRead(lineAddr & 0x1fff);
      mode3Cycles++;
      if (checkObjEnAbortAtDot(80 + mode3Cycles)) { object_fetch_aborted = true; break; }
      mode3Cycles++;
      if (checkObjEnAbortAtDot(80 + mode3Cycles)) { object_fetch_aborted = true; break; }

      during_object_fetch = false;

      // Recompute line address and read high byte over one cycle
      lineAddr = (tall ? (objTile & 0xfe) : objTile) * 16 + tile_y * 2;
      if (isCgb && (objFlags & 0x08)) lineAddr += 0x2000;
      const high = vramRead((lineAddr + 1) & 0x1fff);
      mode3Cycles++;

      const pal = isCgb ? (objFlags & 0x07) : ((objFlags & 0x10) ? 1 : 0);
      const bgPri = (objFlags & 0x80) !== 0;
      const flipX = (objFlags & 0x20) !== 0;
      const priority = objIdx; // OAM index for both DMG/CGB (lower wins)
      oam_fifo.overlaySpriteRow(low, high, pal, bgPri, priority, flipX);
      data_for_sel_glitch = high & 0xff;
      n_visible_objs--;
      during_object_fetch = true;
    }
    during_object_fetch = false;
    if (object_fetch_aborted) {
      const abortX = x_for_object_match(pos);
      while (n_visible_objs > 0 && objects_x[n_visible_objs - 1] === abortX) n_visible_objs--;
      object_fetch_aborted = false;
    }

    // TILE_SEL live at LOW_T1/HIGH_T1 and CGB-D pulse rules
    {
      const curSel = (getLcdcExact(80 + mode3Cycles) & 0x10) !== 0;
      if (isCgbD) {
        if (prev_tile_sel !== curSel) {
          if (isDoubleSpeed) {
            tile_sel_glitch_timer = 2;
          } else {
            if (prev_tile_sel && !curSel) tile_sel_glitch_timer = 1;
          }
        }
        prev_tile_sel = curSel;
        if (tile_sel_glitch_timer > 0) {
          tile_sel_glitch = true;
          tile_sel_glitch_timer--;
        } else {
          tile_sel_glitch = false;
        }
      } else {
        prev_tile_sel = curSel;
        tile_sel_glitch = false;
      }
    }

    // WIN_EN transition for disable_window_pixel_insertion_glitch (SameBoy sm83_cpu.c:242)
    {
      const curWinEn = (getLcdcExact(80 + mode3Cycles) & 0x20) !== 0;
      if (lastWinEn && !curWinEn && window_is_being_fetched) {
        disable_window_pixel_insertion_glitch = true;
      }
      lastWinEn = curWinEn;
    }

    // ---- 4. Render pixel if possible (SameBoy render_pixel_if_possible) ----
    let pendingX0 = false;
    if (n_visible_objs !== 0 && (getLcdcExact(80 + mode3Cycles) & 0x02 || isCgb) && objects_x[n_visible_objs - 1] === 0) pendingX0 = true;

    if (!pendingX0 && bg_fifo.size() !== 0) {
      let bgItem: Item | null = null;
      let oamItem: Item | null = null;
      let useEmptyForInsert = false;
      if (insert_bg_pixel) {
        useEmptyForInsert = true;
        bgItem = { pixel: 0, pal: 0, bgPri: false, pri: false, priority: 0 };
        insert_bg_pixel = false;
      } else {
        bgItem = bg_fifo.pop();
      }
      if (oam_fifo.size() > 0) oamItem = oam_fifo.pop() as any;

      // Fractional scrolling handling
      let earlyExit = false;
      if (u8(pos + 16) < 8) {
        if (pos === -17) {
          pos = -16;
        } else if ((pos & 7) === (getScxExact(dot) & 7)) {
          pos = -8;
        } else if (window_is_being_fetched && (pos & 7) === 6 && (getScxExact(dot) & 7) === 7) {
          pos = -8;
        } else if (pos === -9) {
          pos = -16;
          window_is_being_fetched = false;
          earlyExit = true;
        } else {
          line_has_fractional = true;
        }
      }

      if (earlyExit) {
        // SameBoy returns from pixel rendering but still does fetcher advance + cycle increment
        // Skip mixing, go to fetcher advance
      } else {
        window_is_being_fetched = false;

        if (pos >= 160) {
          // Drop pixel beyond line, increment pos and break later
          pos++;
          if (pos === 160) {
            // will break after fetcher? actually break now
            // need to still do fetcher? No, break after render per spec: break if position==160 after render.
            // We break out of main loop after render, but we haven't done fetcher advance yet.
            // Per spec ordering, break check occurs after fetcher advance. So we should go to fetcher advance.
          }
        } else if (pos < 0) {
          // Scrolled out, drop pixel
          pos++;
        } else {
          // Mixing (DMG priority, CGB fallback to DMG)
          const bgPixRaw = bgItem ? bgItem.pixel & 3 : 0;
          let bgEnabled = true;
          if (!isCgb && (getLcdcExact(80 + mode3Cycles) & 0x01) === 0) bgEnabled = false;

          let drawOam = false;
          let oamPix = 0;
          let oamPal = 0;
          let oamBgPri = false;
          if (oamItem && oamItem.pixel !== 0 && (getLcdcExact(80 + mode3Cycles) & 0x02)) {
            drawOam = true;
            oamPix = oamItem.pixel & 3;
            oamPal = oamItem.pal & 1;
            oamBgPri = oamItem.bgPri;
          }

          // BG priority handling (DMG: sprite behind BG if BG non-zero and sprite priority bit set)
          if (drawOam && bgEnabled && bgPixRaw !== 0 && oamBgPri) drawOam = false;
          // CGB BG priority would also suppress sprite if bgPix !=0 and bg tile priority, but we fallback to DMG

          let finalIdx = bgEnabled ? bgPixRaw : 0;
          if (drawOam) finalIdx = oamPix;

          const bgpVal = getBgpAt(80 + mode3Cycles);
          const obp0Val = getObp0At(80 + mode3Cycles);
          const obp1Val = getObp1At(80 + mode3Cycles);
          const palVal = drawOam ? (oamPal === 0 ? obp0Val : obp1Val) : bgpVal;
          const bits = (palVal >> ((finalIdx & 3) * 2)) & 3;
          let shade = 0xff;
          switch (bits) { case 0: shade = 0xff; break; case 1: shade = 0xaa; break; case 2: shade = 0x55; break; case 3: shade = 0x00; break; }
          const off = (ly * FB_W + lcd_x) * 4;
          fb[off] = shade; fb[off + 1] = shade; fb[off + 2] = shade; fb[off + 3] = 0xff;

          pos++;
          lcd_x++;
          if (useEmptyForInsert) insert_bg_pixel = false;
          if (pos === 160) {
            // will break after fetcher advance per spec
          }
        }
        if (pos >= 160 && pos < 161) {
          // pos==160 case handled after fetcher advance
        }
      }
    } else if (pendingX0) {
      // pending X=0: no pop, no render, but still fetcher advance
    }

    // ---- 5. Advance shared fetcher once ----
    advanceFetcher();

    if (pos === 160) break;

    // ---- 6/7. Increment line cycles once ----
    mode3Cycles++;
    wx_just_changed = checkWxJustChanged(80 + mode3Cycles);
    // wx_166_interrupt_glitch handled at top of next iteration for STAT, ignored for DMG rendering
  }

  // Persist window state into ctx (including WX=166 carryover)
  (ctx as any).window_y = window_y & 0xff;
  if (wx_triggered && wy_triggered && (getLcdcExact(80 + mode3Cycles) & 0x20)) {
    (ctx as any).winLineCounter = (window_y + 1) & 0xff;
  } else {
    if ((ctx as any).winLineCounter === undefined) (ctx as any).winLineCounter = winLineCounter;
  }
  (ctx as any).window_tile_x = window_tile_x & 0x1f;

  if (ly === 143) {
    (ctx as any).window_y = 0xff;
    (ctx as any).wx_triggered = false;
    (ctx as any).window_tile_x = 0;
    (ctx as any).winLineCounter = 0xff;
  } else if (!isCgb && wy_triggered && (getLcdcExact(80 + mode3Cycles) & 0x20) && getWxAt(80 + mode3Cycles) === 166) {
    (ctx as any).wx_triggered = true;
    (ctx as any).window_tile_x = 1;
    (ctx as any).window_y = (window_y + 1) & 0xff;
    (ctx as any).winLineCounter = ((ctx as any).window_y + 1) & 0xff;
  } else {
    (ctx as any).wx_triggered = false;
  }
}

export function renderScanlineTrueCGB2(ly: number, ctx: any): void {
  // CGB may fall back to DMG behavior per task
  return renderScanlineTrueDMG2(ly, ctx);
}
