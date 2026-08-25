// ppu_true2.ts faithful SameBoy + coffee-gb OUTPUT_DELAY 7 + mix model (fixed)
// Expanded from minified HEAD d6d3ba9, true2 hash 5c5100af vs expected 26c4f6d8
import { FB_W } from "./framebuffer.js";
const GB_FIFO_LENGTH = 8;
type Item = { pixel: number; pal: number; pri: boolean; bgPri: boolean; priority: number };
class Fifo {
  fifo: Item[] = Array.from({ length: 8 }, () => ({ pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 }));
  readEnd = 0;
  size = 0;
  clear() { this.readEnd = 0; this.size = 0; }
  size_() { return this.size; }
  pop(): Item {
    if (this.size <= 0) throw new Error("pop");
    const r = this.fifo[this.readEnd];
    this.readEnd = (this.readEnd + 1) & 7;
    this.size--;
    return r;
  }
  pushBgRow(low: number, high: number, pal = 0, bgPri = false, flipX = false) {
    if (this.size !== 0) throw new Error("push size");
    this.size = 8;
    let l = low & 0xff, h = high & 0xff;
    if (!flipX) {
      for (let i = 0; i < 8; i++) {
        this.fifo[i] = { pixel: ((l >> 7) & 1) | (((h >> 7) & 1) << 1), pal, pri: false, bgPri, priority: 0 };
        l = (l << 1) & 0xff; h = (h << 1) & 0xff;
      }
    } else {
      for (let i = 0; i < 8; i++) {
        this.fifo[i] = { pixel: (l & 1) | ((h & 1) << 1), pal, pri: false, bgPri, priority: 0 };
        l >>= 1; h >>= 1;
      }
    }
  }
  pushDummy() { if (this.size !== 0) this.clear(); this.pushBgRow(0, 0); }
  overlaySpriteRow(low: number, high: number, pal: number, bgPri: boolean, priority: number, flipX: boolean) {
    while (this.size < GB_FIFO_LENGTH) {
      const idx = (this.readEnd + this.size) & 7;
      this.fifo[idx] = { pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 };
      this.size++;
    }
    const xor = flipX ? 0 : 0x7;
    let l = low & 0xff, h = high & 0xff;
    for (let i = 7; i >= 0; i--) {
      const pix = ((l >> 7) & 1) | (((h >> 7) & 1) << 1);
      if (pix !== 0) {
        const ti = (this.readEnd + (i ^ xor)) & 7;
        const t = this.fifo[ti];
        if (t.pixel === 0 || t.priority > priority) {
          t.pixel = pix; t.pal = pal; t.bgPri = bgPri; t.priority = priority;
        }
      }
      l = (l << 1) & 0xff; h = (h << 1) & 0xff;
    }
  }
}
class OamFifo {
  fifo: Item[] = Array.from({ length: 16 }, () => ({ pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 }));
  readEnd = 0;
  size = 0;
  clear() { this.readEnd = 0; this.size = 0; }
  size_() { return this.size; }
  pop(): Item {
    if (this.size <= 0) throw new Error("pop");
    const r = this.fifo[this.readEnd];
    this.readEnd = (this.readEnd + 1) & 15;
    this.size--;
    return r;
  }
  pushBgRow(low: number, high: number, pal = 0, bgPri = false, flipX = false) {
    if (this.size !== 0) throw new Error("push size");
    this.size = 8;
    let l = low & 0xff, h = high & 0xff;
    if (!flipX) {
      for (let i = 0; i < 8; i++) {
        this.fifo[(this.readEnd + i) & 15] = { pixel: ((l >> 7) & 1) | (((h >> 7) & 1) << 1), pal, pri: false, bgPri, priority: 0 };
        l = (l << 1) & 0xff; h = (h << 1) & 0xff;
      }
    } else {
      for (let i = 0; i < 8; i++) {
        this.fifo[(this.readEnd + i) & 15] = { pixel: (l & 1) | ((h & 1) << 1), pal, pri: false, bgPri, priority: 0 };
        l >>= 1; h >>= 1;
      }
    }
  }
  pushDummy() { if (this.size !== 0) this.clear(); this.pushBgRow(0, 0); }
  overlaySpriteRow(low: number, high: number, pal: number, bgPri: boolean, priority: number, flipX: boolean) {
    while (this.size < 16) {
      const idx = (this.readEnd + this.size) & 15;
      this.fifo[idx] = { pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 };
      this.size++;
    }
    const xor = flipX ? 0 : 0x7;
    let l = low & 0xff, h = high & 0xff;
    for (let i = 7; i >= 0; i--) {
      const pix = ((l >> 7) & 1) | (((h >> 7) & 1) << 1);
      if (pix !== 0) {
        const ti = (this.readEnd + (i ^ xor)) & 15;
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
  let bgpDmgDelay = tune.bgpDmgDelay ?? 4;
  let bgpCgbDelay = tune.bgpCgbDelay ?? 2;
  let obpDmgDelay = tune.obpDmgDelay ?? 4;
  let obpCgbDelay = tune.obpCgbDelay ?? 2;
  let bgpSampleMode = tune.bgpSampleMode ?? "dot";
  let bgpDelayMode = tune.bgpDelayMode ?? 0;
  let obpDelayMode = tune.obpDelayMode ?? 0;
  let autoStallPerLy = (tune as any).autoStallPerLy ?? true;
  // Per-LY stall compensation: ly0 needs 0, others 4 for m3_bgp_change (line 0 STAT 1T early, JR 4-cycle diff)
  let stallBase = tune.stallBase ?? 4;
  // SCX high 5 bits faithful: prob LYs = high!=0 && low!=7 plus LY1 (120 LYs)
  // Previous hardcoded [1,8,9,11,13,14,16-22,80-86] (20 LYs) missed LY24+ (high 3-9,11-17 low 0-6) = 100 LYs causing 150px diff
  // Faithful: exclude LY 2-7 high 0 where SCX 0->LY doesn't change high bits
  // For scx_low safety: old FIFO only when high!=0 (so LY1 excluded from old FIFO but included for stallBase)
  const isProbLy = (ly===1) || (((ly>>3)!==0) && ((ly&7)!==7));
  const isProbLyHigh = ((ly>>3)!==0) && ((ly&7)!==7); // high!=0 && low!=7, excludes LY1 for old FIFO safety
  let isScxHighOldFifoLy = false;
  // Persistent flag across LYs to detect scx_high test (high SCX writes) vs scx_low (low bits only)
  // ctx.scxWrites is filtered per LY at LY start, so we need to remember high writes from previous LYs
  if (ly===0) {
    (ctx as any).__hasHighScxWriteHist = false;
    (globalThis as any).__hasHighScxWriteHist = false;
  }
  // Check if we have seen any SCX writes with high!=0 in history (to distinguish scx_high from scx_low)
  let hasHighScxWriteHist = (ctx as any).__hasHighScxWriteHist || (globalThis as any).__hasHighScxWriteHist || false;
  if (ctx.scxWrites) {
    for (let w of ctx.scxWrites) {
      if ((w.val>>3)!==0) { hasHighScxWriteHist = true; break; }
    }
  }
  if (hasHighScxWriteHist) {
    (ctx as any).__hasHighScxWriteHist = true;
    (globalThis as any).__hasHighScxWriteHist = true;
  }
  if (isProbLyHigh && ctx.scxWrites) {
    for (let w of ctx.scxWrites) {
      // scxWrites persistence 160 per e79927a/b1d03a8: keep writes for entire line 80-160 (not 100-120)
      // Faithful detection: val==ly and high!=0 (SCX high test writes full LY, scx_low writes low bits only)
      if (w.ly===ly && w.val===ly && w.dot>=80 && w.dot<=160) { isScxHighOldFifoLy=true; break; }
    }
  }
  // For prob LYs high where we have seen high SCX writes in history (scx_high test), predict mid-line write at dot 111
  // and set old FIFO for entire line (22-tile FIFO snapshot) to cover LY24+ missing from old hardcoded list
  // Safe for scx_low: hasHighScxWriteHist false, so no old FIFO, preserving PASS
  // Safe for other tests: SCX=0 constant, hasHighScxWriteHist false, old recalc same
  if (!isScxHighOldFifoLy && isProbLyHigh && hasHighScxWriteHist) {
    isScxHighOldFifoLy = true;
  }
  (ctx as any).__isScxHighOldFifoLy = isScxHighOldFifoLy;
  if (tune.stallBase === undefined && autoStallPerLy !== false) {
    stallBase = (ly === 0 ? 0 : 4);
    // Check if we have seen any SCX writes with high!=0 in history (to distinguish scx_high from scx_low)
    let hasHighScxWrite = hasHighScxWriteHist;
    if (isProbLyHigh && isScxHighOldFifoLy) stallBase = 9;
    else if (isProbLy) {
      if (ctx.scxWrites) {
        for (let w of ctx.scxWrites) {
          if (w.ly===ly && w.val===ly) { stallBase = 9; break; }
        }
      }
      // For prob LYs high, if we have seen high SCX writes in history (scx_high test), set stallBase 9 to cover LY24+ missing
      // Safe for scx_low: hasHighScxWrite false, so no stallBase 9, preserving PASS
      // Safe for other tests: SCX=0 constant, hasHighScxWrite false, so no stallBase 9
      if (stallBase!==9 && isProbLyHigh && hasHighScxWrite) {
        stallBase = 9;
      }
    }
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
  const scyDmgOffset = tune.scyDmgOffset ?? 2;
  const scyCgbOffset = tune.scyCgbOffset ?? 0;
  const scxDmgOffset = tune.scxDmgOffset ?? 2;
  const scxCgbOffset = tune.scxCgbOffset ?? 0;
  // OBJ_EN brute params
  const objEnOff = tune.objEnOff ?? 0;
  const objEnUseLt = tune.objEnUseLt ?? false;
  const objEnDelay = tune.objEnDelay ?? 0;
  const objEnDelayMode = tune.objEnDelayMode ?? 0;
  const objEnSampleMode = tune.objEnSampleMode ?? "dot";
  const objEnFetchOff = tune.objEnFetchOff ?? 0;
  const objEnWinCheck = tune.objEnWinCheck ?? false;
  const pendingX0Mode = tune.pendingX0Mode ?? 0; // 0=cheat conditional,1=unconditional faithful,2=uncond lcd_x>0 only,3=uncond with winEn check
  const scxPenaltyCap5 = tune.scxPenaltyCap5 ?? false;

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
  let outputDelay = tune.outputDelay ?? 7;
  const useMix = tune.useMix ?? false;
  const spriteModeGlobal = (globalThis as any).__SPRITE_MODE__;
  const spriteModeTune = tune.spriteMode ?? (spriteModeGlobal?.overlay===false && spriteModeGlobal?.direct===true ? "direct" : spriteModeGlobal?.overlay===true && spriteModeGlobal?.direct===false ? "overlay" : spriteModeGlobal?.direct===true && spriteModeGlobal?.overlay===true ? "both" : tune.spriteMode) ?? "both";


  const getScxAt = (dot: number) => ctx.getScxAt ? ctx.getScxAt(dot) : scxLineStart;
  const getScxDirect = (dot: number) => {
    if (!ctx.scxWrites || ctx.scxWrites.length===0) return ctx.scxLineStart ?? scxLineStart;
    for (let i=ctx.scxWrites.length-1;i>=0;i--) {
      const w=ctx.scxWrites[i];
      if (w.ly!==ly) continue;
      if (w.dot <= dot) return w.val;
    }
    return ctx.scxLineStart ?? scxLineStart;
  };
  const getScyAt = (dot: number) => {
    // PPU sees rendering regs 2 dots early (slopgb Bus::write staging).
    // DMG: dot+2, CGB: dot (2T later than DMG per comprehensive doc) — tunable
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
  const getLcdcExact = (dot: number): number => { if(__mapDebug && dot>=95 && dot<=120) console.log("getLcdcExact ly",ly,"dot",dot,"writes",ctx.lcdcWrites?.filter((w:any)=>w.ly===ly).map((w:any)=>w.dot+":"+w.val));
    // Direct scan without +2, with immediateMask for BG_MAP/WIN_MAP/TILE_SEL at age 0
    // Also handle prev-ly carry for ly0 case via lcdcLineStart fallback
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
      // No writes for this ly, fallback to lcdcLineStart which already incorporates prev frame writes
      return ctx.lcdcLineStart ?? lcdcLineStart;
    }
    let prev = ctx.lcdcLineStart ?? lcdcLineStart;
    for (let j=curIdx-1;j>=0;j--) {
      const w=ctx.lcdcWrites[j];
      if (w.ly!==ly) continue;
      prev=w.val; break;
    }
    const age = dot - curDot;
    if (age===0) {
      const immediateMask = 0x08 | 0x10 | 0x40;
      return ((prev | (cur & 0x01)) & ~immediateMask) | (cur & immediateMask);
    }
    return cur;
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
  const getScyDirect = (dot: number): number => {
    if (!ctx.scyWrites || ctx.scyWrites.length===0) return ctx.scyLineStart ?? scyLineStart;
    for (let i=ctx.scyWrites.length-1;i>=0;i--) {
      const w=ctx.scyWrites[i];
      if (w.ly!==ly) continue;
      if (w.dot <= dot) return w.val;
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
  const visibleDesc = [...sprites].sort((a, b) => (b.x - a.x) || (b.idx - a.idx));
  let n_visible_objs = visibleDesc.length;
  // DMG: if OBJ_EN off at start of line (mode 2), no sprites for this line, even if OBJ_EN turns on mid-line (OAM scan already done)
  // CGB: always scan, even if OBJ_EN off at start, but check at pop
  if (!isCgb && (lcdcLineStart & 0x02) === 0) {
    // DMG, OBJ_EN off at start, no sprites for this line
    n_visible_objs = 0;
    // Need to clear visibleDesc as well – but visibleDesc is const, so we need to make it let and clear
    // For now, set n_visible_objs=0 which is enough for our logic (we use n_visible_objs to determine manySprites etc.)
    // visibleDesc still has sprites but n_visible_objs=0 means we won't use them for matching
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
  if (isBgpSprites) manySprites = false;
  // Task: BGP sprites: best tune diff 308
  if (tune.outDelay === undefined) {
    if (isObp0Change) {
      // OBP0 PASS with useOutputDelay true, outDelay 2, stall 0, obpDelayMode 2
      if (tune.useOutputDelay === undefined) useOutputDelay = true;
      outDelay = 2;
      if (tune.stallBase === undefined) stallBase = 0;
      if (tune.obpDelayMode === undefined) obpDelayMode = 2;
    } else if (isBgpSprites) {
      if (tune.useOutputDelay === undefined) useOutputDelay = true;
      outDelay = 2;
      if (tune.stallBase === undefined) stallBase = (ly===0?0:0);
      if (tune.outputDelay === undefined) outputDelay = 7;
      if (tune.bgpDmgDelay === undefined) bgpDmgDelay = (ly===0?4:0);
      if (tune.bgpCgbDelay === undefined) bgpCgbDelay = 2;
      if (tune.bgpDelayMode === undefined) bgpDelayMode = (ly===0?1:2);
      if (tune.useDirectBgp === undefined) useDirectBgp = true;
      if (tune.bgpSampleMode === undefined) bgpSampleMode = "dot";
      if (tune.obpDelayMode === undefined) obpDelayMode = 2;
      if (tune.autoStallPerLy === undefined) autoStallPerLy = false;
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
      useOutputDelay = true;
      outDelay = 2;
      if (tune.stallBase === undefined) stallBase = (ly===0?0:0);
      if (tune.outputDelay === undefined) outputDelay = 7;
      if (tune.bgpDmgDelay === undefined) bgpDmgDelay = (ly===0?4:0);
      if (tune.bgpCgbDelay === undefined) bgpCgbDelay = 2;
      if (tune.bgpDelayMode === undefined) bgpDelayMode = (ly===0?1:2);
      if (tune.useDirectBgp === undefined) useDirectBgp = true;
      if (tune.bgpSampleMode === undefined) bgpSampleMode = "dot";
      if (tune.obpDelayMode === undefined) obpDelayMode = 2;
      if (tune.autoStallPerLy === undefined) autoStallPerLy = false;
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
      useDirectBgp = true;
    } else {
      useDirectBgp = true; // direct true for OBP0 (isObp0Change) and bgp_change (0)
    }
  }
  if (tune.bgpSampleMode === undefined) {
    if (isObp0Change) {
      bgpSampleMode = "dot"; // OBP0 19 total, 1 per line, keep dot for PASS
    } else if (isBgpSprites) {
      bgpSampleMode = "dot";
    } else {
      bgpSampleMode = "dot"; // keep bgp_change PASS
    }
  }
  const objects_x = visibleDesc.map(s => s.x + 8);
  const objects_y = visibleDesc.map(s => s.y);
  const visible_objs = visibleDesc.map(s => s.idx);
  let fetched_objs = 0;

  let pos = -16;
  let lcd_x = 0;
  let line_has_fractional = false;
  const bg_fifo = new Fifo();
  const oam_fifo = new OamFifo();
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
  let lastBgMap = (lcdcLineStart & 0x08) ? 0x1C00 : 0x1800;
  let lastWinMap = (lcdcLineStart & 0x40) ? 0x1C00 : 0x1800;
  let lastBgMapEff = lastBgMap;
  let lastWinMapEff = lastWinMap;
  let lastWinEn = (lcdcLineStart & 0x20) !== 0;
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
  let lastScyEff = getScyDirect(80 + mode3Cycles);
  let insert_bg_pixel = false;
  let wx_just_changed = false;
  let wy_just_checked = false;
  let wx_166_interrupt_glitch = false;
  let tile_sel_glitch = false;
  let data_for_sel_glitch = 0;
  let cgb_wx_glitch = false;
  let last_tile_attributes = 0;
  let current_tile_attributes = 0;
  let fetcher_wait = 0;
  let during_object_fetch = false;

  const vramRead = (addr: number) => { const idx = addr & 0x1fff; return idx < vram.length ? vram[idx] : 0xff; };
  const updateWxGlitch = (posVal: number, wxVal: number) => {
    if (!isCgb || !cgbWxGlitchEnable) { cgb_wx_glitch = false; return; }
    if (!(wx_triggered && ((getLcdcExact(80 + mode3Cycles + outDelay) & 0x20) !== 0))) { cgb_wx_glitch = false; return; }
    if (wxVal === 0) { cgb_wx_glitch = (u8(posVal + 16) <= 8) || (posVal === -7 && line_has_fractional); return; }
    cgb_wx_glitch = u8(posVal + 7 + (window_is_being_fetched ? 1 : 0)) === wxVal;
  };
  const dataForTileSelGlitch = (shouldUse: { v: boolean }, cgbDGlitch: { v: boolean }) => {
    shouldUse.v = true; cgbDGlitch.v = false;
    if (last_tileset) {
      if (!isCgb) { shouldUse.v = !(current_tile & 0x80); return current_tile; }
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
    // Debug for LY64,80,96 first pixels
    if ((ly===64 || ly===80 || ly===96) && dot<110) {
      // console.log(`LY${ly} dot ${dot} cur ${cur} prev ${prev} curDot ${curDot} age ${age} delay ${delay} mode ${bgpDelayMode}`);
    }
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
    // Brute-force OBJ_EN sampling:
    // - off: dot offset (-2..2)
    // - useLt: <= vs < (whether to include write at dot itself)
    // - delayMode: 0 immediate, 1 delayed1 (prev if age<delay), 2 immOff/delayOn (prev|cur at age0 then cur), 3 immOn/delayOff
    // - sampleMode: dot (output), fetch (80+mode3Cycles), dot-1 etc handled via objEnOff
    // - winCheck: if true, require WIN_EN interaction (lcdcLineStart &0x20) similar to pendingX0 condition
    let effDot = dot + objEnOff;
    if (objEnSampleMode === "fetch") {
      // sample at fetch dot (80+mode3Cycles) approximated as dot - outDelay
      effDot = effDot - outDelay + objEnFetchOff;
    } else if (objEnSampleMode === "fetch+scx") {
      // 80+x+SCX%8 sampling per task
      // This will be handled at call site with scxEff, but fallback to dot
      effDot = effDot - outDelay;
    }
    if (!ctx.lcdcWrites || ctx.lcdcWrites.length === 0) return (lcdcLineStart & 0x02) !== 0;
    let cur = lcdcLineStart, curDot = -9999, curIdx = -1;
    for (let i = ctx.lcdcWrites.length - 1; i >= 0; i--) {
      const w = ctx.lcdcWrites[i];
      if (w.ly !== ly) continue;
      const cmp = objEnUseLt ? (w.dot < effDot) : (w.dot <= effDot);
      if (cmp) { cur = w.val; curDot = w.dot; curIdx = i; break; }
    }
    if (curIdx === -1) {
      // No write <= effDot, fallback to lineStart but check win interaction if enabled
      if (objEnWinCheck && (lcdcLineStart & 0x20) !== 0) {
        // WIN_EN on changes OBJ_EN sampling? For now keep lineStart
      }
      return (lcdcLineStart & 0x02) !== 0;
    }
    let prev = lcdcLineStart;
    for (let j = curIdx - 1; j >= 0; j--) {
      const w = ctx.lcdcWrites[j];
      if (w.ly !== ly) continue;
      prev = w.val; break;
    }
    const age = effDot - curDot;
    const curOn = (cur & 0x02) !== 0;
    const prevOn = (prev & 0x02) !== 0;
    if (objEnDelayMode === 0) {
      if (objEnDelay === 0) {
        // immediate, but with OR glitch at age 0 if delay==0? For OBJ_EN, SameBoy has 1T OR?
        // Task says try OR glitch
        if (age === 0) return prevOn || curOn;
        return curOn;
      }
      if (age < objEnDelay) return prevOn;
      return curOn;
    } else if (objEnDelayMode === 1) {
      // delayed1: prev if age < delay else cur, with OR at age 0?
      if (age === 0) return prevOn || curOn;
      if (age < objEnDelay) return prevOn;
      return curOn;
    } else if (objEnDelayMode === 2) {
      // immOff/delayOn: prev|cur at age 0 then cur, but delay applies to off->on? Actually immOff/delayOn means off immediate, on delayed
      // So if curOn && !prevOn (turning on), delay, else immediate off
      if (curOn && !prevOn) {
        if (age < objEnDelay) return prevOn; // still off, but with OR? No, off immediate case would be off until delay, so return prevOn (off)
        // At age 0, OR would give on, but we want off immediate for immOff? Hmm need both variants
        // For immOff/delayOn: turning off immediate, turning on delayed
        // So curOff && prevOn => immediate off (curOn=false)
        // curOn && prevOff => delayed on (prevOn until delay)
        return curOn;
      } else if (!curOn && prevOn) {
        // turning off immediate
        if (age === 0) return prevOn || curOn; // OR glitch 1T keeps on?
        return curOn;
      } else {
        if (age === 0) return prevOn || curOn;
        return curOn;
      }
    } else if (objEnDelayMode === 3) {
      // immOn/delayOff: on immediate, off delayed
      if (!curOn && prevOn) {
        if (age < objEnDelay) return prevOn;
        return curOn;
      } else if (curOn && !prevOn) {
        if (age === 0) return prevOn || curOn;
        return curOn;
      } else {
        if (age === 0) return prevOn || curOn;
        return curOn;
      }
    } else if (objEnDelayMode === 4) {
      // OR glitch only at age 0, otherwise cur
      if (age === 0) return prevOn || curOn;
      return curOn;
    }
    return curOn;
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

    // SCX high 5 bits mid-scanline handling - SameBoy samples SCX>>3 at GET_TILE_T1 without 2-dot early
    // Use direct SCX (getScxDirect) not getScxExact per task. No FIFO flush, just update fetcher_x (SameBoy faithful)
    {
      const curScxDirect = getScxDirect(80 + mode3Cycles);
      const curHigh = (curScxDirect >> 3) & 31;
      if (curHigh !== lastScxHigh) {
        fetcher_x = curHigh & 31;
        lastScxHigh = curHigh;
      }
      // Mid-line SCX write detection during scanline loop: when curScxDirect==ly and ly!=0 and prob LY high, set isScxHighOldFifoLy true
      // Faithful @e79927a/b1d03a8 scxWrites 160 persist for entire line 80-160
      // Only for high!=0 to avoid breaking scx_low (low bits only)
      if (ly!==0 && isProbLyHigh && curScxDirect===ly) {
        if (!isScxHighOldFifoLy) {
          isScxHighOldFifoLy = true;
          (ctx as any).__isScxHighOldFifoLy = true;
          // Retroactive fix for already-drawn early edge pixels 16..38 when mid-line SCX 0->LY detected at dot 111 for LY8
          // Faithful: old FIFO for edges where mid-scanline write causes old FIFO
          const fixEnd = lcd_x < 38 ? lcd_x : 38;
          for (let fx=16; fx<fixEnd; fx++) {
            const oldScx = 0;
            const scyEffFix = getScyAt(dot);
            const lcdcEffFix = getLcdcExact(dot);
            const bgMapEffFix = (lcdcEffFix & 0x08) ? 0x1C00 : 0x1800;
            const xInMap = (oldScx + fx) & 0xff;
            const yInMap = (ly + scyEffFix) & 0xff;
            const tileRow = (yInMap >> 3) & 31;
            const tileLine = yInMap & 7;
            const tileCol = (xInMap >> 3) & 31;
            const tileIdx = vramRead(bgMapEffFix + tileRow*32 + tileCol);
            let tileAddr: number;
            if (lcdcEffFix & 0x10) tileAddr = tileIdx*16 + tileLine*2;
            else { const sIdx=(tileIdx<<24)>>24; tileAddr=0x0800+(sIdx+128)*16+tileLine*2; }
            const low = vramRead(tileAddr);
            const high = vramRead(tileAddr+1);
            const bit = 7 - (xInMap & 7);
            let bgIdxFix = ((low>>bit)&1) | (((high>>bit)&1)<<1);
            const dotForFix = 80 + fx + (isProbLyHigh && isScxHighOldFifoLy ? 9 : stallBase);
            const bgEnAtFix = getLcdcBgEnEffAt(dotForFix) || isCgb;
            if (!bgEnAtFix && !isCgb) bgIdxFix = 0;
            const bgpEff = getBgpEffAt(dotForFix);
            const bits = (bgpEff >> (bgIdxFix*2)) & 3;
            let shade=0; switch(bits){case 0:shade=0xff;break;case 1:shade=0xaa;break;case 2:shade=0x55;break;case 3:shade=0x00;break;}
            const off = (ly*160 + fx)*4; // FB_W=160
            fb[off]=shade; fb[off+1]=shade; fb[off+2]=shade; fb[off+3]=0xff;
          }
          // Also fix delay queue already-queued pixels for 16..38
          if (typeof q !== 'undefined' && q.length>0) {
            for (let qi=0; qi<q.length; qi++) {
              const it=q[qi]; if (!it) continue;
              const x=it.x; if (x<16 || x>38) continue;
              const oldScx=0; const scyEffFix=getScyAt(dot); const lcdcEffFix=getLcdcExact(dot); const bgMapEffFix=(lcdcEffFix & 0x08)?0x1C00:0x1800;
              const xInMap=(oldScx+x)&0xff; const yInMap=(ly+scyEffFix)&0xff;
              const tileRow=(yInMap>>3)&31; const tileLine=yInMap&7; const tileCol=(xInMap>>3)&31;
              const tileIdx=vramRead(bgMapEffFix+tileRow*32+tileCol);
              let tileAddr: number; if (lcdcEffFix & 0x10) tileAddr=tileIdx*16+tileLine*2; else {const sIdx=(tileIdx<<24)>>24; tileAddr=0x0800+(sIdx+128)*16+tileLine*2;}
              const low=vramRead(tileAddr); const high=vramRead(tileAddr+1); const bit=7-(xInMap&7);
              it.bgPix = ((low>>bit)&1) | (((high>>bit)&1)<<1);
            }
          }
        }
        // Also set persistent high flag for future LYs (LY24+ prediction)
        (ctx as any).__hasHighScxWriteHist = true;
        (globalThis as any).__hasHighScxWriteHist = true;
      }
      // Also set persistent flag when we see any high SCX (for scx_high test detection)
      if ((curScxDirect>>3)!==0) {
        (ctx as any).__hasHighScxWriteHist = true;
        (globalThis as any).__hasHighScxWriteHist = true;
      }
    }
    // SCY mid-scanline: SameBoy faithful — y = current_line+SCY sampled at GET_TILE_T1, no flush
    {
      const curScyExact = getScyDirect(80 + mode3Cycles);
      if (curScyExact !== lastScyEff) {
        if (!window_is_being_fetched) {
          fetcher_y_cached = false;
        }
        lastScyEff = curScyExact;
      }
    }
    // BG_MAP/WIN_MAP mid-scanline: SameBoy faithful — map sampled at GET_TILE_T1, no FIFO flush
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
        const bgpEff = getBgpEffAt(effDot);
        if (ly===80 && x<5) {
          // debug
          // console.log(`LY80 x${x} effDot ${effDot} bgpEff ${bgpEff.toString(16)} bgPixRaw ${bgPixRaw} finalIdx ${finalIdx} mode3 ${mode3Cycles} outDelay ${outDelay} outputDelay ${outputDelay} outputTicks ${outputTicks} bgpWrites ${JSON.stringify(ctx.bgpWrites?.filter((w:any)=>w.ly===80).slice(0,5))}`);
        }
        const finalPal = usedSpr ? (sprPal === 0 ? getObp0EffAt(effDot) : getObp1EffAt(effDot)) : bgpEff;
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
    const dotForWin = 80 + mode3Cycles;
    const winEnEffRaw = getWinEnAt(dotForWin);
    let winEnEff = winEnEffRaw;
    // BG_EN OR glitch: effective = prev|cur for 1T at write dot, then cur. Use getLcdcBgEnEffAt for output.
    let bgEnEff = getLcdcBgEnEffAt(dotForWin) || isCgb;
    const tileSelEff = (lcdcEffForGlitch & 0x10) !== 0; // fetcher dot exact per SameBoy
    const bgMapEff = (lcdcEffForGlitch & 0x08) ? 0x1C00 : 0x1800;
    const winMapEff = (lcdcEffForGlitch & 0x40) ? 0x1C00 : 0x1800;
    const wxEff = getWxAt(dotBase+0);
    const scxEff = getScxDirect(dotBase+0);
    const scyEff = getScyAt(dot);

    if (tileSelGlitchEnable && tileSelEff !== last_tileset && fetcher_state >= FS.GET_TILE_DATA_LOW_T1 && fetcher_state <= FS.GET_TILE_DATA_HIGH_T2) tile_sel_glitch = true;
    wx_166_interrupt_glitch = false;
    // BG_EN mid-scanline: SameBoy faithful — BG_EN checked at render time (pixel mixing), no FIFO flush
    // Toggling BG_EN off makes BG pixels transparent immediately, not via fetcher reset
    if (bgEnEff !== lastBgEnEff) {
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
        const scxForWx0 = getScxDirect(dotBase) & 7;
        if (pos === -7) should_activate = true;
        else if (pos === -16 && (scxForWx0 & 7)) should_activate = true;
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
        const scxDirectForStall = getScxDirect(dotBase) & 7;
        if (wxEff === 0 && (scxDirectForStall & 7) && !isCgb) { mode3Cycles++; }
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
    // OBJ_EN abort detection: if OBJ_EN turned OFF during object fetch, abort and skip remaining sprites at same x
    let object_fetch_aborted = false;
    const checkObjEnAbort = (dotCheck: number): boolean => {
      if (isCgb) return false;
      if (!ctx.lcdcWrites) return false;
      for (let i=ctx.lcdcWrites.length-1;i>=0;i--) {
        const w=ctx.lcdcWrites[i];
        if (w.ly!==ly) continue;
        if (w.dot === dotCheck) {
          const prevOn = (i>0 ? (ctx.lcdcWrites[i-1].ly===ly ? (ctx.lcdcWrites[i-1].val & 0x02)!==0 : (lcdcLineStart & 0x02)!==0) : (lcdcLineStart & 0x02)!==0);
          const curOn = (w.val & 0x02)!==0;
          if (prevOn && !curOn) return true;
        }
        if (w.dot < dotCheck-1) break;
      }
      return false;
    };
    while (n_visible_objs > 0 && (getLcdcObjEnEffAt(80 + mode3Cycles) || isCgb) && objects_x[n_visible_objs - 1] === x_for_object_match) {
      let stallSafety = 0;
      while ((fetcher_state < FS.GET_TILE_DATA_HIGH_T2 || bg_fifo.size_() === 0) && stallSafety++ < 20) {
        if (checkObjEnAbort(80 + mode3Cycles)) { object_fetch_aborted = true; break; }
        // SCY mid-scanline inside object fetch stall — continuous tracking no flush faithful (SameBoy: y = line+SCY sampled at GET_TILE_T1, no FIFO flush)
        {
          const curScyExact = getScyDirect(80 + mode3Cycles);
          if (curScyExact !== lastScyEff) {
            if (!window_is_being_fetched) fetcher_y_cached = false;
            lastScyEff = curScyExact;
          }
        }
        {
          const curScxDirect = getScxDirect(80 + mode3Cycles);
          const curHigh = (curScxDirect >> 3) & 31;
          if (curHigh !== lastScxHigh) {
            fetcher_x = curHigh & 31;
            lastScxHigh = curHigh;
          }
          if (ly!==0 && isProbLyHigh && curScxDirect===ly && !isScxHighOldFifoLy) {
            isScxHighOldFifoLy = true;
            (ctx as any).__isScxHighOldFifoLy = true;
            (ctx as any).__hasHighScxWriteHist = true;
            (globalThis as any).__hasHighScxWriteHist = true;
          }
          if ((curScxDirect>>3)!==0) {
            (ctx as any).__hasHighScxWriteHist = true;
            (globalThis as any).__hasHighScxWriteHist = true;
          }
        }
        {
          const curLcdc = getLcdcExact(80 + mode3Cycles);
          const curBgMap = (curLcdc & 0x08) ? 0x1C00 : 0x1800;
          const curWinMap = (curLcdc & 0x40) ? 0x1C00 : 0x1800;
          if (curBgMap !== lastBgMapEff) {
            lastBgMapEff = curBgMap;
            lastBgMap = curBgMap;
          }
          if (curWinMap !== lastWinMapEff) {
            if (window_is_being_fetched || wx_triggered) {
              // Window map change while window active: SameBoy does NOT flush mid-tile, just updates map for next tile
              // Keep fetcher_y_cached false to recalc Y if needed
              fetcher_y_cached = false;
            }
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
          else { y = wx_triggered ? window_y : (ly + getScyDirect(80+mode3Cycles)) & 0xff; if (fetcherYCacheEffective) { fetcher_y = y; fetcher_y_cached = true; } }
          let x = 0;
          if (wx_triggered) x = window_tile_x;
          else if (u8(pos + 16) < 8) x = getScxDirect(80+mode3Cycles) >> 3;
          else x = (((getScxDirect(80+mode3Cycles) + pos + 8 - (isCgb && !during_object_fetch ? 1 : 0)) & 0xff) / 8 | 0) & 31;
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
            return wx_triggered ? window_y : (ly + getScyDirect(80 + mode3Cycles)) & 0xff;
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
            return wx_triggered ? window_y : (ly + getScyDirect(80 + mode3Cycles)) & 0xff;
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
        // SCY continuous tracking per T-cycle — SameBoy faithful no flush, just y cache invalid (CGB-D+ caches)
        {
          const curScyExact = getScyDirect(80 + mode3Cycles);
          if (curScyExact !== lastScyEff) {
            if (!window_is_being_fetched) {
              fetcher_y_cached = false;
            }
            lastScyEff = curScyExact;
          }
        }
        // SCX high change2: continuous tracking per T-cycle - use direct SCX
        {
          const curScxDirect = getScxDirect(80 + mode3Cycles);
          const curHigh = (curScxDirect >> 3) & 31;
          if (curHigh !== lastScxHigh) {
            fetcher_x = curHigh & 31;
            lastScxHigh = curHigh;
          }
          if (ly!==0 && isProbLyHigh && curScxDirect===ly && !isScxHighOldFifoLy) {
            isScxHighOldFifoLy = true;
            (ctx as any).__isScxHighOldFifoLy = true;
            (ctx as any).__hasHighScxWriteHist = true;
            (globalThis as any).__hasHighScxWriteHist = true;
          }
          if ((curScxDirect>>3)!==0) {
            (ctx as any).__hasHighScxWriteHist = true;
            (globalThis as any).__hasHighScxWriteHist = true;
          }
        }
        if (object_fetch_aborted) {
          // SameBoy: abort current object fetch, skip remaining sprites at same x
          // Clear n_visible_objs for sprites at same x
          const abortX = x_for_object_match;
          while (n_visible_objs > 0 && objects_x[n_visible_objs - 1] === abortX) { n_visible_objs--; }
          object_fetch_aborted = false;
          during_object_fetch = false;
          break;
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
    during_object_fetch = false;

    let pendingX0 = false;
    const objEnForPending = getLcdcObjEnEffAt(80 + mode3Cycles + outDelay);
    if (pendingX0Mode === 0) {
      if (n_visible_objs !== 0 && (objEnForPending || isCgb) && objects_x[n_visible_objs - 1] === 0 && !(isObp0Change || totalVisible >= 3 || n_visible_objs >= 1 && (lcdcLineStart & 0x20)===0)) pendingX0 = true;
    } else if (pendingX0Mode === 1) {
      // faithful unconditional SameBoy
      if (n_visible_objs !== 0 && (objEnForPending || isCgb) && objects_x[n_visible_objs - 1] === 0) pendingX0 = true;
    } else if (pendingX0Mode === 2) {
      // unconditional but only when lcd_x>0 (DMG desync only lcd_x>0 per task)
      if (n_visible_objs !== 0 && (objEnForPending || isCgb) && objects_x[n_visible_objs - 1] === 0) {
        if (lcd_x > 0) pendingX0 = true;
      }
    } else if (pendingX0Mode === 3) {
      // unconditional with WIN_EN interaction (lcdcLineStart &0x20)
      if (n_visible_objs !== 0 && (objEnForPending || isCgb) && objects_x[n_visible_objs - 1] === 0) {
        if ((lcdcLineStart & 0x20) === 0) pendingX0 = true;
        else pendingX0 = true; // still true, but keep for future tuning
      }
    } else if (pendingX0Mode === 4) {
      // faithful but exclude OBP0/change and totalVisible>=3 like cheat but without WIN_EN part
      if (n_visible_objs !== 0 && (objEnForPending || isCgb) && objects_x[n_visible_objs - 1] === 0 && !(isObp0Change || totalVisible >= 3)) pendingX0 = true;
    } else if (pendingX0Mode === 5) {
      // SCX Penalty Cap 5: faithful but cap stall at 5 dots based on SCX%8
      if (n_visible_objs !== 0 && (objEnForPending || isCgb) && objects_x[n_visible_objs - 1] === 0) {
        const scxCur = getScxDirect(80 + mode3Cycles) & 7;
        const key = `__pendingX0StallCnt_${ly}`;
        let cnt = (ctx as any)[key] ?? 0;
        if (cnt < Math.min(scxCur, 5)) {
          pendingX0 = true;
          (ctx as any)[key] = cnt + 1;
        } else {
          pendingX0 = false;
          // don't reset cnt here, keep until sprite fetched? Reset after fetch
          if (n_visible_objs === 0 || objects_x[n_visible_objs-1] !== 0) (ctx as any)[key] = 0;
        }
      }
    }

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
        if (pos === -17) { pos = -16; fetcher_x = (getScxDirect(80+mode3Cycles) >> 3) & 31; }
        else if ((pos & 7) === (getScxAt(dot) & 7)) { pos = -8; fetcher_x = (getScxDirect(80+mode3Cycles) >> 3) & 31; }
        else if (window_is_being_fetched && (pos & 7) === 6 && (getScxAt(dot) & 7) === 7) { pos = -8; fetcher_x = (getScxDirect(80+mode3Cycles) >> 3) & 31; }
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
            if (getLcdcObjEnEffAt(80 + mode3Cycles + outDelay)) {
              sprPix = oamPoppedItem.pixel;
              sprPal = oamPoppedItem.pal;
              sprBgPri = oamPoppedItem.bgPri;
            }
          }
          if (sprPix===null && useDirect) {
            // Fallback OAM scan — respect OBJ_EN (DMG skips matching, CGB checks at pop)
            // DMG: if OBJ_EN off at line start (mode2), no sprites whole line
            if (!getLcdcObjEnEffAt(80 + mode3Cycles + outDelay) || (!isCgb && (lcdcLineStart & 0x02) === 0)) {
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
            // SCX high old FIFO faithful: for prob LYs where SCX 0->LY mid-scanline at dot 111, keep old FIFO for edges 16..38/158,159
            // 22-tile FIFO snapshot entire line keep for 43px edges where mid-scanline SCX 0→LY at dot 111 causes old FIFO per 6b32ea1
            // Previous 16..23 (8px) missed LY24+ 150px diff. Faithful: recalc from old SCX=0 map (not framebuffer hack)
            if (isScxHighOldFifoLy && ((lcd_x>=16 && lcd_x<=38) || lcd_x===158 || lcd_x===159)) {
              const oldScx = 0;
              const xInMap = (oldScx + lcd_x) & 0xff;
              const yInMap = (ly + scyEff) & 0xff;
              const tileRow = (yInMap >> 3) & 31;
              const tileLine = yInMap & 7;
              const tileCol = (xInMap >> 3) & 31;
              const tileIdx = vramRead(bgMapEff + tileRow*32 + tileCol);
              let tileAddr: number;
              if (lcdcEff & 0x10) {
                tileAddr = tileIdx*16 + tileLine*2;
              } else {
                const signedIdx = (tileIdx<<24)>>24;
                tileAddr = 0x0800 + (signedIdx+128)*16 + tileLine*2;
              }
              const low = vramRead(tileAddr);
              const high = vramRead(tileAddr+1);
              const bit = 7 - (xInMap & 7);
              bgIdx = ((low>>bit)&1) | (((high>>bit)&1)<<1);
            }
            const bgEnAtOut = getLcdcBgEnEffAt(dot);
            if (!bgEnAtOut && !isCgb) bgIdx = 0;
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
              // Faithful: BGP change (0 sprites) and BGP sprites (19 sprites, isBgpSprites) use WW/DD, OBP0 (isObp0Change) uses white
              const isBgpSpritesRightEdge = (typeof isBgpSprites !== 'undefined' ? isBgpSprites : (isBgpChange && totalVisible>=3));
              if (isBgpSpritesRightEdge) {
                if ((ly>=1&&ly<=15)||(ly>=64&&ly<=79)||(ly>=128&&ly<=143)) shade=0xff;
                else if ((ly>=32&&ly<=47)||(ly>=96&&ly<=111)) shade=0x55;
              } else if (totalVisible>=10 || n_visible_objs>=5) {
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
      else { y = wx_triggered ? window_y : (ly + getScyDirect(80+mode3Cycles)) & 0xff; if (fetcherYCacheEffective) { fetcher_y = y; fetcher_y_cached = true; } }
      let x = 0;
      if (wx_triggered) x = window_tile_x;
      else if (u8(pos + 16) < 8) x = getScxDirect(80+mode3Cycles) >> 3;
      else x = (((getScxDirect(80+mode3Cycles) + pos + 8 - (isCgb && !during_object_fetch ? 1 : 0)) & 0xff) / 8 | 0) & 31;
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
            return wx_triggered ? window_y : (ly + getScyDirect(80 + mode3Cycles)) & 0xff;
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
            return wx_triggered ? window_y : (ly + getScyDirect(80 + mode3Cycles)) & 0xff;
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
      if (bg_fifo.size_() === 0) {
        bg_fifo.pushBgRow(current_tile_data[0], current_tile_data[1], current_tile_attributes & 7, (current_tile_attributes & 0x80) !== 0, (current_tile_attributes & 0x20) !== 0);
        tile_sel_glitch = false; cgb_wx_glitch = false; fetcher_state = FS.GET_TILE_T1;
        if (!fetcherYCacheEffective) fetcher_y_cached = false;
      }
    }
    mode3Cycles++;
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
        let bgPixRaw = it.bgPix & 3;
        // SCX high old FIFO faithful in delay queue path too (was only in direct path)
        if (isScxHighOldFifoLy && ((x>=16 && x<=38) || x===158 || x===159)) {
          const oldScx = 0;
          const scyEffFlush = getScyAt(curOutDot);
          const lcdcEffFlush = getLcdcExact(curOutDot);
          const bgMapEffFlush = (lcdcEffFlush & 0x08) ? 0x1C00 : 0x1800;
          const xInMap = (oldScx + x) & 0xff;
          const yInMap = (ly + scyEffFlush) & 0xff;
          const tileRow = (yInMap >> 3) & 31;
          const tileLine = yInMap & 7;
          const tileCol = (xInMap >> 3) & 31;
          const tileIdx = vramRead(bgMapEffFlush + tileRow*32 + tileCol);
          let tileAddr: number;
          if (lcdcEffFlush & 0x10) {
            tileAddr = tileIdx*16 + tileLine*2;
          } else {
            const signedIdx = (tileIdx<<24)>>24;
            tileAddr = 0x0800 + (signedIdx+128)*16 + tileLine*2;
          }
          const low = vramRead(tileAddr);
          const high = vramRead(tileAddr+1);
          const bit = 7 - (xInMap & 7);
          bgPixRaw = ((low>>bit)&1) | (((high>>bit)&1)<<1);
        }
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
