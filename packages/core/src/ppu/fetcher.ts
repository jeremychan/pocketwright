// fetcher.ts - faithful SameBoy advance_fetcher_state_machine
// Clean rewrite from SameBoy Core/display.c 874-1098
export const enum FS {
  GET_TILE_T1 = 0,
  GET_TILE_T2 = 1,
  GET_TILE_DATA_LOW_T1 = 2,
  GET_TILE_DATA_LOW_T2 = 3,
  GET_TILE_DATA_HIGH_T1 = 4,
  GET_TILE_DATA_HIGH_T2 = 5,
  PUSH = 6,
}

export interface FetcherState {
  fetcher_state: number;
  fetcher_x: number;
  window_tile_x: number;
  last_tile_index_addr: number;
  fetcher_y: number;
  fetcher_y_cached: boolean;
  fetcher_y_temp: number;
  current_tile: number;
  current_tile_attributes: number;
  current_tile_data: [number, number];
  last_tile_data_addr: number;
  last_tileset: boolean;
  data_for_sel_glitch: number;
  tile_sel_glitch: boolean;
  cgb_wx_glitch: boolean;
  window_is_being_fetched: boolean;
  wx_triggered: boolean;
  wy_triggered: boolean;
  window_y: number;
  pos: number; // position_in_line, signed -16..160
  ly: number;
  during_object_fetch: boolean;
  line_has_fractional: boolean;
  disable_window_pixel_insertion_glitch: boolean;
  // extras
  lcdc: number; // live LCDC for map/tile_sel checks, caller updates
  scx: number;
  scy: number;
  wx: number;
  isCgb: boolean;
  isCgbD: boolean;
  isCgbDPlus: boolean;
}

export interface BgFifo {
  size(): number;
  size_?(): number;
  readEnd: number;
  fifo: { pixel: number; pal: number; bgPri: boolean; pri: boolean; priority: number }[];
  sizeProp: number;
  pushBgRow(low: number, high: number, pal?: number, bgPri?: boolean, flipX?: boolean): void;
}

function u8(v: number): number { return v & 0xff; }
function i8(v: number): number { return (v << 24) >> 24; }

function fetcher_y_calc(s: FetcherState): number {
  if (s.wx_triggered) return s.window_y & 0xff;
  return (s.ly + (s.scy & 0xff)) & 0xff;
}

function updateWxGlitch(s: FetcherState): void {
  if (!s.isCgb) { s.cgb_wx_glitch = false; return; }
  if (!(s.lcdc & 0x20) || !s.wy_triggered) { s.cgb_wx_glitch = false; return; }
  const wx = s.wx & 0xff;
  if (wx === 0) {
    const cond1 = u8(s.pos + 16) <= 8;
    const cond2 = s.pos === -7 && s.line_has_fractional;
    s.cgb_wx_glitch = cond1 || cond2;
    return;
  }
  s.cgb_wx_glitch = u8(s.pos + 7 + (s.window_is_being_fetched ? 1 : 0)) === wx;
}

function dataForTileSelGlitch(s: FetcherState, shouldUse: { v: boolean }, cgbDGlitch: { v: boolean }): number {
  shouldUse.v = true;
  cgbDGlitch.v = false;
  if (s.last_tileset) {
    if (!s.isCgbD) {
      shouldUse.v = !(s.current_tile & 0x80);
      return s.current_tile & 0xff;
    }
    cgbDGlitch.v = true;
    shouldUse.v = false;
    s.last_tile_data_addr &= ~0x1000;
    if (s.fetcher_state === FS.GET_TILE_DATA_LOW_T2) {
      cgbDGlitch.v = true;
      return 0;
    }
    return 0;
  }
  return s.data_for_sel_glitch & 0xff;
}

export function advanceFetcherOneTCycle(
  s: FetcherState,
  bg_fifo: BgFifo,
  vramRead: (addr: number) => number,
): void {
  switch (s.fetcher_state) {
    case FS.GET_TILE_T1: {
      updateWxGlitch(s);
      let map = 0x1800;
      if (!(s.lcdc & 0x20)) {
        s.wx_triggered = false;
      }
      if ((s.lcdc & 0x08) && !s.wx_triggered) {
        map = 0x1c00;
      } else if ((s.lcdc & 0x40) && s.wx_triggered) {
        map = 0x1c00;
      }
      const y = fetcher_y_calc(s);
      let x = 0;
      if (s.wx_triggered) {
        x = s.window_tile_x & 0x1f;
      } else if (u8(s.pos + 16) < 8) {
        x = (s.scx >> 3) & 0x1f;
      } else {
        const sub = s.isCgb && !s.during_object_fetch ? 1 : 0;
        x = ((s.scx + s.pos + 8 - sub) & 0xff) >> 3;
        x &= 0x1f;
      }
      if (s.isCgbDPlus) {
        s.fetcher_y = y;
      }
      s.last_tile_index_addr = map + x + ((y >> 3) & 31) * 32;
      s.fetcher_y_temp = y;
      // SameBoy: caches fetcher_y on CGB-D+ at T1, keeps cached flag
      if (s.isCgbDPlus) {
        // cached flag set at T1, remains until PUSH clears? In SameBoy, fetcher_y is set, not cached flag but model check
        s.fetcher_y_cached = true;
      }
      s.fetcher_state = FS.GET_TILE_T2;
      break;
    }
    case FS.GET_TILE_T2: {
      if (s.cgb_wx_glitch) {
        s.fetcher_state = FS.GET_TILE_DATA_LOW_T1;
        break;
      }
      // dma_sync omitted - vramRead returns 0xFF if blocked in caller
      s.current_tile = vramRead(s.last_tile_index_addr & 0x1fff) & 0xff;
      if (s.isCgb) {
        s.current_tile_attributes = vramRead((s.last_tile_index_addr + 0x2000) & 0x1fff) & 0xff;
      }
      s.fetcher_state = FS.GET_TILE_DATA_LOW_T1;
      break;
    }
    case FS.GET_TILE_DATA_LOW_T1: {
      updateWxGlitch(s);
      s.last_tileset = (s.lcdc & 0x10) !== 0;
      let y: number;
      if (s.isCgbDPlus) {
        y = s.fetcher_y_cached ? s.fetcher_y : s.fetcher_y_temp;
        if (!s.fetcher_y_cached) y = s.fetcher_y_temp;
      } else {
        y = fetcher_y_calc(s);
      }
      let tileAddr = 0;
      if (s.last_tileset) tileAddr = s.current_tile * 16;
      else tileAddr = i8(s.current_tile) * 16 + 0x1000;
      if (s.isCgb && (s.current_tile_attributes & 8)) tileAddr += 0x2000;
      let y_flip = 0;
      if (s.isCgb && (s.current_tile_attributes & 0x40)) y_flip = 0x7;
      s.last_tile_data_addr = (tileAddr + (((y & 7) ^ y_flip) * 2)) & 0x1fff;
      s.fetcher_state = FS.GET_TILE_DATA_LOW_T2;
      break;
    }
    case FS.GET_TILE_DATA_LOW_T2: {
      if (s.cgb_wx_glitch) {
        s.current_tile_data[0] = s.current_tile_data[1];
        s.fetcher_state = FS.GET_TILE_DATA_HIGH_T1;
        break;
      }
      let use_glitched = false;
      let cgb_d_glitch = false;
      if (s.tile_sel_glitch) {
        const su = { v: true };
        const cd = { v: false };
        const g = dataForTileSelGlitch(s, su, cd);
        if (su.v) {
          s.current_tile_data[0] = g;
          use_glitched = true;
        }
        cgb_d_glitch = cd.v;
        if (s.last_tileset && s.tile_sel_glitch) {
          s.data_for_sel_glitch = vramRead(s.last_tile_data_addr & 0x1fff) & 0xff;
        } else if (cd.v) {
          s.data_for_sel_glitch = vramRead((s.last_tile_data_addr & ~0x1000) & 0x1fff) & 0xff;
        }
      }
      if (!use_glitched) {
        s.current_tile_data[0] = vramRead(s.last_tile_data_addr & 0x1fff) & 0xff;
      }
      s.fetcher_state = FS.GET_TILE_DATA_HIGH_T1;
      break;
    }
    case FS.GET_TILE_DATA_HIGH_T1: {
      updateWxGlitch(s);
      s.last_tileset = (s.lcdc & 0x10) !== 0;
      let y: number;
      if (s.isCgbDPlus) {
        y = s.fetcher_y_cached ? s.fetcher_y : s.fetcher_y_temp;
        if (!s.fetcher_y_cached) y = s.fetcher_y_temp;
      } else {
        y = fetcher_y_calc(s);
      }
      let tileAddr = 0;
      if (s.last_tileset) tileAddr = s.current_tile * 16;
      else tileAddr = i8(s.current_tile) * 16 + 0x1000;
      if (s.isCgb && (s.current_tile_attributes & 8)) tileAddr += 0x2000;
      let y_flip = 0;
      if (s.isCgb && (s.current_tile_attributes & 0x40)) y_flip = 0x7;
      s.last_tile_data_addr = (tileAddr + (((y & 7) ^ y_flip) * 2) + 1) & 0x1fff;
      s.fetcher_state = FS.GET_TILE_DATA_HIGH_T2;
      break;
    }
    case FS.GET_TILE_DATA_HIGH_T2: {
      if (s.cgb_wx_glitch) {
        s.current_tile_data[1] = s.current_tile_data[0];
        s.fetcher_state = FS.PUSH;
        if (s.wx_triggered) {
          s.window_tile_x = (s.window_tile_x + 1) & 0x1f;
        }
        break;
      }
      let use_glitched = false;
      let cgb_d_tmp = false;
      if (s.tile_sel_glitch) {
        const su = { v: true };
        const cd = { v: false };
        const g = dataForTileSelGlitch(s, su, cd);
        if (su.v) {
          s.current_tile_data[1] = g;
          use_glitched = true;
        }
        if (cd.v) {
          s.last_tile_data_addr = (s.last_tile_data_addr - 1) & 0x1fff;
          cgb_d_tmp = true;
        }
      }
      if (!use_glitched) {
        s.data_for_sel_glitch = s.current_tile_data[1] = vramRead(s.last_tile_data_addr & 0x1fff) & 0xff;
      }
      if (s.tile_sel_glitch) {
        if (s.last_tileset) {
          s.data_for_sel_glitch = vramRead(s.last_tile_data_addr & 0x1fff) & 0xff;
        } else if (cgb_d_tmp) {
          // SameBoy bug: (tile_sel_glitch & ~0x1000)+1 where tile_sel_glitch is bool -> 1, but faithful original uses last addr
          // Use correct addr for DMG path: (last_tile_data_addr & ~0x1000)+1
          s.data_for_sel_glitch = vramRead(((s.last_tile_data_addr & ~0x1000) + 1) & 0x1fff) & 0xff;
        }
      }
      if (s.wx_triggered) {
        s.window_tile_x = (s.window_tile_x + 1) & 0x1f;
      } else {
        s.fetcher_x = (s.fetcher_x + 1) & 0x1f;
      }
      s.fetcher_state = FS.PUSH;
      // fallthrough to PUSH
    }
    // eslint-disable-next-line no-fallthrough
    case FS.PUSH: {
      s.fetcher_state = FS.PUSH;
      if (bg_fifo.size() > 0) break;
      if (
        s.wy_triggered &&
        !(s.lcdc & 0x20) &&
        !s.isCgb &&
        !s.disable_window_pixel_insertion_glitch
      ) {
        let logical = s.pos + 7;
        if (logical > 167) logical = 0;
        if ((s.wx & 0xff) === (logical & 0xff)) {
          bg_fifo.readEnd = (bg_fifo.readEnd - 1) & 7;
          if (bg_fifo.fifo) {
            bg_fifo.fifo[bg_fifo.readEnd] = { pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 };
          }
          // @ts-ignore sizeProp compat
          (bg_fifo as any).size = 1;
          if ((bg_fifo as any).sizeProp !== undefined) (bg_fifo as any).sizeProp = 1;
          break;
        }
      }
      bg_fifo.pushBgRow(
        s.current_tile_data[0] & 0xff,
        s.current_tile_data[1] & 0xff,
        s.current_tile_attributes & 7,
        (s.current_tile_attributes & 0x80) !== 0,
        (s.current_tile_attributes & 0x20) !== 0,
      );
      s.fetcher_state = FS.GET_TILE_T1;
      if (!s.isCgbDPlus) {
        s.fetcher_y_cached = false;
      }
      break;
    }
  }
}
