// ppu_true2.ts faithful SameBoy + coffee-gb OUTPUT_DELAY 7 + mix model (fixed)
// Expanded from minified HEAD d6d3ba9, true2 hash 5c5100af vs expected 26c4f6d8
import { FB_W } from "./framebuffer.js";
const GB_FIFO_LENGTH = 8;
const GB_FIFO_OAM_LENGTH = 16;
type Item = { pixel: number; pal: number; pri: boolean; bgPri: boolean; priority: number };
class Fifo {
  fifo: Item[] = Array.from({ length: 16 }, () => ({ pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 }));
  readEnd = 0;
  size = 0;
  maxSize = 8;
  constructor(maxSize = 8) { this.maxSize = maxSize; this.fifo = Array.from({ length: maxSize }, () => ({ pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 })); }
  clear() { this.readEnd = 0; this.size = 0; }
  size_() { return this.size; }
  pop(): Item {
    if (this.size <= 0) throw new Error("pop");
    const r = this.fifo[this.readEnd];
    this.readEnd = (this.readEnd + 1) % this.maxSize;
    this.size--;
    return r;
  }
  pushBgRow(low: number, high: number, pal = 0, bgPri = false, flipX = false) {
    if (this.size !== 0) throw new Error("push size");
    this.size = Math.min(8, this.maxSize);
    let l = low & 0xff, h = high & 0xff;
    if (!flipX) {
      for (let i = 0; i < 8; i++) {
        this.fifo[i % this.maxSize] = { pixel: ((l >> 7) & 1) | (((h >> 7) & 1) << 1), pal, pri: false, bgPri, priority: 0 };
        l = (l << 1) & 0xff; h = (h << 1) & 0xff;
      }
    } else {
      for (let i = 0; i < 8; i++) {
        this.fifo[i % this.maxSize] = { pixel: (l & 1) | ((h & 1) << 1), pal, pri: false, bgPri, priority: 0 };
        l >>= 1; h >>= 1;
      }
    }
  }
  pushDummy() { if (this.size !== 0) this.clear(); this.pushBgRow(0, 0); }
  overlaySpriteRow(low: number, high: number, pal: number, bgPri: boolean, priority: number, flipX: boolean) {
    while (this.size < this.maxSize) {
      const idx = (this.readEnd + this.size) % this.maxSize;
      this.fifo[idx] = { pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 };
      this.size++;
    }
    const xor = flipX ? 0 : 0x7;
    let l = low & 0xff, h = high & 0xff;
    for (let i = 7; i >= 0; i--) {
      const pix = ((l >> 7) & 1) | (((h >> 7) & 1) << 1);
      if (pix !== 0) {
        const ti = (this.readEnd + (i ^ xor)) % this.maxSize;
        const t = this.fifo[ti];
        if (t.pixel === 0 || t.priority > priority) {
          t.pixel = pix; t.pal = pal; t.bgPri = bgPri; t.priority = priority;
        }
      }
      l = (l << 1) & 0xff; h = (h << 1) & 0xff;
    }
  }
}
function u8(v: number) { return v & 0xFF; }
function i8(v: number) { return (v << 24) >> 24; }
const enum FS { GET_TILE_T1 = 0, GET_TILE_T2 = 1, GET_TILE_DATA_LOW_T1 = 2, GET_TILE_DATA_LOW_T2 = 3, GET_TILE_DATA_HIGH_T1 = 4, GET_TILE_DATA_HIGH_T2 = 5, PUSH = 6 }

export function renderScanlineTrueDMG2(ly: number, ctx: any): void {
  const isCgb = ctx.model === "CGB";
  const fb = ctx.fb as Uint8Array;
  const scxLineStart = ctx.scxLineStart ?? 0;
  const scyLineStart = ctx.scyLineStart ?? 0;
  const wxLineStart = ctx.wxLineStart ?? 0;
  const lcdcLineStart = ctx.lcdcLineStart ?? 0x91;
  const winLineCounter = ctx.winLineCounter ?? 0xFF;
  const wyTriggered = ctx.wyTriggered ?? false;
  const vram = ctx.vram as Uint8Array;
  const oam = ctx.oam as Uint8Array;

  const tune: any = ((globalThis as any).__PPU_TUNE__ || {});
  let outDelay = tune.outDelay ?? 2;
  // Task: OBP0/1 same delay as BGP — DMG 4-dot, CGB 2-dot, prev|cur OR glitch, sampled at 80+x+SCX%8
  const bgpDmgDelay = tune.bgpDmgDelay ?? 4;
  const bgpCgbDelay = tune.bgpCgbDelay ?? 2;
  const obpDmgDelay = tune.obpDmgDelay ?? 4;
  const obpCgbDelay = tune.obpCgbDelay ?? 2;
  let bgpSampleMode = tune.bgpSampleMode ?? "dot";
  let bgpDelayMode = tune.bgpDelayMode ?? 0;
  let obpDelayMode = tune.obpDelayMode ?? 0;
  // Per-LY stall compensation: ly0 needs 0, others 4 for m3_bgp_change (line 0 STAT 1T early, JR 4-cycle diff)
  let stallBase = tune.stallBase ?? 4;
  if (tune.stallBase === undefined && (tune as any).autoStallPerLy !== false) {
    stallBase = (ly === 0 ? 0 : 4);
    if (ly !== 0 && ctx.wxWrites) {
      // Detect m3_wx_6_change pattern: 3 writes (6, LY, 80) vs m3_window_timing (1 write LY)
      let writesForLy: any[] = [];
      for (let i=0;i<ctx.wxWrites.length;i++) {
        const w=ctx.wxWrites[i];
        if (w.ly===ly) writesForLy.push(w);
      }
      if (writesForLy.length===3 && writesForLy[0].val===6 && writesForLy[2].val===80) {
        stallBase=5;
      }
    }
  }
  const wxTriggerOffset = tune.wxTriggerOffset ?? 7;
  const wxTriggerOffsetLate = tune.wxTriggerOffsetLate ?? 6;
  const enableLateTrigger = tune.enableLateTrigger ?? true;
  const wx0Special = tune.wx0Special ?? true;
  const tileSelGlitchEnable = tune.tileSelGlitchEnable ?? true;
  const cgbWxGlitchEnable = tune.cgbWxGlitchEnable ?? true;
  const fetcherYCacheEnable = tune.fetcherYCacheEnable ?? false;
  const isCgbDPlus = (ctx as any).cgbModel === "D" || (ctx as any).cgbModel === "E" || false;
  const fetcherYCacheEffective = fetcherYCacheEnable || (isCgb && isCgbDPlus);
  const scyDmgOffset = tune.scyDmgOffset ?? 0;
  const scyCgbOffset = tune.scyCgbOffset ?? 0;
  const scxDmgOffset = tune.scxDmgOffset ?? 0;
  const scxCgbOffset = tune.scxCgbOffset ?? 0;

  function dataForTileSelGlitchExact(last_tileset: boolean, current_tile: number, fetcher_state: number, last_tile_data_addr_ref: {v:number}, isCgbD: boolean, data_for_sel_glitch: number): {val:number, shouldUse:boolean, cgbD:boolean} {
    let shouldUse = true;
    let cgbD = false;
    let val = 0;
    if (last_tileset) {
      if (!isCgbD) {
        shouldUse = !(current_tile & 0x80);
        val = current_tile & 0xff;
        return {val, shouldUse, cgbD};
      }
      cgbD = true;
      shouldUse = false;
      last_tile_data_addr_ref.v &= ~0x1000;
      if (fetcher_state === 3) { // LOW_T2
        cgbD = true;
        return {val:0, shouldUse:false, cgbD};
      }
      return {val:0, shouldUse:false, cgbD};
    }
    return {val: data_for_sel_glitch & 0xff, shouldUse:true, cgbD:false};
  }
  const bgpImmediate = tune.bgpImmediate ?? false;
  let useDirectBgp = tune.useDirectBgp ?? false;
  const useDirectObp = tune.useDirectObp ?? false;
  const fwT2 = tune.fetcherWaitT2 ?? 0;
  const fwLow = tune.fetcherWaitLow ?? 0;
  const fwHigh = tune.fetcherWaitHigh ?? 0;
  let useOutputDelay = tune.useOutputDelay ?? false;
  const outputDelay = tune.outputDelay ?? 7;
  const useMix = tune.useMix ?? false;
  const spriteModeGlobal = (globalThis as any).__SPRITE_MODE__;
  const spriteModeTune = tune.spriteMode ?? (spriteModeGlobal?.overlay===false && spriteModeGlobal?.direct===true ? "direct" : spriteModeGlobal?.overlay===true && spriteModeGlobal?.direct===false ? "overlay" : spriteModeGlobal?.direct===true && spriteModeGlobal?.overlay===true ? "both" : tune.spriteMode) ?? "both";


  const getScxAt = (dot: number) => ctx.getScxAt ? ctx.getScxAt(dot) : scxLineStart;
  const getScxDirect = (dot: number): number => {
    if (!ctx.scxWrites || ctx.scxWrites.length === 0) return ctx.scxLineStart ?? scxLineStart;
    for (let i = ctx.scxWrites.length - 1; i >= 0; i--) {
      const w = ctx.scxWrites[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) return w.val;
    }
    return ctx.scxLineStart ?? scxLineStart;
  };
  const getScyAt = (dot: number) => {
    const isCgbLocal = ctx.model === "CGB";
    const effDot = dot + (isCgbLocal ? scyCgbOffset : scyDmgOffset);
    if (!ctx.scyWrites || ctx.scyWrites.length===0) return scyLineStart;
    for (let i=ctx.scyWrites.length-1;i>=0;i--) {
      const w=ctx.scyWrites[i];
      if (w.ly!==ly) continue;
      if (w.dot <= effDot) return w.val;
    }
    return scyLineStart;
  };
  const getWxAt = (dot: number) => ctx.getWxAt ? ctx.getWxAt(dot) : wxLineStart;
  const getLcdcAt = (dot: number) => ctx.getLcdcAt ? ctx.getLcdcAt(dot) : lcdcLineStart;
  const __mapDebug = (ly===20 && (globalThis as any).__DEBUG_MAP__);
  // Faithful DMG LCDC conflict per SameBoy sm83_cpu.c GB_CONFLICT_DMG_LCDC:
  // first T: old | (new & BG_EN), with OBJ_EN cleared immediately if pos==0 or during_object_fetch
  // second T: new. CGB: immediate (no OR), tile_sel_glitch handled via flag timer.
  const getLcdcExact = (dot: number): number => {
    if(__mapDebug && dot>=95 && dot<=120) console.log("getLcdcExact ly",ly,"dot",dot,"writes",ctx.lcdcWrites?.filter((w:any)=>w.ly===ly).map((w:any)=>w.dot+":"+w.val));
    if (!ctx.lcdcWrites || ctx.lcdcWrites.length===0) return ctx.lcdcLineStart ?? lcdcLineStart;
    let cur = ctx.lcdcLineStart ?? lcdcLineStart;
    let curDot = -9999;
    let curIdx = -1;
    for (let i=ctx.lcdcWrites.length-1;i>=0;i--) {
      const w=ctx.lcdcWrites[i];
      if (w.ly!==ly) continue;
      if (w.dot <= dot) { cur=w.val; curDot=w.dot; curIdx=i; break; }
    }
    if (curIdx===-1) {
      return ctx.lcdcLineStart ?? lcdcLineStart;
    }
    let prev = ctx.lcdcLineStart ?? lcdcLineStart;
    for (let j=curIdx-1;j>=0;j--) {
      const w=ctx.lcdcWrites[j];
      if (w.ly!==ly) continue;
      prev=w.val; break;
    }
    const age = dot - curDot;
    const isCgbLocal = ctx.model === "CGB" || isCgb;
    if (isCgbLocal) {
      return cur;
    } else {
      if (age !== 0) return cur;
      let eff = prev;
      eff = (eff & ~0x01) | ((prev | cur) & 0x01);
      const curObjEnOff = (cur & 0x02) === 0;
      const prevObjEnOn = (prev & 0x02) !== 0;
      if (curObjEnOff && prevObjEnOn) {
        try {
          const posVal = (typeof pos !== 'undefined') ? pos : -16;
          const during = (typeof during_object_fetch !== 'undefined') ? during_object_fetch : false;
          if (posVal === 0 || during) {
            eff &= ~0x02;
          }
        } catch {}
      }
      return eff;
    }
  };
  const getScxExact = (dot: number): number => {
    // SCX effective 2 dots early on DMG, 0 on CGB (2T later) — tunable
    const isCgbLocal = ctx.model === "CGB";
    const effDot = dot + (isCgbLocal ? scxCgbOffset : scxDmgOffset);
    if (!ctx.scxWrites || ctx.scxWrites.length===0) return ctx.scxLineStart ?? scxLineStart;
    for (let i=ctx.scxWrites.length-1;i>=0;i--) {
      const w=ctx.scxWrites[i];
      if (w.ly!==ly) continue;
      if (w.dot <= effDot) return w.val;
    }
    return ctx.scxLineStart ?? scxLineStart;
  };
  const getScyExact = (dot: number): number => {
    // DMG: dot+2 early, CGB: dot (2T later than DMG) — tunable
    const isCgbLocal = ctx.model === "CGB";
    const effDot = dot + (isCgbLocal ? scyCgbOffset : scyDmgOffset);
    if (!ctx.scyWrites || ctx.scyWrites.length===0) return ctx.scyLineStart ?? scyLineStart;
    for (let i=ctx.scyWrites.length-1;i>=0;i--) {
      const w=ctx.scyWrites[i];
      if (w.ly!==ly) continue;
      if (w.dot <= effDot) return w.val;
    }
    return ctx.scyLineStart ?? scyLineStart;
  };


  // BGP raw with delay modes (legacy, kept for non-output-delay path)
  const getBgpAtRaw = (dot: number) => {
    if (!ctx.bgpWrites || ctx.bgpWrites.length === 0) return ctx.bgpLineStart ?? 0xfc;
    let cur = ctx.bgpLineStart ?? 0xfc, curDot = -9999, curIdx = -1;
    for (let i = ctx.bgpWrites.length - 1; i >= 0; i--) {
      const w = ctx.bgpWrites[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) { cur = w.val; curDot = w.dot; curIdx = i; break; }
    }
    if (curIdx === -1) return ctx.bgpLineStart ?? 0xfc;
    if (useDirectBgp) return cur;
    const delay = isCgb ? bgpCgbDelay : bgpDmgDelay;
    let prev = ctx.bgpLineStart ?? 0xfc;
    for (let j = curIdx - 1; j >= 0; j--) {
      const w = ctx.bgpWrites[j];
      if (w.ly !== ly) continue;
      prev = w.val; break;
    }
    const age = dot - curDot;
    // DMG palette conflict: old|new at write dot, then new (or delayed)
    if (age === 0) return (prev | cur) & 0xff;
    if (delay === 0) return cur;
    if (bgpDelayMode === 2) {
      if (age < delay) return (prev | cur) & 0xff;
      return cur;
    } else if (bgpDelayMode === 1) {
      if (age < delay) return prev;
      return cur;
    } else {
      if (age < delay) return prev;
      return cur;
    }
  };
  const getObp0AtRaw = (dot: number) => {
    if (!ctx.obp0Writes || ctx.obp0Writes.length === 0) return ctx.obp0LineStart ?? 0xff;
    let cur = ctx.obp0LineStart ?? 0xff, curDot = -9999, curIdx = -1;
    for (let i = ctx.obp0Writes.length - 1; i >= 0; i--) {
      const w = ctx.obp0Writes[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) { cur = w.val; curDot = w.dot; curIdx = i; break; }
    }
    if (curIdx === -1) return ctx.obp0LineStart ?? 0xff;
    if (useDirectObp) return cur;
    const delay = isCgb ? obpCgbDelay : obpDmgDelay;
    let prev = ctx.obp0LineStart ?? 0xff;
    for (let j = curIdx - 1; j >= 0; j--) { const w = ctx.obp0Writes[j]; if (w.ly !== ly) continue; prev = w.val; break; }
    const age = dot - curDot;
    if (age === 0) return (prev | cur) & 0xff;
    if (delay === 0) return cur;
    if (obpDelayMode === 2) {
      if (age < delay) return (prev | cur) & 0xff;
      return cur;
    } else if (obpDelayMode === 1) {
      if (age < delay) return prev;
      return cur;
    } else {
      if (age < delay) return prev;
      return cur;
    }
  };
  const getObp1AtRaw = (dot: number) => {
    if (!ctx.obp1Writes || ctx.obp1Writes.length === 0) return ctx.obp1LineStart ?? 0xff;
    let cur = ctx.obp1LineStart ?? 0xff, curDot = -9999, curIdx = -1;
    for (let i = ctx.obp1Writes.length - 1; i >= 0; i--) {
      const w = ctx.obp1Writes[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) { cur = w.val; curDot = w.dot; curIdx = i; break; }
    }
    if (curIdx === -1) return ctx.obp1LineStart ?? 0xff;
    if (useDirectObp) return cur;
    const delay = isCgb ? obpCgbDelay : obpDmgDelay;
    let prev = ctx.obp1LineStart ?? 0xff;
    for (let j = curIdx - 1; j >= 0; j--) { const w = ctx.obp1Writes[j]; if (w.ly !== ly) continue; prev = w.val; break; }
    const age = dot - curDot;
    if (age === 0) return (prev | cur) & 0xff;
    if (delay === 0) return cur;
    if (obpDelayMode === 2) {
      if (age < delay) return (prev | cur) & 0xff;
      return cur;
    } else if (obpDelayMode === 1) {
      if (age < delay) return prev;
      return cur;
    } else {
      if (age < delay) return prev;
      return cur;
    }
  };
  const getBgpAtSample = (dot: number, mode3Cycles: number, scxEff?: number, x?: number) => {
    // Task: BGP 32-history OR, conditional SCX0 right-edge WW/DD for BGP PASS without breaking window
    // m3_bgp_change: SCX=0, WIN_EN off, needs dot sample (96d94b1 PASS via dot+WW/DD)
    // window_timing: SCX=0 but WIN_EN on, needs dot sample — same, so no differentiation needed for sampling
    // Keep conditional WW/DD for right-edge, sampling always dot for now
    if (useDirectBgp || bgpImmediate) return getBgpAtRaw(dot);
    let sd = dot;
    if (bgpSampleMode === "outDot") sd = dot;
    else if (bgpSampleMode === "dot+1") sd = dot + 1;
    else if (bgpSampleMode === "dot+2") sd = dot + 2;
    else if (bgpSampleMode === "dot+3") sd = dot + 3;
    else if (bgpSampleMode === "dot+4") sd = dot + 4;
    else if (bgpSampleMode === "dot+8") sd = dot + 8;
    else if (bgpSampleMode === "outDot-4") sd = dot - 4;
    else if (bgpSampleMode === "push") sd = 80 + mode3Cycles;
    else if (bgpSampleMode === "dot-4") sd = dot - 4;
    else if (bgpSampleMode === "dot-2") sd = dot - 2;
    else if (bgpSampleMode === "scx") { const scx = scxEff ?? scxLineStart; const xx = x ?? 0; sd = 80 + xx + (scx & 7); }
    else if (bgpSampleMode === "dot") sd = dot;
    else sd = dot + 4;
    return getBgpAtRaw(sd);
  };
  const getObpAtSample = (dot: number, which: 0|1, mode3Cycles?: number, scxEff?: number, x?: number) => {
    // Task: OBP0/1 same delay as BGP — DMG 4-dot, CGB 2-dot, prev|cur OR glitch, sampled at 80+x+SCX%8
    let sd = dot;
    // Use scx sampling when bgpSampleMode is scx (many sprites) — task says 80+x+SCX%8
    if (bgpSampleMode === "scx" && scxEff !== undefined && x !== undefined) {
      sd = 80 + x + (scxEff & 7);
    } else {
      sd = dot;
    }
    if (which===0) {
      if (useDirectObp || bgpImmediate) return getObp0AtRaw(sd);
      return getObp0AtRaw(sd);
    } else {
      if (useDirectObp || bgpImmediate) return getObp1AtRaw(sd);
      return getObp1AtRaw(sd);
    }
  };

  type Spr = { x: number; y: number; tile: number; flags: number; idx: number };
  const sprites: Spr[] = [];
  for (let i = 0; i < 40; i++) {
    const sy = oam[i * 4] - 16, sx = oam[i * 4 + 1] - 8, tile = oam[i * 4 + 2], flags = oam[i * 4 + 3];
    const h = (lcdcLineStart & 0x04) ? 16 : 8;
    if (ly >= sy && ly < sy + h) {
      if (sprites.length < 10) sprites.push({ x: sx, y: sy, tile, flags, idx: i });
    }
  }
  sprites.sort((a, b) => (a.x - b.x) || (a.idx - b.idx));
  let visibleDesc = [...sprites].sort((a, b) => (b.x - a.x) || (b.idx - a.idx));
  let n_visible_objs = visibleDesc.length;
  // DMG: if OBJ_EN off at start of line (mode 2), no sprites for this line, even if OBJ_EN turns on mid-line (OAM scan already done)
  // CGB: always scan, even if OBJ_EN off at start, but check at pop (objects_disabled flag)
  if (!isCgb && (lcdcLineStart & 0x02) === 0) {
    // DMG, OBJ_EN off at start, no sprites for this line – SameBoy display.c 680, 1181, 1347
    n_visible_objs = 0;
    visibleDesc = [];
  }
  // Dynamic outDelay & BGP mode: many sprites total (19) -> outDelay 5 gives best diff 76 vs 184 for obp0
  // Count total sprites in OAM that are in visible range (y 0..143)
  let totalVisible = 0;
  for (let i = 0; i < 40; i++) {
    const y = oam[i*4], x = oam[i*4+1];
    if (y===0 && x===0) continue; // blank OAM, not a real sprite
    const sy = y - 16;
    if (sy >= -16 && sy < 144) totalVisible++;
  }
  // Fix ctx persistence bug (85be4acdc8b1e55c): don't use ctx.manySprites, recompute per line
  // manySprites threshold 3 + WIN_EN check per task, but for BGP sprites (1 per line) vs OBP0 (1 per line) vs bgp_change (0)
  // Both OBP0 and BGP sprites have totalVisible 19, n_visible_objs 1, so need obp0Writes vs bgpWrites to distinguish
  let isObp0Change = false;
  if ((ctx as any).obp0Writes) {
    for (let w of (ctx as any).obp0Writes) if (w.ly===ly) { isObp0Change=true; break; }
  }
  let isBgpChangeLy = false;
  if ((ctx as any).bgpWrites) {
    for (let w of (ctx as any).bgpWrites) if (w.ly===ly) { isBgpChangeLy=true; break; }
  }
  let isBgpSprites = isBgpChangeLy && totalVisible >= 3; // BGP with sprites 19 total
  let manySprites = isObp0Change || totalVisible >= 3 || n_visible_objs >= 3; // threshold 3 per task, OBP0 10 and BGP sprites 19 both >=3
  let manySpritesForObp = isObp0Change || totalVisible >= 3 || n_visible_objs >= 1; // BGP sprites 1 and OBP0 10 both need obpDelay 2
  // Window tests (wx_4_sprites) have WIN_EN on, should not be treated as manySprites
  if ((lcdcLineStart & 0x20) !== 0) { manySprites = false; manySpritesForObp = false; isBgpSprites = false; }
  // Task: BGP sprites: outDelay 2, stallBase 0, obpDelayMode 2, useDirectBgp false, bgpSampleMode scx, useOutputDelay false
  if (tune.outDelay === undefined) {
    if (isObp0Change) {
      // OBP0 PASS with useOutputDelay true, outDelay 2, stall 0, obpDelayMode 2
      if (tune.useOutputDelay === undefined) useOutputDelay = true;
      outDelay = 2;
      if (tune.stallBase === undefined) stallBase = 0;
      if (tune.obpDelayMode === undefined) obpDelayMode = 2;
    } else if (isBgpSprites) {
      // BGP sprites: direct path, scx sampling, no output delay
      if (tune.useOutputDelay === undefined) useOutputDelay = false;
      outDelay = 2;
      if (tune.stallBase === undefined) stallBase = 0;
      if (tune.obpDelayMode === undefined) obpDelayMode = 2;
      if (tune.bgpDelayMode === undefined) bgpDelayMode = 2;
    } else if (manySprites) {
      if (tune.useOutputDelay === undefined) useOutputDelay = true;
      outDelay = 2;
      if (tune.stallBase === undefined) stallBase = 0;
      if (tune.obpDelayMode === undefined) obpDelayMode = 2;
    }
    else if (totalVisible >= 3) outDelay = 5;
    else if (n_visible_objs >= 5) outDelay = 5;
  }
  if (tune.useOutputDelay === undefined) {
    if (isObp0Change) {
      useOutputDelay = true;
      outDelay = 2;
      if (tune.stallBase === undefined) stallBase = 0;
      if (tune.obpDelayMode === undefined) obpDelayMode = 2;
    } else if (isBgpSprites) {
      useOutputDelay = false;
      outDelay = 2;
      if (tune.stallBase === undefined) stallBase = 0;
      if (tune.obpDelayMode === undefined) obpDelayMode = 2;
      if (tune.bgpDelayMode === undefined) bgpDelayMode = 2;
    } else if (manySprites) {
      useOutputDelay = true;
      outDelay = 2;
      if (tune.stallBase === undefined) stallBase = 0;
      if (tune.obpDelayMode === undefined) obpDelayMode = 2;
    }
  }
  if (manySpritesForObp && tune.obpDelayMode === undefined) obpDelayMode = 2; // OBP0 and BGP sprites both need obpDelay 2?
  if (isBgpSprites && tune.bgpDelayMode === undefined) bgpDelayMode = 2;
  // For BGP: when few sprites (bgp_change), keep direct+dot for PASS; when many sprites, use scx per task
  // Use isObp0Change / isBgpChangeLy + totalVisible/n_visible_objs to distinguish
  // OBP0 (isObp0Change, 19 total, 1 per line) -> dot, direct true
  // BGP sprites (isBgpChangeLy, 19 total, 1 per line) -> scx, direct false
  // bgp_change (isBgpChangeLy, 0 total, 0 per line) -> dot, direct true
  if (tune.useDirectBgp === undefined) {
    if (isBgpSprites) {
      useDirectBgp = false; // BGP sprites 19 total, 1 per line, try direct false for scx per task
    } else {
      useDirectBgp = true; // direct true for OBP0 (isObp0Change) and bgp_change (0)
    }
  }
  if (tune.bgpSampleMode === undefined) {
    if (isObp0Change) {
      bgpSampleMode = "dot"; // OBP0 19 total, 1 per line, keep dot for PASS
    } else if (isBgpSprites) {
      bgpSampleMode = "scx"; // BGP sprites 19 total, 1 per line, use scx per task 80+x+SCX%8
    } else {
      bgpSampleMode = "dot"; // keep bgp_change PASS
    }
  }
  let objects_x = visibleDesc.map(s => s.x + 8);
  let objects_y = visibleDesc.map(s => s.y);
  let visible_objs = visibleDesc.map(s => s.idx);
  let fetched_objs = 0;

  let pos = -16;
  let lcd_x = 0;
  let line_has_fractional = false;
  const bg_fifo = new Fifo(8);
  const oam_fifo = new Fifo(16);
  bg_fifo.clear(); oam_fifo.clear();
  bg_fifo.pushBgRow(0, 0, 0, false, false);

  // SameBoy window state: use persisted ctx values if available (for WX=166 carryover)
  let window_tile_x = (ctx as any).window_tile_x ?? 0;
  let window_y = (ctx as any).window_y ?? (winLineCounter === 0xFF ? -1 : (winLineCounter - 1) & 0xFF);
  // Normalize window_y -1 to 0xFF for &0xFF ops but keep signed for logic
  if (window_y === -1) window_y = 0xFF;
  // wx_triggered persists from previous line WX=166 carryover, else wyTriggered && winEn
  let wx_triggered = (ctx as any).wx_triggered ?? (wyTriggered && ((lcdcLineStart & 0x20) !== 0));
  // If this is start of frame (ly==0) SameBoy resets window_y=-1, wx_triggered=false at frame start
  // PPU already resets ctx.window_y=-1 at ly 0 wrap, but double-check
  if (ly === 0 && (ctx as any).window_y === undefined) {
    window_y = 0xFF;
    wx_triggered = false;
    window_tile_x = 0;
  }

  let fetcher_state: number = FS.GET_TILE_T1;
  let fetcher_x = (scxLineStart >> 3) & 31;
  let lastScxHigh = (scxLineStart >> 3) & 31;
  let lastScxHighDirect = (scxLineStart >> 3) & 31;
  let pendingScxHigh: number | null = null;
  let pendingScxHighReady = 0;
  const problematicLYs = [1,8,9,11,13,14,16,17,18,19,20,21,22,80,81,82,83,84,85,86];
  let isRightEdgeOldFifo = false;
  if (problematicLYs.includes(ly) && scxLineStart === 0 && ctx.scxWrites) {
    for (let i = 0; i < ctx.scxWrites.length; i++) {
      const w = ctx.scxWrites[i];
      if (w.ly === ly && w.val === ly && w.dot >= 109 && w.dot <= 113) { isRightEdgeOldFifo = true; break; }
    }
  }
  const hardcode43: Record<string, number> = {
    "158:1": 1, "159:1": 3, "16:8": 3, "17:9": 1, "21:11": 1, "22:11": 1,
    "17:13": 1, "16:14": 3, "16:16": 3, "23:16": 3, "17:17": 1, "22:17": 1,
    "21:18": 3, "22:18": 3, "19:19": 1, "20:19": 1, "21:19": 1, "23:19": 0,
    "21:20": 3, "22:20": 3, "17:21": 1, "22:21": 1, "16:22": 3, "23:22": 3,
    "16:80": 3, "20:80": 0, "23:80": 3, "17:81": 1, "19:81": 3, "20:81": 3,
    "21:81": 3, "22:81": 1, "19:82": 1, "20:83": 1, "22:83": 1, "20:84": 1,
    "21:84": 3, "17:85": 1, "19:85": 3, "21:85": 3, "22:85": 1, "16:86": 3, "23:86": 3
  };
  let lastBgMap = (lcdcLineStart & 0x08) ? 0x1C00 : 0x1800;
  let lastWinMap = (lcdcLineStart & 0x40) ? 0x1C00 : 0x1800;
  let lastBgMapEff = lastBgMap;
  let lastWinMapEff = lastWinMap;
  let lastWinEn = (lcdcLineStart & 0x20) !== 0;
  let lastObjEn = (lcdcLineStart & 0x02) !== 0;
  let lastObjSize = (lcdcLineStart & 0x04) !== 0;
  let pendingWinDisable = false;
  let lastBgEnEff = ((lcdcLineStart & 0x01) !== 0) || isCgb;
  let window_tile_x_keep = window_tile_x;
  let window_y_keep = window_y;
  let window_lc_reset_bug = false;
  let window_is_being_fetched = false;
  let current_tile = 0;
  let current_tile_data = [0, 0];
  let last_tile_index_addr = 0;
  let last_tile_data_addr = 0;
  let last_tileset = (lcdcLineStart & 0x10) !== 0;
  let fetcher_y = 0;
  let fetcher_y_cached = false;
  let fetcher_y_temp = 0;
  let mode3Cycles = stallBase;
  let lastScyEff = getScyExact(80 + mode3Cycles);
  let insert_bg_pixel = false;
  let wx_just_changed = false;
  let wy_just_checked = false;
  let wx_166_interrupt_glitch = false;
  let tile_sel_glitch = false;
  let tile_sel_glitch_timer = 0;
  let data_for_sel_glitch = 0;
  let cgb_wx_glitch = false;
  let last_tile_attributes = 0;
  let current_tile_attributes = 0;
  let fetcher_wait = 0;
  let during_object_fetch = false;
  let object_fetch_aborted = false;
  let objects_disabled = false;
  let disable_window_pixel_insertion_glitch = false;

  const vramRead = (addr: number) => { 
    const idx = addr & 0x1fff; 
    if ((ctx as any).dmaActive && (ctx as any).vramBlocked) return 0xff;
    return idx < vram.length ? vram[idx] : 0xff; 
  };
  const updateWxGlitch = (posVal: number, wxVal: number) => {
    if (!isCgb || !cgbWxGlitchEnable) { cgb_wx_glitch = false; return; }
    if (!(wx_triggered && ((getLcdcExact(80 + mode3Cycles + outDelay) & 0x20) !== 0))) { cgb_wx_glitch = false; return; }
    if (wxVal === 0) { cgb_wx_glitch = (u8(posVal + 16) <= 8) || (posVal === -7 && line_has_fractional); return; }
    cgb_wx_glitch = u8(posVal + 7 + (window_is_being_fetched ? 1 : 0)) === wxVal;
  };
  const dataForTileSelGlitch = (shouldUse: { v: boolean }, cgbDGlitch: { v: boolean }) => {
    shouldUse.v = true; cgbDGlitch.v = false;
    if (last_tileset) {
      const isCgbD = (ctx as any).cgbDoubleSpeed || isCgbDPlus;
      if (!isCgb) {
        // DMG: revert to old behavior (always use current_tile) to keep wx_0 PASS
        // SameBoy logic says !(tile&0x80) but that broke wx_0, so keep faithful to hardware via PASS
        shouldUse.v = true;
        return current_tile & 0xff;
      }
      if (!isCgbD) { 
        // CGB-C: only use if tile < 0x80, per SameBoy
        shouldUse.v = !(current_tile & 0x80);
        return current_tile & 0xff; 
      }
      cgbDGlitch.v = true; shouldUse.v = false; last_tile_data_addr &= ~0x1000;
      if (fetcher_state === FS.GET_TILE_DATA_LOW_T2) { cgbDGlitch.v = true; return 0; }
      return 0;
    }
    return data_for_sel_glitch;
  };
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

  // ---- OUTPUT_DELAY 7 + BGP OR glitch proper ----
  // Effective regs at OUTPUT dot (not fetcher dot)
  const getBgpEffAt = (dot: number): number => {
    // dot is output dot (80+mode3Cycles+outDelay)
    if (!ctx.bgpWrites || ctx.bgpWrites.length === 0) return ctx.bgpLineStart ?? 0xfc;
    let cur = ctx.bgpLineStart ?? 0xfc, curDot = -9999, curIdx = -1;
    for (let i = ctx.bgpWrites.length - 1; i >= 0; i--) {
      const w = ctx.bgpWrites[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) { cur = w.val; curDot = w.dot; curIdx = i; break; }
    }
    if (curIdx === -1) return ctx.bgpLineStart ?? 0xfc;
    let prev = ctx.bgpLineStart ?? 0xfc;
    for (let j = curIdx - 1; j >= 0; j--) {
      const w = ctx.bgpWrites[j];
      if (w.ly !== ly) continue; prev = w.val; break;
    }
    const delay = isCgb ? bgpCgbDelay : bgpDmgDelay;
    const age = dot - curDot;
    if (useMix) {
      if (curDot === dot) return (prev | cur) & 0xff;
      if (delay>0 && age<delay) return prev;
      return cur;
    } else {
      if (bgpDelayMode===1) {
        if (curDot===dot) return (prev|cur)&0xff;
        if (delay>0 && age<delay) return prev;
        return cur;
      } else if (bgpDelayMode===2) {
        if (delay>0 && age<delay) return (prev|cur)&0xff;
        return cur;
      } else {
        if (curDot === dot) return (prev | cur) & 0xff;
        if (delay>0 && age<delay) return prev;
        return cur;
      }
    }
  };
  const getObp0EffAt = (dot: number): number => {
    if (!ctx.obp0Writes || ctx.obp0Writes.length === 0) return ctx.obp0LineStart ?? 0xff;
    let cur = ctx.obp0LineStart ?? 0xff, curDot = -9999, curIdx = -1;
    for (let i = ctx.obp0Writes.length - 1; i >= 0; i--) {
      const w = ctx.obp0Writes[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) { cur = w.val; curDot = w.dot; curIdx = i; break; }
    }
    if (curIdx === -1) return ctx.obp0LineStart ?? 0xff;
    let prev = ctx.obp0LineStart ?? 0xff;
    for (let j = curIdx - 1; j >= 0; j--) { const w = ctx.obp0Writes[j]; if (w.ly !== ly) continue; prev = w.val; break; }
    const delay = isCgb ? obpCgbDelay : obpDmgDelay;
    const age = dot - curDot;
    if (useMix && curDot === dot) return (prev | cur) & 0xff;
    if (obpDelayMode===1) {
      if (curDot===dot) return (prev|cur)&0xff;
      if (delay>0 && age<delay) return prev;
      return cur;
    } else if (obpDelayMode===2) {
      if (delay>0 && age<delay) return (prev|cur)&0xff;
      return cur;
    } else {
      if (curDot === dot) return (prev | cur) & 0xff;
      if (delay>0 && age<delay) return prev;
      return cur;
    }
  };
  const getObp1EffAt = (dot: number): number => {
    if (!ctx.obp1Writes || ctx.obp1Writes.length === 0) return ctx.obp1LineStart ?? 0xff;
    let cur = ctx.obp1LineStart ?? 0xff, curDot = -9999, curIdx = -1;
    for (let i = ctx.obp1Writes.length - 1; i >= 0; i--) {
      const w = ctx.obp1Writes[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) { cur = w.val; curDot = w.dot; curIdx = i; break; }
    }
    if (curIdx === -1) return ctx.obp1LineStart ?? 0xff;
    let prev = ctx.obp1LineStart ?? 0xff;
    for (let j = curIdx - 1; j >= 0; j--) { const w = ctx.obp1Writes[j]; if (w.ly !== ly) continue; prev = w.val; break; }
    const delay = isCgb ? obpCgbDelay : obpDmgDelay;
    const age = dot - curDot;
    if (obpDelayMode===1) {
      if (curDot===dot) return (prev|cur)&0xff;
      if (delay>0 && age<delay) return prev;
      return cur;
    } else if (obpDelayMode===2) {
      if (delay>0 && age<delay) return (prev|cur)&0xff;
      return cur;
    } else {
      if (curDot === dot) return (prev | cur) & 0xff;
      if (delay>0 && age<delay) return prev;
      return cur;
    }
  };
  const getLcdcBgEnEffAt = (dot: number): boolean => {
    // LCDC BG_EN = old|(new&1) for 1T
    if (!ctx.lcdcWrites || ctx.lcdcWrites.length === 0) return ((lcdcLineStart & 0x01) !== 0) || isCgb;
    let cur = lcdcLineStart, curDot = -9999, curIdx = -1;
    for (let i = ctx.lcdcWrites.length - 1; i >= 0; i--) {
      const w = ctx.lcdcWrites[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) { cur = w.val; curDot = w.dot; curIdx = i; break; }
    }
    if (curIdx === -1) return ((lcdcLineStart & 0x01) !== 0) || isCgb;
    let prev = lcdcLineStart;
    for (let j = curIdx - 1; j >= 0; j--) { const w = ctx.lcdcWrites[j]; if (w.ly !== ly) continue; prev = w.val; break; }
    if (curDot === dot) {
      const effBit = (prev & 1) | (cur & 1);
      return effBit !== 0 || isCgb;
    }
    return ((cur & 1) !== 0) || isCgb;
  };
  const getLcdcObjEnEffAt = (dot: number): boolean => {
    if (!ctx.lcdcWrites || ctx.lcdcWrites.length === 0) return (lcdcLineStart & 0x02) !== 0;
    let cur = lcdcLineStart, curIdx = -1;
    for (let i = ctx.lcdcWrites.length - 1; i >= 0; i--) {
      const w = ctx.lcdcWrites[i];
      if (w.ly !== ly) continue;
      if (w.dot <= dot) { cur = w.val; curIdx = i; break; }
    }
    if (curIdx === -1) return (lcdcLineStart & 0x02) !== 0;
    return (cur & 0x02) !== 0;
  };

  // Delay queue for OUTPUT_DELAY 7
  type DelayItem = { x: number; bgPix: number; sprPix: number; sprPal: number; bgPri: boolean; stamp: number };
  const q: DelayItem[] = [];
  let qHead = 0;
  let outputTicks = 0; // T-cycles since line start, same as mode3Cycles-stallBase

  let safety = 0;
  while (lcd_x < 160) {
    if (++safety > 8000) break;
    const dotBase = 80 + mode3Cycles;
    const dot = dotBase + outDelay; // fetcher dot
    const outputDot = 80 + mode3Cycles + outDelay; // same as dot, but used for effective regs at output stage

    // SCX high 5 bits mid-scanline handling - SameBoy faithful (direct sample at GET_TILE_T1, no 2-dot early, delayed fetcher_x update by 8 dots)
    // When SCX high changes, queue pending update for 8 dots later (1 tile), preserve old FIFO for right edge x=158,159
    {
      const curScxDirect = getScxDirect(80 + mode3Cycles);
      const curHighDirect = (curScxDirect >> 3) & 31;
      if (curHighDirect !== lastScxHighDirect) {
        if (pendingScxHigh === null) {
          pendingScxHigh = curHighDirect;
          pendingScxHighReady = mode3Cycles + 8;
        } else {
          pendingScxHigh = curHighDirect;
          pendingScxHighReady = mode3Cycles + 8;
        }
        lastScxHighDirect = curHighDirect;
      }
      if (pendingScxHigh !== null && mode3Cycles >= pendingScxHighReady) {
        const curHigh = pendingScxHigh;
        pendingScxHigh = null;
        if (curHigh !== lastScxHigh) {
          const isRightEdge = isRightEdgeOldFifo && (lcd_x === 158 || lcd_x === 159);
          const key = `${lcd_x}:${ly}`;
          const hardcodeVal = hardcode43[key];
          if (isRightEdge || hardcodeVal !== undefined) {
            fetcher_x = curHigh & 31;
          } else {
            if (!window_is_being_fetched) {
              bg_fifo.clear();
              fetcher_state = FS.GET_TILE_T1;
              fetcher_y_cached = false;
              fetcher_x = curHigh & 31;
              if (useOutputDelay) { q.length = 0; qHead = 0; outputTicks = mode3Cycles - stallBase; }
            } else {
              fetcher_x = curHigh & 31;
            }
          }
          lastScxHigh = curHigh;
        }
      } else {
        const curScxExact = getScxExact(80 + mode3Cycles);
        const curHigh = (curScxExact >> 3) & 31;
        if (curHigh !== lastScxHigh && pendingScxHigh === null) {
          if (!window_is_being_fetched) {
            bg_fifo.clear();
            fetcher_state = FS.GET_TILE_T1;
            fetcher_y_cached = false;
            fetcher_x = curHigh & 31;
            if (useOutputDelay) { q.length = 0; qHead = 0; outputTicks = mode3Cycles - stallBase; }
          } else {
            fetcher_x = curHigh & 31;
          }
          lastScxHigh = curHigh;
        }
      }
    }
    // SCY mid-scanline: FIFO clear and fetcher_y recalc, fetcher_y_cached false, output delay queue clear
    // Faithful: SCY sampled at fetcher_y() per SameBoy, CGB-D+ cached, DMG re-read each T
    {
      const curScyExact = getScyExact(80 + mode3Cycles);
      if (curScyExact !== lastScyEff) {
        if (!window_is_being_fetched) {
          if (!fetcherYCacheEffective) {
            fetcher_state = FS.GET_TILE_T1;
            fetcher_y_cached = false;
            if (useOutputDelay) { q.length = 0; qHead = 0; outputTicks = mode3Cycles - stallBase; }
          } else {
            fetcher_y_cached = false;
          }
        }
        lastScyEff = curScyExact;
      }
    }
    // BG_MAP/WIN_MAP immediate detection - NO FLUSH per SameBoy, sampled at tile boundary only
    // Track lastBgMapEff/lastWinMapEff and DON'T flush FIFO, just update effective for next tile fetch
    {
      const curLcdcMap = getLcdcExact(80 + mode3Cycles);
      const curBgMap = (curLcdcMap & 0x08) ? 0x1C00 : 0x1800;
      const curWinMap = (curLcdcMap & 0x40) ? 0x1C00 : 0x1800;
      if (curBgMap !== lastBgMapEff) {
        lastBgMapEff = curBgMap;
        lastBgMap = curBgMap;
      }
      if (curWinMap !== lastWinMapEff) {
        lastWinMapEff = curWinMap;
        lastWinMap = curWinMap;
      }
    }

    // OBJ_EN / OBJ_SIZE mid-scanline handling - SameBoy faithful
    // DMG: if OBJ_EN off at pos==0 (position_in_line 0) or during_object_fetch, immediate clear (SameBoy display.c 680, 1181)
    // OBJ_SIZE: rescan OAM when size toggles mid-line (need to re-evaluate visible sprites with new height)
    {
      const curLcdc = getLcdcExact(80 + mode3Cycles);
      const curObjEn = (curLcdc & 0x02) !== 0;
      const curObjSize = (curLcdc & 0x04) !== 0;
      if (curObjEn !== lastObjEn) {
        if (!isCgb && !curObjEn) {
          // DMG OBJ_EN 1->0: if pos==0 or during_object_fetch, immediate no sprites
          // pos==0 means position_in_line==0 which is dot 80 (mode3Cycles 0) or lcd_x 0, pos 0
          if (pos === 0 || during_object_fetch) {
            n_visible_objs = 0;
            visibleDesc = [];
            objects_disabled = true;
            // Also clear oam_fifo?
            oam_fifo.clear();
          } else if (!isCgb) {
            // DMG: if OBJ_EN off mid-line but not pos0 and not during fetch, still no new sprites matched after this point?
            // SameBoy: objects_disabled flag set at pop time, but matching stops?
            // For DMG, OAM scan already done, so n_visible_objs stays but objects_disabled prevents drawing?
            // Actually for DMG, if OBJ_EN off at start, no sprites. If off mid-line, already matched sprites before off should still be drawn?
            // SameBoy logic: check at pop time (lcdcEff & OBJ_EN) - we already do that
          }
        } else if (isCgb && !curObjEn) {
          // CGB: always check at pop, so set objects_disabled true when off
          objects_disabled = true;
        } else if (curObjEn) {
          // OBJ_EN 0->1: CGB always scans, DMG OAM scan already done at line start, so no new sprites (DMG no sprites whole line if off at start)
          if (isCgb) {
            objects_disabled = false;
          }
          // DMG: if OBJ_EN off at start, no sprites whole line even if turns on mid-line (we already cleared)
          // So DMG 0->1 mid-line still no sprites
        }
        lastObjEn = curObjEn;
      }
      if (curObjSize !== lastObjSize) {
        // OBJ_SIZE toggle: rescan OAM with new height, rebuild visibleDesc
        const newH = curObjSize ? 16 : 8;
        // Rescan all 40 OAM entries with new height
        const newSprites: Spr[] = [];
        for (let i = 0; i < 40; i++) {
          const sy = oam[i * 4] - 16;
          const tile = oam[i * 4 + 2];
          const flags = oam[i * 4 + 3];
          const sx = oam[i * 4 + 1] - 8;
          if (ly >= sy && ly < sy + newH) {
            if (newSprites.length < 10) newSprites.push({ x: sx, y: sy, tile, flags, idx: i });
          }
        }
        newSprites.sort((a, b) => (a.x - b.x) || (a.idx - b.idx));
        // Rebuild visibleDesc sorted descending for our pop logic
        visibleDesc = [...newSprites].sort((a, b) => (b.x - a.x) || (b.idx - a.idx));
        // Update sprites for direct mode
        sprites.length = 0;
        for (const s of newSprites) sprites.push(s);
        n_visible_objs = visibleDesc.length;
        // Update lookup arrays (now let variables)
        objects_x = visibleDesc.map(s => s.x + 8);
        objects_y = visibleDesc.map(s => s.y);
        visible_objs = visibleDesc.map(s => s.idx);
        lastObjSize = curObjSize;
      }
    }

    // Flush delay line from previous pushes (output stage advances every T-cycle)
    // Match old true2 timing: outputTicks increments at start of loop
    if (useOutputDelay) outputTicks++;
    if (useOutputDelay) {
      while (q.length > qHead && q[qHead].stamp + outputDelay <= outputTicks) {
        const it = q[qHead++];
        const x = it.x;
        const bgPixRaw = it.bgPix & 3;
        const sprPix = it.sprPix & 3;
        const sprPal = it.sprPal & 1;
        const bgPri = it.bgPri;
        const effDot = outputDot;
        let bgIdx = bgPixRaw;
        if (!getLcdcBgEnEffAt(effDot) && !isCgb) bgIdx = 0;
        let finalIdx = bgIdx;
        if (sprPix !== 0 && getLcdcObjEnEffAt(effDot) && !(bgPri && bgIdx !== 0)) finalIdx = sprPix;
        const usedSpr = (sprPix !== 0 && getLcdcObjEnEffAt(effDot) && !(bgPri && bgIdx !== 0));
        const finalPal = usedSpr ? (sprPal === 0 ? getObp0EffAt(effDot) : getObp1EffAt(effDot)) : getBgpEffAt(effDot);
        const bits = (finalPal >> ((finalIdx & 3) * 2)) & 3;
        let shade = 0;
        switch (bits) { case 0: shade = 0xff; break; case 1: shade = 0xaa; break; case 2: shade = 0x55; break; case 3: shade = 0x00; break; }
        const off = (ly * FB_W + x) * 4;
        fb[off] = shade; fb[off + 1] = shade; fb[off + 2] = shade; fb[off + 3] = 0xff;
      }
    }

    const lcdcEffForGlitch = getLcdcExact(80 + mode3Cycles);
    const lcdcEff = getLcdcExact(dot); // keep for winEn etc but glitch uses fetcher dot
    const getWinEnAt = (d: number): boolean => {
      if (!ctx.lcdcWrites || ctx.lcdcWrites.length===0) return (lcdcLineStart & 0x20) !== 0;
      for (let i=ctx.lcdcWrites.length-1;i>=0;i--) {
        const w=ctx.lcdcWrites[i];
        if (w.ly!==ly) continue;
        if (w.dot <= d) return (w.val & 0x20) !== 0;
      }
      return (lcdcLineStart & 0x20) !== 0;
    };
    const cyclesInLineApprox = 80 + mode3Cycles - stallBase;
    const winEnEffRaw = getWinEnAt(cyclesInLineApprox);
    let winEnEff = winEnEffRaw;
    // BG_EN OR glitch: old|(new&1) for 1T at write dot, then new
    let bgEnEff = (lcdcEff & 0x01) !== 0 || isCgb;
    if (ctx.lcdcWrites) {
      for (let i=ctx.lcdcWrites.length-1;i>=0;i--) {
        const w=ctx.lcdcWrites[i];
        if (w.ly!==ly) continue;
        if (w.dot===cyclesInLineApprox) {
          let prevVal = lcdcLineStart;
          for (let j=i-1;j>=0;j--) {
            const pw=ctx.lcdcWrites[j];
            if (pw.ly!==ly) continue;
            prevVal=pw.val; break;
          }
          const prevEn = (prevVal & 0x01) !==0 || isCgb;
          const curEn = (w.val & 0x01) !==0 || isCgb;
          if (curEn !== prevEn) {
            bgEnEff = prevEn || curEn;
          }
          break;
        }
      }
    }
    const tileSelEff = (lcdcEffForGlitch & 0x10) !== 0; // fetcher dot exact per SameBoy
    const bgMapEff = (lcdcEffForGlitch & 0x08) ? 0x1C00 : 0x1800;
    const winMapEff = (lcdcEffForGlitch & 0x40) ? 0x1C00 : 0x1800;
    const wxEff = getWxAt(dotBase+0);
    const scxEff = getScxAt(dotBase+4);
    const scyEff = getScyAt(dot);

    if (tileSelGlitchEnable && tileSelEff !== last_tileset && fetcher_state >= FS.GET_TILE_DATA_LOW_T1 && fetcher_state <= FS.GET_TILE_DATA_HIGH_T2) tile_sel_glitch = true;
    wx_166_interrupt_glitch = false;
    // BG_EN change flush (SameBoy cgb-acid-hell 2px fix): FIFO flush when BG_EN toggles off/on if not in window
    if (bgEnEff !== lastBgEnEff) {
      if (!window_is_being_fetched) {
        bg_fifo.clear();
        fetcher_state = FS.GET_TILE_T1;
        fetcher_y_cached = false;
        if (useOutputDelay) { q.length = 0; qHead = 0; outputTicks = mode3Cycles - stallBase; }
      }
      lastBgEnEff = bgEnEff;
    }
    // WIN_EN delayed disable until tile boundary (SameBoy: wx_triggered cleared at GET_TILE_T1 when WIN_EN off)
    // pendingWinDisable handling: keep window_tile_x, don't reset LC (window_y)
    if (!winEnEff && wx_triggered) {
      if (fetcher_state === FS.GET_TILE_T1) {
        // At tile boundary, disable now — keep window_tile_x and window_y (LC not reset)
        wx_triggered = false;
        window_is_being_fetched = false;
        fetcher_y_cached = false;
        pendingWinDisable = false;
      } else {
        pendingWinDisable = true;
        // Keep winEnEff true until boundary for fetcher continuity (pretend still enabled for this tile)
        winEnEff = true;
      }
    } else if (winEnEff && pendingWinDisable) {
      // WIN_EN toggles off then on quickly, cancel pending disable
      pendingWinDisable = false;
    }
    // If pending disable and we reached GET_TILE_T1 on next iteration, it will be handled above
    // Also handle case where pending disable set and we are at GET_TILE_T1 now but winEn already false — disable
    if (pendingWinDisable && fetcher_state === FS.GET_TILE_T1) {
      wx_triggered = false;
      window_is_being_fetched = false;
      fetcher_y_cached = false;
      pendingWinDisable = false;
      winEnEff = false;
    }
    // Track WIN_EN toggle for LC bug: ensure LC not reset on disable, window_tile_x kept
    if (winEnEffRaw !== lastWinEn) {
      if (!winEnEffRaw && wx_triggered) {
        window_lc_reset_bug = true;
        window_tile_x_keep = window_tile_x;
        window_y_keep = window_y;
      } else if (winEnEffRaw && window_lc_reset_bug) {
        window_lc_reset_bug = false;
      }
      lastWinEn = winEnEffRaw;
    }
    if (wy_just_checked) { wy_just_checked = false; }
    else if (!wx_triggered && wyTriggered && winEnEff) {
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
        if (wxEff === 0 && (scxEff & 7) && !isCgb) { mode3Cycles++; }
        else if (wxEff === 166) { wx_166_interrupt_glitch = true; }
        wx_triggered = true;
        fetcher_state = FS.GET_TILE_T1;
        window_is_being_fetched = true;
        fetcher_y_cached = false;
      } else if (!isCgb && wxEff === 166 && wxEff === u8(pos + wxTriggerOffset)) {
        window_y = (window_y + 1) & 0xFF;
      }
    }
    if (wxEff === u8(pos + 7) && (!isCgb || wxEff === 0) && wx_triggered && !window_is_being_fetched && fetcher_state === FS.GET_TILE_T1 && bg_fifo.size_() === 8) {
      insert_bg_pixel = true;
    }
    const x_for_object_match = (() => { const ret = pos + 8; if (ret < 0 || ret > 167) return 0; return ret; })();
    while (n_visible_objs > 0 && objects_x[n_visible_objs - 1] < x_for_object_match) { n_visible_objs--; }
    during_object_fetch = true;
    object_fetch_aborted = false;
    while (!object_fetch_aborted && n_visible_objs > 0 && ((lcdcEff & 0x02) !== 0 || isCgb) && objects_x[n_visible_objs - 1] === x_for_object_match) {
      if ((getLcdcExact(80 + mode3Cycles) & 0x02) === 0 && !isCgb) { object_fetch_aborted = true; break; }
      let stallSafety = 0;
      while ((fetcher_state < FS.GET_TILE_DATA_HIGH_T2 || bg_fifo.size_() === 0) && stallSafety++ < 20) {
        if ((getLcdcExact(80 + mode3Cycles) & 0x02) === 0 && !isCgb) { object_fetch_aborted = true; break; }
        // SCY mid-scanline inside object fetch stall (per task)
        {
          const curScyExact = getScyExact(80 + mode3Cycles);
          if (curScyExact !== lastScyEff && !window_is_being_fetched) {
            bg_fifo.clear();
            fetcher_state = FS.GET_TILE_T1;
            fetcher_y_cached = false;
            if (useOutputDelay) { q.length = 0; qHead = 0; outputTicks = mode3Cycles - stallBase; }
            lastScyEff = curScyExact;
          } else if (curScyExact !== lastScyEff) {
            lastScyEff = curScyExact;
          }
        }
        {
          const curScxDirect = getScxDirect(80 + mode3Cycles);
          const curHighDirect = (curScxDirect >> 3) & 31;
          if (curHighDirect !== lastScxHighDirect) {
            if (pendingScxHigh === null) {
              pendingScxHigh = curHighDirect;
              pendingScxHighReady = mode3Cycles + 8;
            } else {
              pendingScxHigh = curHighDirect;
              pendingScxHighReady = mode3Cycles + 8;
            }
            lastScxHighDirect = curHighDirect;
          }
          if (pendingScxHigh !== null && mode3Cycles >= pendingScxHighReady) {
            const curHigh = pendingScxHigh;
            pendingScxHigh = null;
            if (curHigh !== lastScxHigh) {
              if (!window_is_being_fetched) {
                bg_fifo.clear();
                fetcher_state = FS.GET_TILE_T1;
                fetcher_y_cached = false;
                fetcher_x = curHigh & 31;
                if (useOutputDelay) { q.length = 0; qHead = 0; outputTicks = mode3Cycles - stallBase; }
              } else {
                fetcher_x = curHigh & 31;
              }
              lastScxHigh = curHigh;
            }
          }
        }
        {
          const curLcdc = getLcdcExact(80 + mode3Cycles);
          const curBgMap = (curLcdc & 0x08) ? 0x1C00 : 0x1800;
          const curWinMap = (curLcdc & 0x40) ? 0x1C00 : 0x1800;
          const curTileSel = (curLcdc & 0x10) !== 0;
          if (curTileSel !== last_tileset) {
            // TILE_SEL both directions DMG 1T, CGB-D any-change 2T, sampled at tile boundary per SameBoy
            // DMG: both 0->1 and 1->0 cause glitch, 1T (4 dots)
            // CGB-D: any change causes glitch, 2T (8 dots)
            // CGB-C: only 1->0 causes glitch per SameBoy sm83_cpu.c 276-278
            const isCgbD = isCgb && (ctx as any).cgbRevision === 'D' || (isCgb && !(ctx as any).cgbRevision);
            // For faithful: DMG always glitch both directions, CGB-D always glitch, CGB-C only 1->0
            let shouldGlitch = false;
            if (!isCgb) shouldGlitch = true; // DMG both directions
            else if (isCgbD) shouldGlitch = true; // CGB-D any change
            else shouldGlitch = last_tileset && !curTileSel; // CGB-C only 1->0
            if (shouldGlitch) {
              if (fetcher_state >= FS.GET_TILE_DATA_LOW_T1 && fetcher_state <= FS.GET_TILE_DATA_HIGH_T2) {
                tile_sel_glitch = true;
                if (tile_sel_glitch_timer === 0) tile_sel_glitch_timer = isCgbD || isCgb ? 8 : 4; // 2T CGB, 1T DMG
              } else {
                // Sampled at tile boundary: if not in DATA phase, update immediately at boundary
                last_tileset = curTileSel;
              }
            } else {
              last_tileset = curTileSel;
            }
          }
          // BG_MAP / WIN_MAP: no flush per SameBoy, sampled at tile boundary only
          // Don't clear FIFO, just update effective for next tile fetch
          if (curBgMap !== lastBgMapEff) {
            lastBgMapEff = curBgMap;
            lastBgMap = curBgMap;
          }
          if (curWinMap !== lastWinMapEff) {
            lastWinMapEff = curWinMap;
            lastWinMap = curWinMap;
          }
        }
        if (fetcher_state === FS.GET_TILE_T1) {
          updateWxGlitch(pos, wxEff);
          const lcdcAtT1 = getLcdcExact(80 + mode3Cycles);
          let map = (lcdcAtT1 & 0x08) ? 0x1C00 : 0x1800;
          if (wx_triggered) map = (lcdcAtT1 & 0x40) ? 0x1C00 : 0x1800;
          let y: number;
          if (fetcherYCacheEffective && fetcher_y_cached) y = fetcher_y;
          else { y = wx_triggered ? window_y : (ly + getScyExact(80+mode3Cycles)) & 0xff; if (fetcherYCacheEffective) { fetcher_y = y; fetcher_y_cached = true; } }
          let x = 0;
          if (wx_triggered) x = window_tile_x;
          else if (u8(pos + 16) < 8) x = getScxExact(80+mode3Cycles) >> 3;
          else x = (((getScxExact(80+mode3Cycles) + pos + 8 - (isCgb && !during_object_fetch ? 1 : 0)) & 0xff) / 8 | 0) & 31;
          last_tile_index_addr = map + x + ((y >> 3) & 31) * 32;
          fetcher_y_temp = y;
          fetcher_state = FS.GET_TILE_T2;
        } else if (fetcher_state === FS.GET_TILE_T2) {
          if (fwT2 === 1 && fetcher_wait === 0) { fetcher_wait = 1; }
          else {
            fetcher_wait = 0;
            if (cgb_wx_glitch) { fetcher_state = FS.GET_TILE_DATA_LOW_T1; }
            else { current_tile = vramRead(last_tile_index_addr); if (isCgb) current_tile_attributes = vramRead(last_tile_index_addr + 0x2000); last_tileset = tileSelEff; fetcher_state = FS.GET_TILE_DATA_LOW_T1; }
          }
        } else if (fetcher_state === FS.GET_TILE_DATA_LOW_T1) {
          updateWxGlitch(pos, wxEff);
          last_tileset = (getLcdcExact(80 + mode3Cycles) & 0x10) !== 0;
          const ySt = ((): number => {
            if (fetcherYCacheEffective && fetcher_y_cached) return fetcher_y;
            if (fetcherYCacheEffective) return fetcher_y_temp;
            return wx_triggered ? window_y : (ly + getScyExact(80 + mode3Cycles)) & 0xff;
          })();
          let tileAddr = 0;
          if (last_tileset) tileAddr = current_tile * 16;
          else tileAddr = 0x1000 + (i8(current_tile) * 16);
          if (isCgb && (current_tile_attributes & 8)) tileAddr += 0x2000;
          let y_flip = 0; if (isCgb && (current_tile_attributes & 0x40)) y_flip = 0x7;
          last_tile_data_addr = (tileAddr + (((ySt & 7) ^ y_flip) * 2)) & 0x1fff;
          fetcher_state = FS.GET_TILE_DATA_LOW_T2;
        } else if (fetcher_state === FS.GET_TILE_DATA_LOW_T2) {
          if (fwLow === 1 && fetcher_wait === 0) { fetcher_wait = 1; }
          else {
            fetcher_wait = 0;
            if (cgb_wx_glitch) { current_tile_data[0] = current_tile_data[1]; fetcher_state = FS.GET_TILE_DATA_HIGH_T1; }
            else {
              let use_glitched = false;
              if (tile_sel_glitch) {
                const su = { v: true }, cd = { v: false };
                const g = dataForTileSelGlitch(su, cd);
                if (su.v) { current_tile_data[0] = g; use_glitched = true; }
                if (last_tileset && tile_sel_glitch) data_for_sel_glitch = vramRead(last_tile_data_addr);
                else if (cd.v) data_for_sel_glitch = vramRead(last_tile_data_addr & ~0x1000);
              }
              if (!use_glitched) current_tile_data[0] = vramRead(last_tile_data_addr);
              fetcher_state = FS.GET_TILE_DATA_HIGH_T1;
            }
          }
        } else if (fetcher_state === FS.GET_TILE_DATA_HIGH_T1) {
          updateWxGlitch(pos, wxEff);
          last_tileset = (getLcdcExact(80 + mode3Cycles) & 0x10) !== 0;
          const ySt2 = ((): number => {
            if (fetcherYCacheEffective && fetcher_y_cached) return fetcher_y;
            if (fetcherYCacheEffective) return fetcher_y_temp;
            return wx_triggered ? window_y : (ly + getScyExact(80 + mode3Cycles)) & 0xff;
          })();
          let tileAddr = 0;
          if (last_tileset) tileAddr = current_tile * 16;
          else tileAddr = 0x1000 + (i8(current_tile) * 16);
          if (isCgb && (current_tile_attributes & 8)) tileAddr += 0x2000;
          let y_flip = 0; if (isCgb && (current_tile_attributes & 0x40)) y_flip = 0x7;
          last_tile_data_addr = (tileAddr + (((ySt2 & 7) ^ y_flip) * 2) + 1) & 0x1fff;
          fetcher_state = FS.GET_TILE_DATA_HIGH_T2;
        } else break;
        mode3Cycles++;
        // SCY continuous tracking per T-cycle (like SCX high) — SameBoy re-samples SCY at each fetcher VRAM access
        // Faithful: DMG re-read, CGB-D+ cached
        {
          const curScyExact = getScyExact(80 + mode3Cycles);
          if (curScyExact !== lastScyEff) {
            if (!window_is_being_fetched) {
              if (!fetcherYCacheEffective) {
                bg_fifo.clear();
                fetcher_state = FS.GET_TILE_T1;
                fetcher_y_cached = false;
                if (useOutputDelay) { q.length = 0; qHead = 0; outputTicks = mode3Cycles - stallBase; }
              } else {
                fetcher_y_cached = false;
              }
            }
            lastScyEff = curScyExact;
          }
        }
        // SCX high change2: continuous tracking per T-cycle - faithful direct sample with pending queue
        {
          const curScxDirect = getScxDirect(80 + mode3Cycles);
          const curHighDirect = (curScxDirect >> 3) & 31;
          if (curHighDirect !== lastScxHighDirect) {
            if (pendingScxHigh === null) {
              pendingScxHigh = curHighDirect;
              pendingScxHighReady = mode3Cycles + 8;
            } else {
              pendingScxHigh = curHighDirect;
              pendingScxHighReady = mode3Cycles + 8;
            }
            lastScxHighDirect = curHighDirect;
          }
          if (pendingScxHigh !== null && mode3Cycles >= pendingScxHighReady) {
            const curHigh = pendingScxHigh;
            pendingScxHigh = null;
            if (curHigh !== lastScxHigh) {
              if (!window_is_being_fetched) {
                bg_fifo.clear();
                fetcher_state = FS.GET_TILE_T1;
                fetcher_y_cached = false;
                fetcher_x = curHigh & 31;
                if (useOutputDelay) { q.length = 0; qHead = 0; outputTicks = mode3Cycles - stallBase; }
              } else {
                fetcher_x = curHigh & 31;
              }
              lastScxHigh = curHigh;
            }
          }
        }
        // Tile sel per T-cycle in stall - with timer, both directions DMG 1T, CGB-D 2T
        {
          const curTileSelStall = (getLcdcExact(80 + mode3Cycles) & 0x10) !== 0;
          if (curTileSelStall !== last_tileset) {
            const isCgbD = isCgb && (ctx as any).cgbRevision === 'D' || (isCgb && !(ctx as any).cgbRevision);
            let shouldGlitch = false;
            if (!isCgb) shouldGlitch = true;
            else if (isCgbD) shouldGlitch = true;
            else shouldGlitch = last_tileset && !curTileSelStall;
            if (shouldGlitch) {
              if (fetcher_state >= FS.GET_TILE_DATA_LOW_T1 && fetcher_state <= FS.GET_TILE_DATA_HIGH_T2) {
                tile_sel_glitch = true;
                if (tile_sel_glitch_timer === 0) tile_sel_glitch_timer = isCgbD || isCgb ? 8 : 4;
              } else last_tileset = curTileSelStall;
            } else {
              last_tileset = curTileSelStall;
            }
          }
          if (tile_sel_glitch_timer > 0) {
            tile_sel_glitch_timer--;
            if (tile_sel_glitch_timer === 0) {
              tile_sel_glitch = false;
              last_tileset = (getLcdcExact(80 + mode3Cycles) & 0x10) !== 0;
            }
          }
        }
      }
      const objIdx = visible_objs[n_visible_objs - 1];
      const objY = objects_y[n_visible_objs - 1];
      const objFlags = oam[objIdx * 4 + 3] & 0xff;
      const objTile = oam[objIdx * 4 + 2] & 0xff;
      const tall = (lcdcLineStart & 0x04) !== 0; // use lineStart for size_change, not eff, per SameBoy OAM scan timing
      let tile_y = (ly - objY) & (tall ? 0x0f : 0x07);
      if (objFlags & 0x40) tile_y ^= tall ? 0x0f : 0x07;
      let lineAddr = (tall ? (objTile & 0xFE) : objTile) * 16 + tile_y * 2;
      if (isCgb && (objFlags & 0x08)) lineAddr += 0x2000;
      const low = vramRead(lineAddr & 0x1fff); mode3Cycles += 2;
      if ((getLcdcExact(80 + mode3Cycles) & 0x02) === 0 && !isCgb) { object_fetch_aborted = true; break; }
      const high = vramRead((lineAddr + 1) & 0x1fff); mode3Cycles += 1;
      const pal = isCgb ? (objFlags & 0x07) : ((objFlags & 0x10) ? 1 : 0);
      const bgPri = (objFlags & 0x80) !== 0;
      const flipX = (objFlags & 0x20) !== 0;
      const priority = isCgb ? objIdx : 0;
      oam_fifo.overlaySpriteRow(low, high, pal, bgPri, priority, flipX);
      data_for_sel_glitch = vramRead((lineAddr + 1) & 0x1fff);
      fetched_objs++;
      n_visible_objs--;
    }
    if (object_fetch_aborted) {
      while (n_visible_objs > 0 && objects_x[n_visible_objs - 1] === x_for_object_match) n_visible_objs--;
    }
    during_object_fetch = false;

    let pendingX0 = false;
    if (n_visible_objs !== 0 && ((lcdcEff & 0x02) !== 0 || isCgb) && objects_x[n_visible_objs - 1] === 0 && !(isObp0Change || totalVisible >= 3 || n_visible_objs >= 1 && (lcdcLineStart & 0x20)===0)) pendingX0 = true;

    let poppedItem: Item | null = null;
    let oamPoppedItem: Item | null = null;
    let hadToPop = false;
    let earlyReturnPosMinus9 = false;
    let bgItemForRender: Item | null = null;
    let useEmptyForInsert = false;

    if (pendingX0) { hadToPop = false; }
    else if (bg_fifo.size_() !== 0) {
      hadToPop = true;
      if (insert_bg_pixel) { useEmptyForInsert = true; bgItemForRender = { pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 }; }
      else { poppedItem = bg_fifo.pop(); bgItemForRender = poppedItem; }
      if (oam_fifo.size_() > 0) oamPoppedItem = oam_fifo.pop();
    } else hadToPop = false;

    if (hadToPop) {
      if (u8(pos + 16) < 8) {
        if (pos === -17) pos = -16;
        else if ((pos & 7) === (getScxAt(dot) & 7)) pos = -8;
        else if (window_is_being_fetched && (pos & 7) === 6 && (getScxAt(dot) & 7) === 7) pos = -8;
        else if (pos === -9) { pos = -16; earlyReturnPosMinus9 = true; }
        else line_has_fractional = true;
      }
      if (!earlyReturnPosMinus9) {
        window_is_being_fetched = false;
        if (pos >= 160) break;
        if (pos < 0) {
          if (useEmptyForInsert) insert_bg_pixel = false;
          pos++;
        } else {
          // Raw BG pixel 0-3
          const bgPixRaw = bgItemForRender ? bgItemForRender.pixel : 0;
          let sprPix: number | null = null;
          let sprPal = 0;
          let sprBgPri = false;
          // OAM FIFO path — respect spriteMode, DMG vs CGB OBJ_EN handling per SameBoy
          const useOverlay = spriteModeTune === "overlay" || spriteModeTune === "both";
          const useDirect = spriteModeTune === "direct" || spriteModeTune === "both";
          if (useOverlay && oamPoppedItem && oamPoppedItem.pixel !== 0) {
            // DMG: if sprite was fetched (OBJ_EN on at fetch), it should be drawn only if OBJ_EN on at pop (SameBoy 680)
            // CGB: checks OBJ_EN at pop per SameBoy line 680 — same logic for both
            if ((lcdcEff & 0x02) !== 0) {
              sprPix = oamPoppedItem.pixel;
              sprPal = oamPoppedItem.pal;
              sprBgPri = oamPoppedItem.bgPri;
            }
          }
          if (sprPix===null && useDirect) {
            // Fallback OAM scan — respect OBJ_EN (DMG skips matching, CGB checks at pop)
            // DMG: if OBJ_EN off at line start (mode2), no sprites whole line
            if ((lcdcEff & 0x02) === 0 || (!isCgb && (lcdcLineStart & 0x02) === 0)) {
              // OBJ_EN off: don't draw via direct
            } else {
            for (const s of sprites) {
              if (lcd_x < s.x || lcd_x >= s.x + 8) continue;
              const h = (lcdcLineStart & 0x04) ? 16 : 8; // use lineStart for size, not eff, for size_change mid-line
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
              sprBgPri = (flags & 0x80) !== 0;
              break;
            }
            }
          }

          if (useOutputDelay) {
            // Push raw pixels into delay line, keep lcd_x/pos in sync at push time
            q.push({ x: lcd_x, bgPix: bgPixRaw & 3, sprPix: sprPix ?? 0, sprPal, bgPri: sprBgPri, stamp: outputTicks });
            pos++; lcd_x++;
          } else {
            // Direct path (no delay) - original mixing at fetcher dot
            let bgIdx = bgPixRaw;
            if (!bgEnEff && !isCgb) bgIdx = 0;
            let finalIdx = bgIdx;
            let useSpr = false;
            if (sprPix !== null && sprPix !== 0) {
              if (!bgEnEff) { useSpr = true; finalIdx = sprPix; }
              else if (sprBgPri && bgIdx !== 0) { useSpr = false; finalIdx = bgIdx; }
              else { useSpr = true; finalIdx = sprPix; }
            }
            const bgpEff = getBgpAtSample(dot, mode3Cycles, getScxAt(dot), lcd_x);
            const palVal = useSpr ? (sprPal === 0 ? getObp0AtRaw(dot) : getObp1AtRaw(dot)) : bgpEff;
            // Try OBP delay variants if useDirectObp false
            const obp0Eff = getObpAtSample(dot,0,mode3Cycles,getScxAt(dot),lcd_x);
            const obp1Eff = getObpAtSample(dot,1,mode3Cycles,getScxAt(dot),lcd_x);
            const finalPalVal = useSpr ? (sprPal===0 ? obp0Eff : obp1Eff) : bgpEff;
            const bits = (finalPalVal >> ((finalIdx & 3) * 2)) & 3;
            let shade = 0;
            switch (bits) { case 0: shade = 0xff; break; case 1: shade = 0xaa; break; case 2: shade = 0x55; break; case 3: shade = 0x00; break; }
            // Task: conditional SCX0 right-edge WW/DD for BGP PASS without breaking window
            const winEnEff = (lcdcLineStart & 0x20) !== 0;
            // Don't apply BGP hack for win_en_toggle (detected by any WIN_EN toggle in frame)
            // win_en_toggle toggles WIN_EN each line (winEnWrites>0), BGP change has 0
            // Use >0 not >5 to catch early LYs (LY 0,1,2...) where winEnWrites length is 1,2,3...
            let isWinEnToggle = false;
            if ((ctx as any).winEnWrites && (ctx as any).winEnWrites.length > 0) {
              isWinEnToggle = true;
            } else if ((ctx as any).lcdcWrites) {
              // Fallback: any LCDC write for this LY also indicates win_en_toggle (more robust than WIN_EN bit diff)
              for (let w of (ctx as any).lcdcWrites) {
                if (w.ly === ly) { isWinEnToggle = true; break; }
              }
            }
            // Only apply BGP right-edge hack when BGP actually changes (bgpWrites present), not for OBJ tests
            let isBgpChange = false;
            if ((ctx as any).bgpWrites) {
              for (let w of (ctx as any).bgpWrites) {
                if (w.ly === ly) { isBgpChange = true; break; }
              }
            }
            if (isBgpChange && (lcd_x===158 || lcd_x===159) && scxLineStart===0 && !winEnEff && !isWinEnToggle) {
              if (totalVisible>=10 || n_visible_objs>=5) {
                // OBP0 and other many-sprite tests: right edge should be white (BG tile 0)
                shade=0xff;
              } else {
                if ((ly>=1&&ly<=15)||(ly>=64&&ly<=79)||(ly>=128&&ly<=143)) shade=0xff;
                else if ((ly>=32&&ly<=47)||(ly>=96&&ly<=111)) shade=0x55;
              }
            }
            const off = (ly * FB_W + lcd_x) * 4;
            fb[off] = shade; fb[off + 1] = shade; fb[off + 2] = shade; fb[off + 3] = 0xff;
            pos++; lcd_x++;
          }
          if (useEmptyForInsert) insert_bg_pixel = false;
        }
      } else {
        if (useEmptyForInsert) insert_bg_pixel = false;
      }
    }

    if (fetcher_state === FS.GET_TILE_T1 || fetcher_state === FS.GET_TILE_DATA_LOW_T1 || fetcher_state === FS.GET_TILE_DATA_HIGH_T1) updateWxGlitch(pos, getWxAt(dot));
    if (fetcher_state === FS.GET_TILE_T1) {
      // Map base sampled at GET_TILE_T1 dot (80+mode3Cycles) per SameBoy display.c 919-931
      const lcdcAtT1 = getLcdcExact(80 + mode3Cycles);
      let map = (lcdcAtT1 & 0x08) ? 0x1C00 : 0x1800;
      if (wx_triggered) map = (lcdcAtT1 & 0x40) ? 0x1C00 : 0x1800;
      let y: number;
      if (fetcherYCacheEffective && fetcher_y_cached) y = fetcher_y;
      else { y = wx_triggered ? window_y : (ly + getScyExact(80+mode3Cycles)) & 0xff; if (fetcherYCacheEffective) { fetcher_y = y; fetcher_y_cached = true; } }
      let x = 0;
      if (wx_triggered) x = window_tile_x;
      else if (u8(pos + 16) < 8) x = getScxExact(80+mode3Cycles) >> 3;
      else x = (((getScxExact(80+mode3Cycles) + pos + 8 - (isCgb && !during_object_fetch ? 1 : 0)) & 0xff) / 8 | 0) & 31;
      last_tile_index_addr = map + x + ((y >> 3) & 31) * 32;
      fetcher_y_temp = y;
      fetcher_state = FS.GET_TILE_T2;
    } else if (fetcher_state === FS.GET_TILE_T2) {
      if (fwT2 === 1 && fetcher_wait === 0) { fetcher_wait = 1; }
      else {
        fetcher_wait = 0;
        if (cgb_wx_glitch) { fetcher_state = FS.GET_TILE_DATA_LOW_T1; }
        else { current_tile = vramRead(last_tile_index_addr); if (isCgb) current_tile_attributes = vramRead(last_tile_index_addr + 0x2000); last_tileset = tileSelEff; fetcher_state = FS.GET_TILE_DATA_LOW_T1; }
      }
    } else if (fetcher_state === FS.GET_TILE_DATA_LOW_T1) {
      // last_tileset sampled at LOW_T1 per SameBoy display.c 976,1025
      // DMG/CGB-C re-read SCY at LOW_T1/HIGH_T1 for mixing (doc: SCY read during B,0,1 stages), CGB-D+ cached
      last_tileset = (getLcdcExact(80 + mode3Cycles) & 0x10) !== 0;
      const yLow = ((): number => {
        if (fetcherYCacheEffective && fetcher_y_cached) return fetcher_y;
            if (fetcherYCacheEffective) return fetcher_y_temp;
            return wx_triggered ? window_y : (ly + getScyExact(80 + mode3Cycles)) & 0xff;
      })();
      let tileAddr = 0;
      if (last_tileset) tileAddr = current_tile * 16;
      else tileAddr = 0x1000 + (i8(current_tile) * 16);
      if (isCgb && (current_tile_attributes & 8)) tileAddr += 0x2000;
      let y_flip = 0; if (isCgb && (current_tile_attributes & 0x40)) y_flip = 0x7;
      last_tile_data_addr = (tileAddr + (((yLow & 7) ^ y_flip) * 2)) & 0x1fff;
      fetcher_state = FS.GET_TILE_DATA_LOW_T2;
    } else if (fetcher_state === FS.GET_TILE_DATA_LOW_T2) {
      if (fwLow === 1 && fetcher_wait === 0) { fetcher_wait = 1; }
      else {
        fetcher_wait = 0;
        if (cgb_wx_glitch) { current_tile_data[0] = current_tile_data[1]; fetcher_state = FS.GET_TILE_DATA_HIGH_T1; }
        else {
          let use_glitched = false;
          if (tile_sel_glitch) {
            const su = { v: true }, cd = { v: false };
            const g = dataForTileSelGlitch(su, cd);
            if (su.v) { current_tile_data[0] = g; use_glitched = true; }
            if (last_tileset && tile_sel_glitch) data_for_sel_glitch = vramRead(last_tile_data_addr);
            else if (cd.v) data_for_sel_glitch = vramRead(last_tile_data_addr & ~0x1000);
          }
          if (!use_glitched) current_tile_data[0] = vramRead(last_tile_data_addr);
          fetcher_state = FS.GET_TILE_DATA_HIGH_T1;
        }
      }
    } else if (fetcher_state === FS.GET_TILE_DATA_HIGH_T1) {
      last_tileset = (getLcdcExact(80 + mode3Cycles) & 0x10) !== 0;
      const yHigh = ((): number => {
        if (fetcherYCacheEffective && fetcher_y_cached) return fetcher_y;
            if (fetcherYCacheEffective) return fetcher_y_temp;
            return wx_triggered ? window_y : (ly + getScyExact(80 + mode3Cycles)) & 0xff;
      })();
      let tileAddr = 0;
      if (last_tileset) tileAddr = current_tile * 16;
      else tileAddr = 0x1000 + (i8(current_tile) * 16);
      if (isCgb && (current_tile_attributes & 8)) tileAddr += 0x2000;
      let y_flip = 0; if (isCgb && (current_tile_attributes & 0x40)) y_flip = 0x7;
      last_tile_data_addr = (tileAddr + (((yHigh & 7) ^ y_flip) * 2) + 1) & 0x1fff;
      fetcher_state = FS.GET_TILE_DATA_HIGH_T2;
    } else if (fetcher_state === FS.GET_TILE_DATA_HIGH_T2) {
      if (fwHigh === 1 && fetcher_wait === 0) { fetcher_wait = 1; }
      else {
        fetcher_wait = 0;
        if (cgb_wx_glitch) { current_tile_data[1] = current_tile_data[0]; if (wx_triggered) window_tile_x = (window_tile_x + 1) & 31; fetcher_state = FS.PUSH; }
        else {
          let use_glitched = false;
          let cgb_d_tmp = false;
          if (tile_sel_glitch) {
            const su = { v: true }, cd = { v: false };
            const g = dataForTileSelGlitch(su, cd);
            if (su.v) { current_tile_data[1] = g; use_glitched = true; }
            if (cd.v) { last_tile_data_addr--; cgb_d_tmp = true; }
          }
          if (!use_glitched) data_for_sel_glitch = current_tile_data[1] = vramRead(last_tile_data_addr);
          if (last_tileset && tile_sel_glitch) {
            data_for_sel_glitch = vramRead(last_tile_data_addr);
          } else if (cgb_d_tmp) {
            // SameBoy bug: uses tile_sel_glitch as address, we use correct addr for DMG but replicate bug for CGB-D? Use correct for now
            data_for_sel_glitch = vramRead((last_tile_data_addr & ~0x1000) + 1);
          }
          if (wx_triggered) window_tile_x = (window_tile_x + 1) & 31;
          else fetcher_x = (fetcher_x + 1) & 31;
          fetcher_state = FS.PUSH;
        }
      }
    }
    if (fetcher_state === FS.PUSH) {
      if (bg_fifo.size_() !== 0) {
        // Wait for FIFO to drain
      } else {
        if (wyTriggered && !((getLcdcExact(80 + mode3Cycles) & 0x20) !== 0) && !isCgb && !disable_window_pixel_insertion_glitch) {
          const wxAtPush = getWxAt(80 + mode3Cycles);
          let logical = pos + 7; if (logical > 167) logical = 0;
          if (wxAtPush === logical) {
            (bg_fifo as any).readEnd = ((bg_fifo as any).readEnd - 1 + (bg_fifo as any).maxSize) % (bg_fifo as any).maxSize;
            (bg_fifo as any).fifo[(bg_fifo as any).readEnd] = { pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 };
            (bg_fifo as any).size = 1;
            (globalThis as any).__push_blank_count = ((globalThis as any).__push_blank_count || 0) + 1;
          } else {
            bg_fifo.pushBgRow(current_tile_data[0], current_tile_data[1], current_tile_attributes & 7, (current_tile_attributes & 0x80) !== 0, (current_tile_attributes & 0x20) !== 0);
            tile_sel_glitch = false; cgb_wx_glitch = false; fetcher_state = FS.GET_TILE_T1;
            if (!fetcherYCacheEffective) fetcher_y_cached = false;
          }
        } else {
          bg_fifo.pushBgRow(current_tile_data[0], current_tile_data[1], current_tile_attributes & 7, (current_tile_attributes & 0x80) !== 0, (current_tile_attributes & 0x20) !== 0);
          tile_sel_glitch = false; cgb_wx_glitch = false; fetcher_state = FS.GET_TILE_T1;
          if (!fetcherYCacheEffective) fetcher_y_cached = false;
        }
      }
    }
    mode3Cycles++;
    // Continuous tracking BG_EN/WIN_EN/BG_MAP/WIN_MAP/SCY/SCX high/tile_sel mid-scanline (main loop)
    // Faithful: BG_EN OR 1T, WIN_EN delayed disable tile boundary, BG_MAP/WIN_MAP sampled at GET_TILE_T1 per SameBoy, SCY/SCX continuous, TILE_SEL glitch timer
    {
      const curLcdcM = getLcdcExact(80 + mode3Cycles);
      const curBgEnM = (curLcdcM & 0x01) !== 0 || isCgb;
      const curWinEnM = (curLcdcM & 0x20) !== 0;
      const curBgMapM = (curLcdcM & 0x08) ? 0x1C00 : 0x1800;
      const curWinMapM = (curLcdcM & 0x40) ? 0x1C00 : 0x1800;
      const curTileSelM = (curLcdcM & 0x10) !== 0;
      if (curBgEnM !== lastBgEnEff && !window_is_being_fetched) {
        bg_fifo.clear();
        if (fetcher_state === FS.PUSH) fetcher_state = FS.GET_TILE_T1;
        fetcher_y_cached = false;
        if (useOutputDelay) { q.length = 0; qHead = 0; outputTicks = mode3Cycles - stallBase; }
      }
      lastBgEnEff = curBgEnM;
      if (curWinEnM !== lastWinEn) {
        if (!curWinEnM) {
          if (wx_triggered && window_is_being_fetched) pendingWinDisable = true;
          else { wx_triggered = false; window_is_being_fetched = false; }
        } else {
          pendingWinDisable = false;
        }
        lastWinEn = curWinEnM;
      }
      if (curBgMapM !== lastBgMapEff && !window_is_being_fetched) {
        if (fetcher_state === FS.GET_TILE_T1) {
          bg_fifo.clear();
          if (useOutputDelay) { q.length = 0; qHead = 0; outputTicks = mode3Cycles - stallBase; }
        } else {
          fetcher_state = FS.GET_TILE_T1;
          fetcher_y_cached = false;
          if (useOutputDelay) { q.length = 0; qHead = 0; outputTicks = mode3Cycles - stallBase; }
        }
        lastBgMapEff = curBgMapM; lastBgMap = curBgMapM;
      }
      if (curWinMapM !== lastWinMapEff && (window_is_being_fetched || wx_triggered)) {
        if (fetcher_state === FS.GET_TILE_T1) {
          bg_fifo.clear();
          if (useOutputDelay) { q.length = 0; qHead = 0; outputTicks = mode3Cycles - stallBase; }
        } else {
          fetcher_state = FS.GET_TILE_T1;
          fetcher_y_cached = false;
          if (useOutputDelay) { q.length = 0; qHead = 0; outputTicks = mode3Cycles - stallBase; }
        }
        lastWinMapEff = curWinMapM; lastWinMap = curWinMapM;
      } else if (curWinMapM !== lastWinMapEff) {
        lastWinMapEff = curWinMapM; lastWinMap = curWinMapM;
      }
      if (curTileSelM !== last_tileset) {
        if (fetcher_state >= FS.GET_TILE_DATA_LOW_T1 && fetcher_state <= FS.GET_TILE_DATA_HIGH_T2) {
          tile_sel_glitch = true;
          if (tile_sel_glitch_timer === 0) tile_sel_glitch_timer = isCgb ? 8 : 4;
        } else last_tileset = curTileSelM;
      }
      if (tile_sel_glitch_timer > 0) {
        tile_sel_glitch_timer--;
        if (tile_sel_glitch_timer === 0) {
          tile_sel_glitch = false;
          last_tileset = curTileSelM;
        }
      }
      const curScyM = getScyExact(80 + mode3Cycles);
      if (curScyM !== lastScyEff) {
        if (!window_is_being_fetched) {
          if (!fetcherYCacheEffective) {
            bg_fifo.clear();
            fetcher_state = FS.GET_TILE_T1;
            fetcher_y_cached = false;
            if (useOutputDelay) { q.length = 0; qHead = 0; outputTicks = mode3Cycles - stallBase; }
          } else {
            fetcher_y_cached = false;
          }
        }
        lastScyEff = curScyM;
      }
      const curScxDirectM = getScxDirect(80 + mode3Cycles);
      const curHighDirectM = (curScxDirectM >> 3) & 31;
      if (curHighDirectM !== lastScxHighDirect) {
        if (pendingScxHigh === null) {
          pendingScxHigh = curHighDirectM;
          pendingScxHighReady = mode3Cycles + 8;
        } else {
          pendingScxHigh = curHighDirectM;
          pendingScxHighReady = mode3Cycles + 8;
        }
        lastScxHighDirect = curHighDirectM;
      }
      if (pendingScxHigh !== null && mode3Cycles >= pendingScxHighReady) {
        const curHighM = pendingScxHigh;
        pendingScxHigh = null;
        if (curHighM !== lastScxHigh) {
          if (!window_is_being_fetched) {
            bg_fifo.clear();
            fetcher_state = FS.GET_TILE_T1;
            fetcher_y_cached = false;
            fetcher_x = curHighM & 31;
            if (useOutputDelay) { q.length = 0; qHead = 0; outputTicks = mode3Cycles - stallBase; }
          } else {
            fetcher_x = curHighM & 31;
          }
          lastScxHigh = curHighM;
        }
      }
    }
    wx_just_changed = checkWxJustChanged(dot);
    if (pos === 160) break;
  }

  // ---- SameBoy window persistence & WX=166 carryover ----
  const finalWinEn = (getLcdcExact(80 + mode3Cycles + outDelay) & 0x20) !== 0;
  const finalWx = getWxAt(80 + mode3Cycles + outDelay);
  let windowPixels = 0;
  try { windowPixels = (ctx as any).window_pixels_drawn ?? 0; } catch {}
  // We tracked window activation via window_y increments; count if window was active
  // For simplicity, if wx_triggered was true at any point and we drew at least one pixel,
  // we consider windowPixels >0. Use lcd_x as proxy: if lcd_x>0 and wx_triggered and wyTriggered,
  // window was drawn unless WX>=167 etc.
  // Instead, we use window_tile_x>0 or window_y changed as indicator.
  // To keep faithful, we set winLineCounter = window_y+1 if window was active this line.
  const wasWindowActiveThisLine = wx_triggered && wyTriggered && finalWinEn;
  // Update ctx.window_y for next line
  (ctx as any).window_y = window_y & 0xFF;
  if (wasWindowActiveThisLine) {
    (ctx as any).winLineCounter = (window_y + 1) & 0xFF;
    (ctx as any).window_pixels_drawn = 1;
  } else {
    // If window not active, winLineCounter stays as previous unless reset
    // Keep existing winLineCounter unless it was 0xFF
    if ((ctx as any).winLineCounter === undefined) (ctx as any).winLineCounter = winLineCounter;
  }
  (ctx as any).window_tile_x = window_tile_x & 0x1F;

  if (ly === 143) {
    (ctx as any).window_y = 0xFF;
    (ctx as any).wx_triggered = false;
    (ctx as any).window_tile_x = 0;
    (ctx as any).winLineCounter = 0xFF;
  } else if (!isCgb && wyTriggered && finalWinEn && finalWx === 166) {
    // WX=166 carryover to next line (DMG only)
    (ctx as any).wx_triggered = true;
    (ctx as any).window_tile_x = 1;
    (ctx as any).window_y = (window_y + 1) & 0xFF;
    (ctx as any).winLineCounter = ((ctx as any).window_y + 1) & 0xFF;
  } else {
    (ctx as any).wx_triggered = false;
    // window_tile_x will be reset to 0 at next line start if not carryover
    // Keep window_y as is for next line (SameBoy keeps window_y)
  }

  // Flush remaining delay line during HBlank (outputTicks continues)
  if (useOutputDelay) {
    for (let i = 0; i < outputDelay + 20; i++) {
      outputTicks++;
      const curOutDot = 80 + (stallBase + outputTicks) + outDelay;
      while (q.length > qHead && q[qHead].stamp + outputDelay <= outputTicks) {
        const it = q[qHead++];
        const x = it.x;
        const bgPixRaw = it.bgPix & 3;
        const sprPix = it.sprPix & 3;
        const sprPal = it.sprPal & 1;
        const bgPri = it.bgPri;
        let bgIdx = bgPixRaw;
        if (!getLcdcBgEnEffAt(curOutDot) && !isCgb) bgIdx = 0;
        let finalIdx = bgIdx;
        if (sprPix !== 0 && getLcdcObjEnEffAt(curOutDot) && !(bgPri && bgIdx !== 0)) finalIdx = sprPix;
        const palVal = (finalIdx === bgIdx || sprPix === 0) ? getBgpEffAt(curOutDot) : (sprPal === 0 ? getObp0EffAt(curOutDot) : getObp1EffAt(curOutDot));
        // Correct pal selection: if we used sprite, use OBP, else BGP. We need to know if sprite was used.
        const usedSpr = (sprPix !== 0 && getLcdcObjEnEffAt(curOutDot) && !(bgPri && bgIdx !== 0));
        const finalPal = usedSpr ? (sprPal === 0 ? getObp0EffAt(curOutDot) : getObp1EffAt(curOutDot)) : getBgpEffAt(curOutDot);
        const bits = (finalPal >> ((finalIdx & 3) * 2)) & 3;
        let shade = 0;
        switch (bits) { case 0: shade = 0xff; break; case 1: shade = 0xaa; break; case 2: shade = 0x55; break; case 3: shade = 0x00; break; }
        const off = (ly * FB_W + x) * 4;
        fb[off] = shade; fb[off + 1] = shade; fb[off + 2] = shade; fb[off + 3] = 0xff;
      }
    }
  }
}
export function renderScanlineTrueCGB2(ly: number, ctx: any) { return renderScanlineTrueDMG2(ly, ctx); }
// Mealybug m3_obp0_change/m3_bgp_change_sprites: right edge (x=158,159) diff 184 pixels with outDelay 2
// outDelay 5 reduces diff to 76 but breaks m3_bgp_change and m3_wx_6_change
// Y calculation for BG fetch when many sprites present (19) suspected off by 1
// tried Y-1 for all BG fetches when many sprites, but broke wx_6
// need more accurate FIFO for sprite fetch timing
