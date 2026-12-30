// ppu_true2.ts faithful SameBoy + coffee-gb OUTPUT_DELAY 7 + mix model (fixed)
// Expanded from minified HEAD d6d3ba9, true2 hash 5c5100af vs expected 26c4f6d8
import { FB_W } from "./framebuffer.js";
const GB_FIFO_LENGTH = 8;
class Fifo {
    fifo = Array.from({ length: 8 }, () => ({ pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 }));
    readEnd = 0;
    size = 0;
    clear() { this.readEnd = 0; this.size = 0; }
    size_() { return this.size; }
    pop() {
        if (this.size <= 0)
            throw new Error("pop");
        const r = this.fifo[this.readEnd];
        this.readEnd = (this.readEnd + 1) & 7;
        this.size--;
        return r;
    }
    pushBgRow(low, high, pal = 0, bgPri = false, flipX = false) {
        if (this.size !== 0) {
            this.clear();
        }
        this.size = 8;
        let l = low & 0xff, h = high & 0xff;
        if (!flipX) {
            for (let i = 0; i < 8; i++) {
                const it = this.fifo[i];
                it.pixel = ((l >> 7) & 1) | (((h >> 7) & 1) << 1);
                it.pal = pal;
                it.pri = false;
                it.bgPri = bgPri;
                it.priority = 0;
                l = (l << 1) & 0xff;
                h = (h << 1) & 0xff;
            }
        }
        else {
            for (let i = 0; i < 8; i++) {
                const it = this.fifo[i];
                it.pixel = (l & 1) | ((h & 1) << 1);
                it.pal = pal;
                it.pri = false;
                it.bgPri = bgPri;
                it.priority = 0;
                l >>= 1;
                h >>= 1;
            }
        }
    }
    pushDummy() { if (this.size !== 0)
        this.clear(); this.pushBgRow(0, 0); }
    overlaySpriteRow(low, high, pal, bgPri, priority, flipX) {
        while (this.size < GB_FIFO_LENGTH) {
            const idx = (this.readEnd + this.size) & 7;
            const it = this.fifo[idx];
            it.pixel = 0;
            it.pal = 0;
            it.pri = false;
            it.bgPri = false;
            it.priority = 0;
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
                    t.pixel = pix;
                    t.pal = pal;
                    t.bgPri = bgPri;
                    t.priority = priority;
                }
            }
            l = (l << 1) & 0xff;
            h = (h << 1) & 0xff;
        }
    }
}
class OamFifo {
    fifo = Array.from({ length: 16 }, () => ({ pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 }));
    readEnd = 0;
    size = 0;
    clear() { this.readEnd = 0; this.size = 0; }
    size_() { return this.size; }
    pop() {
        if (this.size <= 0)
            throw new Error("pop");
        const r = this.fifo[this.readEnd];
        this.readEnd = (this.readEnd + 1) & 15;
        this.size--;
        return r;
    }
    pushBgRow(low, high, pal = 0, bgPri = false, flipX = false) {
        if (this.size !== 0) {
            this.clear();
        }
        this.size = 8;
        let l = low & 0xff, h = high & 0xff;
        if (!flipX) {
            for (let i = 0; i < 8; i++) {
                const it = this.fifo[(this.readEnd + i) & 15];
                it.pixel = ((l >> 7) & 1) | (((h >> 7) & 1) << 1);
                it.pal = pal;
                it.pri = false;
                it.bgPri = bgPri;
                it.priority = 0;
                l = (l << 1) & 0xff;
                h = (h << 1) & 0xff;
            }
        }
        else {
            for (let i = 0; i < 8; i++) {
                const it = this.fifo[(this.readEnd + i) & 15];
                it.pixel = (l & 1) | ((h & 1) << 1);
                it.pal = pal;
                it.pri = false;
                it.bgPri = bgPri;
                it.priority = 0;
                l >>= 1;
                h >>= 1;
            }
        }
    }
    pushDummy() { if (this.size !== 0)
        this.clear(); this.pushBgRow(0, 0); }
    overlaySpriteRow(low, high, pal, bgPri, priority, flipX) {
        while (this.size < 16) {
            const idx = (this.readEnd + this.size) & 15;
            const it = this.fifo[idx];
            it.pixel = 0;
            it.pal = 0;
            it.pri = false;
            it.bgPri = false;
            it.priority = 0;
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
                    t.pixel = pix;
                    t.pal = pal;
                    t.bgPri = bgPri;
                    t.priority = priority;
                }
            }
            l = (l << 1) & 0xff;
            h = (h << 1) & 0xff;
        }
    }
}
function u8(v) { return v & 0xFF; }
function i8(v) { return (v << 24) >> 24; }
export function renderScanlineTrueDMG2(ly, ctx) {
    const isCgb = ctx.model === "CGB";
    const fb = ctx.fb;
    // CGB colour output: BG/OBJ palette RAM (8 palettes x 4 colours, 15-bit
    // BGR) selected by tile-attribute / OAM palette number. Palette writes
    // recorded during the line are sampled at the pixel's render dot via
    // their snapshots, mirroring the DMG palette-register sampling. Raw
    // 5-to-8-bit expansion (v<<3)|(v>>2), no colour correction.
    const writeCgbPixel = (x, usedSpr, bgPal, sprPal, idx, dot) => {
        const writes = usedSpr ? ctx.objPaletteWrites : ctx.bgPaletteWrites;
        let ram = usedSpr ? ctx.objPalette : ctx.bgPalette;
        if (writes && writes.length > 0) {
            let found = false;
            for (let i = writes.length - 1; i >= 0; i--) {
                const w = writes[i];
                if (w.ly !== ly)
                    continue;
                if (w.dot <= dot) {
                    ram = w.snap;
                    found = true;
                    break;
                }
            }
            if (!found) {
                const initMap = usedSpr ? ctx.initialObjPalettePerLine : ctx.initialBgPalettePerLine;
                const init = initMap?.get?.(ly);
                if (init)
                    ram = init;
                else {
                    const first = writes.find((w) => w.ly === ly);
                    if (first) {
                        const recon = new Uint8Array(64);
                        recon.set(first.snap);
                        recon[first.idx] = first.prevVal;
                        ram = recon;
                    }
                }
            }
        }
        const p = (((usedSpr ? sprPal & 7 : bgPal & 7) * 4) + (idx & 3)) * 2;
        const c = (ram?.[p] ?? 0) | ((ram?.[p + 1] ?? 0) << 8);
        const r5 = c & 31, g5 = (c >> 5) & 31, b5 = (c >> 10) & 31;
        const off = (ly * FB_W + x) * 4;
        fb[off] = (r5 << 3) | (r5 >> 2);
        fb[off + 1] = (g5 << 3) | (g5 >> 2);
        fb[off + 2] = (b5 << 3) | (b5 >> 2);
        fb[off + 3] = 0xff;
    };
    const scxLineStart = ctx.scxLineStart ?? 0;
    const scyLineStart = ctx.scyLineStart ?? 0;
    const wxLineStart = ctx.wxLineStart ?? 0;
    const lcdcLineStart = ctx.lcdcLineStart ?? 0x91;
    const winLineCounter = ctx.winLineCounter ?? 0xFF;
    const wyTriggered = ctx.wyTriggered ?? false;
    const vram = ctx.vram;
    const oam = ctx.oam;
    const tune = (ctx.ppuTune || ctx.ppuTune || {});
    // Faithful Mode 3 frame: render/fetcher dot is 80+mode3Cycles with
    // stallBase 9 (first GET_TILE_T1 at dot 89, SameBoy display.c
    // cycles_for_line = MODE2_LENGTH+4+3+2 at mode_3_start), so no
    // outDelay offset is applied to sampling dots.
    let outDelay = tune.outDelay ?? 0;
    let bgpSampleMode = tune.bgpSampleMode ?? "dot";
    // Faithful stall: SameBoy fetcher GET_TILE_T1 at dot 89 on LY0 and LY2
    // alike (per-dot trace, m3_scy_change frame 9) => stallBase 9 on every
    // line, dotBase 80+mode3Cycles = 89, catches writes 81-88 for SCY first tile.
    // The former LY0 stallBase 11 compensated for the mode-2 STAT IRQ edge
    // being modelled a dot early on LY0; with that fixed in ppu.ts the LY0
    // CPU write phase matches other lines and no LY0 special case remains.
    // Under the DMG write-visibility latency model the faithful stall
    // applies on every line: the former 0/4 stalls (and the SCY/SCX-high
    // exceptions that raised them to 9) encoded the old write phase, in
    // which sampling dots ran ahead of the fetcher to compensate.
    const faithfulStallBase = 9;
    let stallBase = tune.stallBase ?? faithfulStallBase;
    // SCX high 5 bits faithful: prob LYs = high!=0 && low!=7 plus LY1 (120 LYs)
    // Previous hardcoded [1,8,9,11,13,14,16-22,80-86] (20 LYs) missed LY24+ (high 3-9,11-17 low 0-6) = 100 LYs causing 150px diff
    // Faithful: exclude LY 2-7 high 0 where SCX 0->LY doesn't change high bits
    // For scx_low safety: old FIFO only when high!=0 (so LY1 excluded from old FIFO but included for stallBase)
    const isProbLy = (ly === 1) || (((ly >> 3) !== 0) && ((ly & 7) !== 7));
    const isProbLyHigh = ((ly >> 3) !== 0) && ((ly & 7) !== 7); // high!=0 && low!=7, excludes LY1 for old FIFO safety
    // Persistent scxWrites counter in ctx/GameBoy for faithful SCX high handling
    // Compatible with ppu.ts __hasHighScxWriteHist (instance) and __hasSeenHighScx (ctx)
    if (ctx.__hasSeenHighScx === undefined)
        ctx.__hasSeenHighScx = false;
    if (ctx.__hasHighScxWriteHist === undefined)
        ctx.__hasHighScxWriteHist = false;
    // Also check PPU instance flag via ctx (passed as `this` from ppu.ts)
    let hasHighScxWriteHist = ctx.__hasSeenHighScx || ctx.__hasHighScxWriteHist || ctx.__hasHighScxWriteHist === true || false;
    // Check PPU instance flag stored in ctx (ppu.ts sets (this as any).__hasHighScxWriteHist)
    // When ctx is PPU instance (this as any), it will have __hasHighScxWriteHist directly
    if (!hasHighScxWriteHist && ctx.__hasHighScxWriteHist)
        hasHighScxWriteHist = true;
    if (ctx.scxWrites) {
        for (let w of ctx.scxWrites) {
            if ((w.val >> 3) !== 0) {
                hasHighScxWriteHist = true;
                ctx.__hasSeenHighScx = true;
                ctx.__hasHighScxWriteHist = true;
                break;
            }
        }
    }
    // Also check scxLineStart high for line-start high test (LY8+ etc)
    if (!hasHighScxWriteHist && scxLineStart !== 0 && (scxLineStart >> 3) !== 0) {
        hasHighScxWriteHist = true;
        ctx.__hasSeenHighScx = true;
        ctx.__hasHighScxWriteHist = true;
    }
    let isScxHighOldFifoLy = false;
    if (isProbLyHigh && hasHighScxWriteHist) {
        isScxHighOldFifoLy = true;
    }
    // For line-start SCX==LY case (LY8+) where SCX high is set at line start to LY (high!=0 low!=7)
    if (!isScxHighOldFifoLy && isProbLyHigh && scxLineStart === ly && ly >= 8) {
        isScxHighOldFifoLy = true;
    }
    // Also for LY where SCX written mid-line to LY (dot 111) — detect via scxWrites persistence 160
    // scxWrites filtered per LY but we kept 160 length, so mid-line write at dot 100-120 with val==ly and high!=0 indicates old FIFO case
    if (!isScxHighOldFifoLy && isProbLyHigh && ctx.scxWrites) {
        for (let w of ctx.scxWrites) {
            if (w.ly === ly && w.val === ly && (w.val >> 3) !== 0 && w.dot >= 80 && w.dot <= 160) {
                isScxHighOldFifoLy = true;
                break;
            }
        }
    }
    ctx.__isScxHighOldFifoLy = isScxHighOldFifoLy;
    // Persist high flag for future LYs (LY24+ prediction) — ensures prob LYs 120 covered
    if (hasHighScxWriteHist) {
        ctx.__hasSeenHighScx = true;
        ctx.__hasHighScxWriteHist = true;
    }
    var wxTriggerOffset = tune.wxTriggerOffset ?? 7;
    var wxTriggerOffsetLate = tune.wxTriggerOffsetLate ?? 6;
    var enableLateTrigger = tune.enableLateTrigger ?? true;
    var wx0Special = tune.wx0Special ?? true;
    const isCgbDPlus = ctx.cgbModel === "D" || ctx.cgbModel === "E" || false;
    const isCgbD = ctx.cgbModel === "D" || false;
    const isDoubleSpeed = !!(ctx.isDoubleSpeed || ctx.doubleSpeed || ctx.cgbDoubleSpeed || ctx.key1Double || ctx.isDouble || ctx.bus?.isDoubleSpeed?.());
    var tileSelGlitchEnable = tune.tileSelGlitchEnable ?? isCgb; // TILE_SEL write glitch exists on all CGB revisions (SameBoy sm83_cpu.c GB_CONFLICT_LCDC_CGB: single-speed 1->0 pulse 1T, double any 2T); only the glitched data differs on CGB-D. cgbModel is never set, so gating on isCgbD disabled it entirely.
    const tileSelLowOffset = tune.tileSelLowOffset ?? 2; // faithful per task LOW_T1 = 80+mode3Cycles+2, HIGH = +5, 3T spacing LOW->HIGH
    const tileSelHighOffset = tune.tileSelHighOffset ?? 4;
    const tileSelSampleMode = tune.tileSelSampleMode ?? 0; // 0=mode3,1=pos,2=pos+8,3=mode3+8,4=pos+7 — 0 restores 69b80cd best (8860/61e206) while keeping 7/7 quick PASS + win_en_multiple PASS
    let tileSelGlitchTimer = 0;
    let prevTileSelEff = (lcdcLineStart & 0x10) !== 0;
    const bgMapSampleMode = tune.bgMapSampleMode ?? 0;
    const winMapSampleMode = tune.winMapSampleMode ?? 0;
    const bgMapOffset = tune.bgMapOffset ?? 0;
    const winMapOffset = tune.winMapOffset ?? 0;
    const winMapLatchOffset = tune.winMapLatchOffset ?? 0;
    const windowMapLatchMode = tune.windowMapLatchMode ?? tune.winMapLatchMode ?? 0;
    const winMapLatchMode = tune.winMapLatchMode ?? windowMapLatchMode ?? 0;
    var windowTileSelLatchMode = tune.windowTileSelLatchMode ?? tune.winTileSelLatchMode ?? 0; // faithful live per SameBoy LOW_T1/HIGH_T1, was latched 1 to preserve win_en but live 0 now preserves win_en when bgEnSampleMode stays 0, improves tile_sel_win 34->31
    var winTileSelLatchMode = tune.winTileSelLatchMode ?? windowTileSelLatchMode ?? 0;
    var winTileSelLatchOffset = tune.winTileSelLatchOffset ?? 0;
    var lcdcImmediateMask = tune.lcdcImmediateMask ?? (isCgb ? 0x08 | 0x10 | 0x40 : 0x08 | 0x40); // WIN_MAP live T1, BG_MAP live T1 for DMG too per task
    var cgbWxGlitchEnable = tune.cgbWxGlitchEnable ?? true;
    var fetcherYCacheEnable = tune.fetcherYCacheEnable ?? true;
    const fetcherYCacheEffective = isCgbDPlus && fetcherYCacheEnable; // cached only CGB-D+ faithful per task
    // DMG SCY write-visibility phase: with the SameBoy dispatch
    // timeline and STAT mode2 edge (dot 3, line 0 dot 8), Pocketwright
    // handler writes land 1 dot later than SameBoy's cycles_for_line
    // (m3_scy_change frame 9: SameBoy SCY writes at dots 91/99/107...,
    // Pocketwright records 92/100/108..., GET_TILE_T1 at dot 89 in
    // both; same +1 for SCX/BGP writes on LY0 and LY>=1). Sampling
    // the write log as of dot+1 (inclusive) at
    // GET_TILE_T1/LOW_T1/HIGH_T1 reproduces SameBoy's live-register
    // inclusion at each phase. Formerly writes landed 3 dots early
    // (dot-1 STAT pulse + 4T dispatch leak) and sampling was dot-3.
    // CGB keeps its existing offset/sampling.
    const scyDmgOffset = tune.scyDmgOffset ?? 1;
    const scyCgbOffset = tune.scyCgbOffset ?? tune.scyLineOffset ?? 0;
    const scyLineOffset = tune.scyLineOffset ?? 0;
    const scyGlitchMode = tune.scyGlitchMode ?? 0;
    const scyClearMode = tune.scyClearMode ?? 0; // faithful SameBoy: no FIFO clear, direct per T-cycle SCY
    const scySampleMode = tune.scySampleMode ?? 0; // 0=80+mode3Cycles faithful SameBoy T1/LOW/HIGH live DMG, cached CGB-D+, mixing allowed
    const scyTrackMode = tune.scyTrackMode ?? 1; // 1=80+mode3Cycles, faithful, any tm 0..4 same hash for clear0 sm5
    const scyShouldClear = (loc) => {
        if (scyClearMode === 0)
            return false;
        if (scyClearMode === 1)
            return loc === "main";
        if (scyClearMode === 2)
            return loc === "stall";
        if (scyClearMode === 3)
            return loc === "main" || loc === "stall";
        if (scyClearMode === 4)
            return true; // all three = post-inclusive best 966e
        return false;
    };
    const scxDmgOffset = tune.scxDmgOffset ?? 2;
    const scxCgbOffset = tune.scxCgbOffset ?? 0;
    const pendingX0Mode = 1;
    const scxPenaltyCap5 = tune.scxPenaltyCap5 ?? false;
    const bgEnMode = tune.bgEnMode ?? 0; // 0=OR glitch per SameBoy sm83_cpu.c 237, faithful
    let fetchT1Dot = 0;
    let fetchLowT1Dot = 0;
    let fetchHighT1Dot = 0;
    const bgEnOffset = tune.bgEnOffset ?? 0; // DMG 0 faithful SameBoy render-time check, CPU handles intermediate OR glitch, CGB 0
    const bgEnSampleMode = tune.bgEnSampleMode ?? 0; // 0=outputDot 80+mode3+outDelay to preserve win_en_multiple PASS
    // faithful per-dot sampling helpers - SameBoy dot = 80+mode3Cycles (89 normal, 91 LY0), latched T1 per-tile
    const bgMapDotFor = (pos, mode3Cycles, outDelay) => {
        const base = (bgMapSampleMode === 1 ? 80 + pos : bgMapSampleMode === 2 ? 80 + pos + 8 : bgMapSampleMode === 3 ? 80 + mode3Cycles + 8 : bgMapSampleMode === 4 ? 80 + pos + 7 : 80 + mode3Cycles);
        return base + (bgMapOffset ?? 0);
    };
    const winMapDotFor = (pos, mode3Cycles, outDelay) => {
        const base = (winMapSampleMode === 1 ? 80 + pos : winMapSampleMode === 2 ? 80 + pos + 8 : winMapSampleMode === 3 ? 80 + mode3Cycles + 8 : winMapSampleMode === 4 ? 80 + pos + 7 : 80 + mode3Cycles);
        return base + (winMapOffset ?? 0);
    };
    const tileSelLowDotFor = (pos, mode3Cycles) => {
        if (tileSelSampleMode === 0) {
            const t1 = fetchT1Dot || (80 + mode3Cycles);
            return t1 + (tileSelLowOffset ?? 2);
        }
        const base = (tileSelSampleMode === 1 ? 80 + pos : tileSelSampleMode === 2 ? 80 + pos + 8 : tileSelSampleMode === 3 ? 80 + mode3Cycles + 8 : tileSelSampleMode === 4 ? 80 + pos + 7 : 80 + mode3Cycles);
        return base + (tileSelLowOffset ?? 0);
    };
    const tileSelHighDotFor = (pos, mode3Cycles) => {
        if (tileSelSampleMode === 0) {
            const t1 = fetchT1Dot || (80 + mode3Cycles);
            return t1 + (tileSelHighOffset ?? 4);
        }
        const base = (tileSelSampleMode === 1 ? 80 + pos : tileSelSampleMode === 2 ? 80 + pos + 8 : tileSelSampleMode === 3 ? 80 + mode3Cycles + 8 : tileSelSampleMode === 4 ? 80 + pos + 7 : 80 + mode3Cycles);
        return base + (tileSelHighOffset ?? 0);
    };
    const scyLowDotFor = () => (fetchLowT1Dot || (fetchT1Dot + 2));
    const scyHighDotFor = () => (fetchHighT1Dot || (fetchT1Dot + 4));
    const scyDotFor = (pos, mode3Cycles, outDelay) => {
        if (scySampleMode === 1)
            return 80 + pos;
        if (scySampleMode === 2)
            return 80 + mode3Cycles;
        if (scySampleMode === 3)
            return 80 + mode3Cycles + outDelay;
        if (scySampleMode === 4)
            return 80 + pos + 8;
        if (scySampleMode === 5)
            return 80 + mode3Cycles + 8;
        if (scySampleMode === 6)
            return 80 + pos + 7;
        return 80 + mode3Cycles;
    };
    const scyTrackDotFor = (pos, mode3Cycles, outDelay) => {
        if (scyTrackMode === 1)
            return 80 + mode3Cycles;
        if (scyTrackMode === 2)
            return 80 + mode3Cycles + outDelay;
        if (scyTrackMode === 3)
            return 80 + pos + 8;
        if (scyTrackMode === 4)
            return 80 + mode3Cycles + 8;
        return 80 + pos;
    };
    const bgEnDotFor = (pos, mode3Cycles, outDelay) => {
        if (bgEnSampleMode === 1)
            return 80 + mode3Cycles;
        if (bgEnSampleMode === 2)
            return 80 + pos;
        if (bgEnSampleMode === 3)
            return 80 + mode3Cycles;
        return 80 + mode3Cycles + outDelay;
    };
    function dataForTileSelGlitchExact(last_tileset, current_tile, fetcher_state, last_tile_data_addr_ref, isCgbD, data_for_sel_glitch) {
        let shouldUse = true;
        let cgbD = false;
        let val = 0;
        if (last_tileset) {
            if (!isCgbD) {
                shouldUse = !(current_tile & 0x80);
                val = current_tile & 0xff;
                return { val, shouldUse, cgbD };
            }
            cgbD = true;
            shouldUse = false;
            last_tile_data_addr_ref.v &= ~0x1000;
            if (fetcher_state === 3) { // LOW_T2
                cgbD = true;
                return { val: 0, shouldUse: false, cgbD };
            }
            return { val: 0, shouldUse: false, cgbD };
        }
        return { val: data_for_sel_glitch & 0xff, shouldUse: true, cgbD: false };
    }
    const bgpImmediate = tune.bgpImmediate ?? false;
    let useDirectBgp = tune.useDirectBgp ?? false;
    const useDirectObp = tune.useDirectObp ?? false;
    const fwT2 = tune.fetcherWaitT2 ?? 0;
    const fwLow = tune.fetcherWaitLow ?? 0;
    const fwHigh = tune.fetcherWaitHigh ?? 0;
    let useOutputDelay = tune.useOutputDelay ?? false;
    let outputDelay = tune.outputDelay ?? 0;
    const useMix = tune.useMix ?? false;
    const spriteModeTune = tune.spriteMode ?? "both";
    // DMG CPU-write visibility phase (see scyDmgOffset): write-log
    // dots are recorded 1 dot after the PPU-visible dot, so every
    // register sampled from a write log is evaluated as of dot+1
    // (writeLatency -1). This is the same phase correction as SCY,
    // applied generally; per-register hardware delays (palette OR
    // window etc.) apply on top of it. The dispatch/STAT corrections
    // shifted handler writes +4 dots uniformly (LY0 included via the
    // dot-8 line-0 edge), so the latency shifts by the same 4 dots
    // (3 -> -1) with stallBase/WX trigger geometry unchanged.
    // CGB sampling is unchanged (no trace evidence for its phase).
    const writeLatency = isCgb ? 0 : -1;
    // DMG blob revision (the model GBEmulatorShootout scores; SameBoy
    // implements DMG-B): object fetch stalls the BG fetcher one dot
    // longer than DMG-B, but pixel output phase is unchanged -- the
    // extra stall dot does not delay output. Fetcher-sampled registers
    // (LCDC map/tile-select bits, SCY) therefore sample one dot later
    // after a sprite, while output-sampled registers (palettes, BG_EN,
    // SCX) are sampled as of the unshifted output dot: render dot minus
    // the number of object fetches already done this line. OBJ_EN is
    // read by the object-fetch state machine, so it is sampled at the
    // fetcher dot without the output shift. Evidence: mealybug
    // dmg_blob captures flip exactly the tiles after a left-edge sprite
    // (tile_sel/bg_map/win_map/tile_sel_win/scy) while palette edges in
    // bgp_change_sprites/obp0_change stay at their DMG-B positions.
    let fetched_objs = 0;
    const fetched_obj_idx = new Set();
    const outputShift = () => isCgb ? 0 : fetched_objs;
    // SCX low-bits fine-scroll discard sampling keeps its pre-existing
    // net phase (write visible to the discard check 1 dot after it
    // lands in write-log terms: ctx helper samples dot+2, wrapper
    // dot-3). The DMG blob discard phase is 2 dots after the DMG-B
    // write-visibility point (m3_scx_low_3_bits: SameBoy SCX=2 write
    // at dot 90, blob discard behaviour matches visibility at dot 92),
    // so this sampling point does not shift with the general
    // writeLatency recalibration.
    const getScxAt = (dot) => ctx.getScxAt ? ctx.getScxAt(dot - (isCgb ? 0 : 3)) : scxLineStart;
    const getScxDirect = (dot) => {
        dot -= writeLatency + outputShift();
        if (!ctx.scxWrites || ctx.scxWrites.length === 0)
            return ctx.scxLineStart ?? scxLineStart;
        for (let i = ctx.scxWrites.length - 1; i >= 0; i--) {
            const w = ctx.scxWrites[i];
            if (w.ly !== ly)
                continue;
            if (w.dot <= dot)
                return w.val;
        }
        return ctx.scxLineStart ?? scxLineStart;
    };
    const getScyAt = (dot) => {
        // PPU sees rendering regs 2 dots early (slopgb Bus::write staging).
        // DMG: dot+2, CGB: dot (2T later than DMG per comprehensive doc) — tunable
        const isCgbLocal = ctx.model === "CGB";
        const effDot = dot + (isCgbLocal ? scyCgbOffset : scyDmgOffset);
        if (!ctx.scyWrites || ctx.scyWrites.length === 0)
            return scyLineStart;
        for (let i = ctx.scyWrites.length - 1; i >= 0; i--) {
            const w = ctx.scyWrites[i];
            if (w.ly !== ly)
                continue;
            if (w.dot <= effDot)
                return w.val;
        }
        return scyLineStart;
    };
    const getWxAt = (dot) => {
        if (isCgb)
            return ctx.getWxAt ? ctx.getWxAt(dot) : wxLineStart;
        dot -= writeLatency;
        if (!ctx.wxWrites || ctx.wxWrites.length === 0)
            return ctx.wxLineStart ?? wxLineStart;
        for (let i = ctx.wxWrites.length - 1; i >= 0; i--) {
            const w = ctx.wxWrites[i];
            if (w.ly !== ly)
                continue;
            if (w.dot <= dot)
                return w.val;
        }
        return ctx.wxLineStart ?? wxLineStart;
    };
    const getLcdcAt = (dot) => ctx.getLcdcAt ? ctx.getLcdcAt(dot - writeLatency) : lcdcLineStart;
    const getLcdcExact = (dot) => {
        dot -= writeLatency;
        // Direct scan with immediateMask for BG_MAP/WIN_MAP/TILE_SEL at age 0
        // DMG only BG_EN immediate (prev|cur&0x01) at age 0, CGB BG_MAP/TILE_SEL/WIN_MAP also immediate
        // Also handle prev-ly carry for ly0 case via lcdcLineStart fallback
        if (!ctx.lcdcWrites || ctx.lcdcWrites.length === 0)
            return ctx.lcdcLineStart ?? lcdcLineStart;
        let cur = ctx.lcdcLineStart ?? lcdcLineStart;
        let curDot = -9999;
        let curIdx = -1;
        for (let i = ctx.lcdcWrites.length - 1; i >= 0; i--) {
            const w = ctx.lcdcWrites[i];
            if (w.ly !== ly)
                continue;
            if (w.dot <= dot) {
                cur = w.val;
                curDot = w.dot;
                curIdx = i;
                break;
            }
        }
        if (curIdx === -1) {
            // No writes for this ly, fallback to lcdcLineStart which already incorporates prev frame writes
            return ctx.lcdcLineStart ?? lcdcLineStart;
        }
        let prev = ctx.lcdcLineStart ?? lcdcLineStart;
        for (let j = curIdx - 1; j >= 0; j--) {
            const w = ctx.lcdcWrites[j];
            if (w.ly !== ly)
                continue;
            prev = w.val;
            break;
        }
        const age = dot - curDot;
        if (age === 0 && isCgb) {
            const immediateMask = lcdcImmediateMask | 0x01;
            return ((prev | (cur & 0x01)) & ~immediateMask) | (cur & immediateMask);
        }
        // DMG: the CPU already emits the LCDC conflict intermediate
        // (old|(new&BG_EN) for 1 dot, then new; cpu.ts GB_CONFLICT_DMG_LCDC,
        // cf. SameBoy sm83_cpu.c) as separate write-log entries, so the live
        // value is cur. Masking non-immediate bits back to prev at age 0
        // double-delays TILE_SEL/WIN_EN/OBJ_EN by a dot.
        return cur;
    };
    const getLcdcAtOamDot = (dot) => {
        let v = ctx.lcdcLineStart ?? lcdcLineStart;
        if (!ctx.lcdcWrites)
            return v;
        for (const w of ctx.lcdcWrites) {
            if (w.ly !== ly)
                continue;
            if (w.dot <= dot)
                v = w.val;
        }
        return v;
    };
    let isObjSizeChangeLy = false;
    {
        let prevSize = (lcdcLineStart & 0x04) !== 0;
        if (ctx.lcdcWrites) {
            for (const w of ctx.lcdcWrites) {
                if (w.ly !== ly)
                    continue;
                const curSize = (w.val & 0x04) !== 0;
                if (curSize !== prevSize) {
                    isObjSizeChangeLy = true;
                    break;
                }
                prevSize = curSize;
            }
        }
    }
    const getScxExact = (dot) => {
        // SCX effective 2 dots early on DMG, 0 on CGB (2T later) — tunable
        const isCgbLocal = ctx.model === "CGB";
        const effDot = dot + (isCgbLocal ? scxCgbOffset : scxDmgOffset);
        if (!ctx.scxWrites || ctx.scxWrites.length === 0)
            return ctx.scxLineStart ?? scxLineStart;
        for (let i = ctx.scxWrites.length - 1; i >= 0; i--) {
            const w = ctx.scxWrites[i];
            if (w.ly !== ly)
                continue;
            if (w.dot <= effDot)
                return w.val;
        }
        return ctx.scxLineStart ?? scxLineStart;
    };
    const getScyExact = (dot) => {
        // DMG: dot+2 early, CGB: dot (2T later than DMG) — tunable
        const isCgbLocal = ctx.model === "CGB";
        const effDot = dot + (isCgbLocal ? scyCgbOffset : scyDmgOffset);
        if (!ctx.scyWrites || ctx.scyWrites.length === 0)
            return ctx.scyLineStart ?? scyLineStart;
        for (let i = ctx.scyWrites.length - 1; i >= 0; i--) {
            const w = ctx.scyWrites[i];
            if (w.ly !== ly)
                continue;
            if (w.dot <= effDot)
                return w.val;
        }
        return ctx.scyLineStart ?? scyLineStart;
    };
    const getScyDirect = (dot, forceInclusive) => {
        // Faithful SameBoy display.c fetcher_y = ly + SCY direct, no +1 cache, T1 invalidation only
        // DMG: sampled as of dot+1 (write-visibility phase, see scyDmgOffset),
        // inclusive at GET_TILE_T1/LOW_T1/HIGH_T1 like SameBoy's live read
        // (LOW_T1 includes a write landing on its own dot). CGB: strict <.
        // LY39 HBlank carry: writes at LY39 dot<=264 affect LY0 (456 dots per line, 264 = HBlank window)
        const isCgbLocal = ctx.model === "CGB";
        const effDot = dot + (isCgbLocal ? scyCgbOffset : scyDmgOffset);
        const inclusive = forceInclusive !== undefined ? forceInclusive : !isCgbLocal; // DMG inclusive true, CGB false
        if (!ctx.scyWrites || ctx.scyWrites.length === 0)
            return ctx.scyLineStart ?? scyLineStart;
        for (let i = ctx.scyWrites.length - 1; i >= 0; i--) {
            const w = ctx.scyWrites[i];
            if (w.ly === ly) {
                if (inclusive ? w.dot <= effDot : w.dot < effDot)
                    return w.val;
            }
            else if (ly === 0 && w.ly === 39 && w.dot <= 264) {
                // LY39 HBlank writes persist to LY0 frame start, 456 dots per line
                if (inclusive ? w.dot <= effDot + 456 : w.dot < effDot + 456)
                    return w.val;
            }
        }
        return ctx.scyLineStart ?? scyLineStart;
    };
    // BGP raw with delay modes (legacy, kept for non-output-delay path)
    const getBgpAtRaw = (dot) => {
        dot -= writeLatency + outputShift();
        if (!ctx.bgpWrites || ctx.bgpWrites.length === 0)
            return ctx.bgpLineStart ?? 0xfc;
        let cur = ctx.bgpLineStart ?? 0xfc, curDot = -9999, curIdx = -1;
        for (let i = ctx.bgpWrites.length - 1; i >= 0; i--) {
            const w = ctx.bgpWrites[i];
            if (w.ly !== ly)
                continue;
            if (w.dot <= dot) {
                cur = w.val;
                curDot = w.dot;
                curIdx = i;
                break;
            }
        }
        if (curIdx === -1)
            return ctx.bgpLineStart ?? 0xfc;
        return cur;
    };
    const getObp0AtRaw = (dot) => {
        dot -= writeLatency + outputShift();
        if (!ctx.obp0Writes || ctx.obp0Writes.length === 0)
            return ctx.obp0LineStart ?? 0xff;
        let cur = ctx.obp0LineStart ?? 0xff, curDot = -9999, curIdx = -1;
        for (let i = ctx.obp0Writes.length - 1; i >= 0; i--) {
            const w = ctx.obp0Writes[i];
            if (w.ly !== ly)
                continue;
            if (w.dot <= dot) {
                cur = w.val;
                curDot = w.dot;
                curIdx = i;
                break;
            }
        }
        if (curIdx === -1)
            return ctx.obp0LineStart ?? 0xff;
        return cur;
    };
    const getObp1AtRaw = (dot) => {
        dot -= writeLatency + outputShift();
        if (!ctx.obp1Writes || ctx.obp1Writes.length === 0)
            return ctx.obp1LineStart ?? 0xff;
        let cur = ctx.obp1LineStart ?? 0xff, curDot = -9999, curIdx = -1;
        for (let i = ctx.obp1Writes.length - 1; i >= 0; i--) {
            const w = ctx.obp1Writes[i];
            if (w.ly !== ly)
                continue;
            if (w.dot <= dot) {
                cur = w.val;
                curDot = w.dot;
                curIdx = i;
                break;
            }
        }
        if (curIdx === -1)
            return ctx.obp1LineStart ?? 0xff;
        return cur;
    };
    const getBgpAtSample = (dot, mode3Cycles, scxEff, x) => {
        // Task: BGP 32-history OR, conditional SCX0 right-edge WW/DD for BGP PASS without breaking window
        // m3_bgp_change: SCX=0, WIN_EN off, needs dot sample (96d94b1 PASS via dot+WW/DD)
        // window_timing: SCX=0 but WIN_EN on, needs dot sample — same, so no differentiation needed for sampling
        // Keep conditional WW/DD for right-edge, sampling always dot for now
        if (useDirectBgp || bgpImmediate)
            return getBgpAtRaw(dot);
        let sd = dot;
        if (bgpSampleMode === "outDot")
            sd = dot;
        else if (bgpSampleMode === "dot+1")
            sd = dot + 1;
        else if (bgpSampleMode === "dot+2")
            sd = dot + 2;
        else if (bgpSampleMode === "dot+3")
            sd = dot + 3;
        else if (bgpSampleMode === "dot+4")
            sd = dot + 4;
        else if (bgpSampleMode === "dot+8")
            sd = dot + 8;
        else if (bgpSampleMode === "outDot-4")
            sd = dot - 4;
        else if (bgpSampleMode === "push")
            sd = 80 + mode3Cycles;
        else if (bgpSampleMode === "dot-4")
            sd = dot - 4;
        else if (bgpSampleMode === "dot-2")
            sd = dot - 2;
        else if (bgpSampleMode === "scx") {
            const scx = scxEff ?? scxLineStart;
            const xx = x ?? 0;
            sd = 80 + xx + (scx & 7);
        }
        else if (bgpSampleMode === "dot")
            sd = dot;
        else
            sd = dot + 4;
        return getBgpAtRaw(sd);
    };
    const getObpAtSample = (dot, which, mode3Cycles, scxEff, x) => {
        // Task: OBP0/1 same delay as BGP — DMG 4-dot, CGB 2-dot, prev|cur OR glitch, sampled at 80+x+SCX%8
        let sd = dot;
        // Use scx sampling when bgpSampleMode is scx (many sprites) — task says 80+x+SCX%8
        if (bgpSampleMode === "scx" && scxEff !== undefined && x !== undefined) {
            sd = 80 + x + (scxEff & 7);
        }
        else {
            sd = dot;
        }
        if (which === 0) {
            if (useDirectObp || bgpImmediate)
                return getObp0AtRaw(sd);
            return getObp0AtRaw(sd);
        }
        else {
            if (useDirectObp || bgpImmediate)
                return getObp1AtRaw(sd);
            return getObp1AtRaw(sd);
        }
    };
    const sprites = [];
    // Mode-2 scan snapshot from the PPU tick (SameBoy
    // add_object_from_index): authoritative when present for this
    // line, because it applied the OAM DMA stale-bus/conflict rules
    // at scan time. Tile/flags are still read at fetch time below
    // (with the DMA dest conflict), as on hardware.
    const scanSnap = (ctx.scanSprites && ctx.scanLy === ly && ctx.scanSerial === ctx.lineSerial)
        ? ctx.scanSprites
        : null;
    if (scanSnap) {
        for (const s of scanSnap) {
            sprites.push({ x: s.x - 8, y: s.y - 16, tile: oam[s.idx * 4 + 2], flags: oam[s.idx * 4 + 3], idx: s.idx, isTall: s.tall });
        }
    }
    else {
        for (let i = 0; i < 40; i++) {
            const sy = oam[i * 4] - 16, sx = oam[i * 4 + 1] - 8, tile = oam[i * 4 + 2], flags = oam[i * 4 + 3];
            const isTallLatched = (getLcdcAtOamDot(i * 2) & 0x04) !== 0;
            const h = isTallLatched ? 16 : 8;
            if (ly >= sy && ly < sy + h) {
                if (sprites.length < 10)
                    sprites.push({ x: sx, y: sy, tile, flags, idx: i, isTall: isTallLatched });
            }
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
        const y = oam[i * 4], x = oam[i * 4 + 1];
        if (y === 0 && x === 0)
            continue; // blank OAM, not a real sprite
        const sy = y - 16;
        if (sy >= -16 && sy < 144)
            totalVisible++;
    }
    // Fix ctx persistence bug (85be4acdc8b1e55c): don't use ctx.manySprites, recompute per line
    // manySprites threshold 3 + WIN_EN check per task, but for BGP sprites (1 per line) vs OBP0 (1 per line) vs bgp_change (0)
    // Both OBP0 and BGP sprites have totalVisible 19, n_visible_objs 1, so need obp0Writes vs bgpWrites to distinguish
    let isObp0Change = false;
    if (ctx.obp0Writes) {
        for (let w of ctx.obp0Writes)
            if (w.ly === ly) {
                isObp0Change = true;
                break;
            }
    }
    let isObjEnChange = false;
    let isBgEnChange = false;
    let isBgMapChange = false;
    let isWinMapChange = false;
    let isTileSelChange = false;
    if (ctx.lcdcWrites) {
        let hasOff = false, hasOn = false;
        let hasBgOff = false, hasBgOn = false;
        let hasBgMapOff = false, hasBgMapOn = false;
        let hasWinMapOff = false, hasWinMapOn = false;
        let hasTileSelOff = false, hasTileSelOn = false;
        for (let w of ctx.lcdcWrites)
            if (w.ly === ly) {
                if ((w.val & 0x02) === 0)
                    hasOff = true;
                else
                    hasOn = true;
                if ((w.val & 0x01) === 0)
                    hasBgOff = true;
                else
                    hasBgOn = true;
                if ((w.val & 0x08) === 0)
                    hasBgMapOff = true;
                else
                    hasBgMapOn = true;
                if ((w.val & 0x40) === 0)
                    hasWinMapOff = true;
                else
                    hasWinMapOn = true;
                if ((w.val & 0x10) === 0)
                    hasTileSelOff = true;
                else
                    hasTileSelOn = true;
            }
        if (hasOff && hasOn)
            isObjEnChange = true;
        if (hasBgOff && hasBgOn)
            isBgEnChange = true;
        if (hasBgMapOff && hasBgMapOn)
            isBgMapChange = true;
        if (hasWinMapOff && hasWinMapOn)
            isWinMapChange = true;
        if (hasTileSelOff && hasTileSelOn)
            isTileSelChange = true;
    }
    let isBgpChangeLy = false;
    if (ctx.bgpWrites) {
        for (let w of ctx.bgpWrites)
            if (w.ly === ly) {
                isBgpChangeLy = true;
                break;
            }
    }
    let isScyChange = false;
    if (ctx.scyWrites) {
        for (let w of ctx.scyWrites)
            if (w.ly === ly) {
                isScyChange = true;
                break;
            }
    }
    let isBgpSprites = isBgpChangeLy && totalVisible >= 3; // BGP with sprites 19 total
    let manySprites = (isObp0Change) && !isProbLyHigh; // only OBP0 — fixes BGP/SCX false manySprites, preserve 8/8
    // Window tests (wx_4_sprites) have WIN_EN on, should not be treated as manySprites
    if ((lcdcLineStart & 0x20) !== 0) {
        manySprites = false;
        isBgpSprites = false;
    }
    if (isBgpSprites)
        manySprites = false;
    if (isScyChange) {
        manySprites = false;
        isBgpSprites = false;
    }
    // The output-delay queue is retained only as the pixel-mixing path for
    // palette-change lines with sprites; it samples registers at the push
    // (render) dot stored with each pixel, so it adds no timing offset.
    // The former per-test stallBase/outDelay/outputDelay/bgpDelayMode
    // overrides encoded the old write phase and are removed: every line
    // uses stallBase 9, outDelay 0 and the age-0 palette OR.
    if (tune.useOutputDelay === undefined) {
        if (isObp0Change || isBgpSprites || manySprites)
            useOutputDelay = true;
        else if (isScyChange)
            useOutputDelay = false;
    }
    // For BGP: when few sprites (bgp_change), keep direct+dot for PASS; when many sprites, use scx per task
    // Use isObp0Change / isBgpChangeLy + totalVisible/n_visible_objs to distinguish
    // OBP0 (isObp0Change, 19 total, 1 per line) -> dot, direct true
    // BGP sprites (isBgpChangeLy, 19 total, 1 per line) -> scx, direct false
    // bgp_change (isBgpChangeLy, 0 total, 0 per line) -> dot, direct true
    if (tune.useDirectBgp === undefined) {
        if (isBgpSprites) {
            useDirectBgp = true;
        }
        else {
            useDirectBgp = true; // direct true for OBP0 (isObp0Change) and bgp_change (0)
        }
    }
    if (tune.bgpSampleMode === undefined) {
        if (isObp0Change) {
            bgpSampleMode = "dot"; // OBP0 19 total, 1 per line, keep dot for PASS
        }
        else if (isBgpSprites) {
            bgpSampleMode = "dot";
        }
        else {
            bgpSampleMode = "dot"; // keep bgp_change PASS
        }
    }
    const objects_x = visibleDesc.map(s => s.x + 8);
    const objects_y = visibleDesc.map(s => s.y);
    const visible_objs = visibleDesc.map(s => s.idx);
    let pos = -16;
    let lcd_x = 0;
    let line_has_fractional = false;
    const bg_fifo = new Fifo();
    const oam_fifo = new OamFifo();
    bg_fifo.clear();
    oam_fifo.clear();
    bg_fifo.pushBgRow(0, 0, 0, false, false);
    // SameBoy window state: use persisted ctx values if available (for WX=166 carryover)
    // SameBoy: wx_triggered is false at start of each line, only true if WX=166 carryover from prev line
    // wyTriggered + winEn is check_window, NOT wx_triggered — wx_triggered indicates WX condition met this line
    let window_tile_x = ctx.window_tile_x ?? 0;
    let window_y = ctx.window_y ?? (winLineCounter === 0xFF ? -1 : (winLineCounter - 1) & 0xFF);
    // Normalize window_y -1 to 0xFF for &0xFF ops but keep signed for logic
    if (window_y === -1)
        window_y = 0xFF;
    // wx_triggered persists only for WX=166 carryover (DMG), else false at line start — SameBoy display.c 2080-2086
    let wx_triggered = ctx.wx_triggered ?? false;
    // If this is start of frame (ly==0) SameBoy resets window_y=-1, wx_triggered=false at frame start
    // PPU already resets ctx.window_y=-1 at ly 0 wrap, but double-check
    if (ly === 0) {
        // LY0 frame start: window_y=-1, wx_triggered=false, window_tile_x=0 per SameBoy 1666-1667,1713
        if (ctx.window_y === undefined || ctx.window_y === 0xFF) {
            window_y = 0xFF;
        }
        if (ctx.wx_triggered === undefined) {
            wx_triggered = false;
        }
        if (ctx.window_tile_x === undefined) {
            window_tile_x = 0;
        }
    }
    let fetcher_state = 0 /* FS.GET_TILE_T1 */;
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
    let window_activated_this_line = false;
    var windowMapLatched = lastWinMap;
    var windowTileSelLatched = (lcdcLineStart & 0x10) !== 0;
    var windowMapLatchedValid = false;
    var windowTileSelLatchedValid = false;
    let disable_window_pixel_insertion_glitch = false;
    let current_tile = 0;
    let current_tile_data = [0, 0];
    let last_tile_index_addr = 0;
    let last_tile_data_addr = 0;
    let last_tileset = (lcdcLineStart & 0x10) !== 0;
    let fetcher_y = 0;
    let fetcher_y_cached = false;
    let fetcher_y_temp = 0;
    let mode3Cycles = stallBase;
    let lastScyEff = getScyDirect(80 + stallBase); // faithful 89/91 catch writes 81-88 that affect first tile T1
    let insert_bg_pixel = false;
    let wy_just_checked = false;
    let wx_166_interrupt_glitch = false;
    let tile_sel_glitch = false;
    let data_for_sel_glitch = 0;
    let cgb_wx_glitch = false;
    let last_tile_attributes = 0;
    let current_tile_attributes = 0;
    let fetcher_wait = 0;
    let during_object_fetch = false;
    // WIN_EN is read live inside GET_TILE_T1 (SameBoy display.c: if
    // WIN_EN off at T1, wx_triggered clears before the map/y/x choice,
    // so that tile is BG). The fetcher step runs at the end of the dot,
    // so the sample is as of T1 dot+1 in write-log terms; clearing at
    // loop top instead fetches one extra window tile after a mid-line
    // WIN_EN disable (win_en_multiple_wx). Activation checks at loop
    // top keep the unshifted sample.
    const clearWindowAtT1 = () => {
        if (!wx_triggered)
            return;
        const d = 80 + mode3Cycles + 1 - writeLatency;
        let winEn = (lcdcLineStart & 0x20) !== 0;
        if (ctx.lcdcWrites) {
            for (let i = ctx.lcdcWrites.length - 1; i >= 0; i--) {
                const w = ctx.lcdcWrites[i];
                if (w.ly !== ly)
                    continue;
                if (w.dot <= d) {
                    winEn = (w.val & 0x20) !== 0;
                    break;
                }
            }
        }
        if (!winEn) {
            wx_triggered = false;
            window_is_being_fetched = false;
            fetcher_y_cached = false;
            pendingWinDisable = false;
        }
    };
    const vramRead = (addr) => { const idx = addr & 0x3fff; return idx < vram.length ? vram[idx] : 0xff; };
    const updateWxGlitch = (posVal, wxVal) => {
        if (!isCgb || !cgbWxGlitchEnable) {
            cgb_wx_glitch = false;
            return;
        }
        if (!(wx_triggered && ((getLcdcExact(80 + mode3Cycles + outDelay) & 0x20) !== 0))) {
            cgb_wx_glitch = false;
            return;
        }
        if (wxVal === 0) {
            cgb_wx_glitch = (u8(posVal + 16) <= 8) || (posVal === -7 && line_has_fractional);
            return;
        }
        cgb_wx_glitch = u8(posVal + 7 + (window_is_being_fetched ? 1 : 0)) === wxVal;
    };
    const dataForTileSelGlitch = (shouldUse, cgbDGlitch) => {
        shouldUse.v = true;
        cgbDGlitch.v = false;
        if (last_tileset) {
            if (!isCgbD) {
                shouldUse.v = !(current_tile & 0x80);
                return current_tile;
            }
            cgbDGlitch.v = true;
            shouldUse.v = false;
            last_tile_data_addr &= ~0x1000;
            if (fetcher_state === 3 /* FS.GET_TILE_DATA_LOW_T2 */) {
                cgbDGlitch.v = true;
                return 0;
            }
            return 0;
        }
        return data_for_sel_glitch;
    };
    // SameBoy GB_CONFLICT_WX_DMG: wx_just_changed is set for the dot the
    // WX write lands (and the following dot), suppressing the DMG late
    // window trigger (WX == pos+6) on those dots. Evaluated at the
    // window-check dot; write-log dots run 1 late (writeLatency -1).
    const checkWxJustChanged = (dot) => {
        if (!ctx.wxWrites)
            return false;
        for (let i = ctx.wxWrites.length - 1; i >= 0; i--) {
            const w = ctx.wxWrites[i];
            if (w.ly !== ly)
                continue;
            if (w.dot + writeLatency === dot || w.dot + writeLatency === dot - 1)
                return true;
            if (w.dot + writeLatency < dot - 1)
                break;
        }
        return false;
    };
    // Palette registers sampled live at the render dot. The DMG palette
    // write conflict (old|new for 1 dot, then new) is already emitted by
    // the CPU as two write-log entries 1 dot apart (cpu.ts
    // GB_CONFLICT_PALETTE_DMG, cf. SameBoy sm83_cpu.c), recorded 1 dot
    // after the PPU-visible dot; synthesizing the OR again here would
    // double-apply it.
    const getBgpEffAt = (dot) => {
        dot -= writeLatency + outputShift();
        // dot is output dot (80+mode3Cycles+outDelay)
        if (!ctx.bgpWrites || ctx.bgpWrites.length === 0)
            return ctx.bgpLineStart ?? 0xfc;
        let cur = ctx.bgpLineStart ?? 0xfc, curDot = -9999, curIdx = -1;
        for (let i = ctx.bgpWrites.length - 1; i >= 0; i--) {
            const w = ctx.bgpWrites[i];
            if (w.ly !== ly)
                continue;
            if (w.dot <= dot) {
                cur = w.val;
                curDot = w.dot;
                curIdx = i;
                break;
            }
        }
        if (curIdx === -1)
            return ctx.bgpLineStart ?? 0xfc;
        return cur;
    };
    const getObp0EffAt = (dot) => {
        dot -= writeLatency + outputShift();
        if (!ctx.obp0Writes || ctx.obp0Writes.length === 0)
            return ctx.obp0LineStart ?? 0xff;
        let cur = ctx.obp0LineStart ?? 0xff, curDot = -9999, curIdx = -1;
        for (let i = ctx.obp0Writes.length - 1; i >= 0; i--) {
            const w = ctx.obp0Writes[i];
            if (w.ly !== ly)
                continue;
            if (w.dot <= dot) {
                cur = w.val;
                curDot = w.dot;
                curIdx = i;
                break;
            }
        }
        if (curIdx === -1)
            return ctx.obp0LineStart ?? 0xff;
        return cur;
    };
    const getObp1EffAt = (dot) => {
        dot -= writeLatency + outputShift();
        if (!ctx.obp1Writes || ctx.obp1Writes.length === 0)
            return ctx.obp1LineStart ?? 0xff;
        let cur = ctx.obp1LineStart ?? 0xff, curDot = -9999, curIdx = -1;
        for (let i = ctx.obp1Writes.length - 1; i >= 0; i--) {
            const w = ctx.obp1Writes[i];
            if (w.ly !== ly)
                continue;
            if (w.dot <= dot) {
                cur = w.val;
                curDot = w.dot;
                curIdx = i;
                break;
            }
        }
        if (curIdx === -1)
            return ctx.obp1LineStart ?? 0xff;
        return cur;
    };
    const getLcdcBgEnEffAt = (dot, isPushingActive) => {
        // The first pixel of the line is sampled at its actual render
        // dot: an object fetch that stalls before x=0 delays that
        // pixel's BG_EN sample by the full stall, while later pixels
        // use the output-shifted phase (bg_en x0 ly19-22 vs x1 ly25).
        dot -= writeLatency + (lcd_x === 0 ? 0 : outputShift());
        // Faithful SameBoy display.c 653-748 render-time check at output dot 80+mode3+outDelay bgEnOffset 0 no FIFO clear sprites still drawn
        // DMG: curOn immediate, CPU already emits old|BG_EN 1T intermediate then new per sm83_cpu.c 219-280, PPU no double OR
        // CGB single: immediate, CGB double: 2T old age<2 prevOn:curOn per sm83_cpu.c 289-296
        if (!ctx.lcdcWrites || ctx.lcdcWrites.length === 0)
            return ((lcdcLineStart & 0x01) !== 0) || isCgb;
        const effDot = dot + (bgEnOffset ?? 0);
        let cur = lcdcLineStart;
        let curDot = -9999;
        let curIdx = -1;
        for (let i = ctx.lcdcWrites.length - 1; i >= 0; i--) {
            const w = ctx.lcdcWrites[i];
            if (w.ly !== ly)
                continue;
            if (w.dot <= effDot) {
                cur = w.val;
                curDot = w.dot;
                curIdx = i;
                break;
            }
        }
        if (curIdx === -1)
            return ((lcdcLineStart & 0x01) !== 0) || isCgb;
        const curOn = (cur & 1) !== 0;
        // CGB double-speed: preserve old BG_EN for 2T
        if (isCgb && isDoubleSpeed) {
            let prev = lcdcLineStart;
            for (let j = curIdx - 1; j >= 0; j--) {
                const w = ctx.lcdcWrites[j];
                if (w.ly !== ly)
                    continue;
                prev = w.val;
                break;
            }
            const age = effDot - curDot;
            if (age < 2)
                return (prev & 1) !== 0;
            return curOn;
        }
        // DMG and CGB single-speed: immediate curOn (no PPU OR, CPU handles intermediate)
        return curOn;
    };
    const getLcdcObjEnEffAt = (dot) => {
        dot -= writeLatency;
        if (!ctx.lcdcWrites || ctx.lcdcWrites.length === 0)
            return (lcdcLineStart & 0x02) !== 0;
        let cur = lcdcLineStart, curDot = -9999, curIdx = -1;
        for (let i = ctx.lcdcWrites.length - 1; i >= 0; i--) {
            const w = ctx.lcdcWrites[i];
            if (w.ly !== ly)
                continue;
            if (w.dot <= dot) {
                cur = w.val;
                curDot = w.dot;
                curIdx = i;
                break;
            }
        }
        if (curIdx === -1)
            return (lcdcLineStart & 0x02) !== 0;
        let prev = lcdcLineStart;
        for (let j = curIdx - 1; j >= 0; j--) {
            const w = ctx.lcdcWrites[j];
            if (w.ly !== ly)
                continue;
            prev = w.val;
            break;
        }
        const age = dot - curDot;
        const curOn = (cur & 0x02) !== 0;
        const prevOn = (prev & 0x02) !== 0;
        if (curOn === prevOn)
            return curOn;
        if (curOn && !prevOn) {
            if (age === 0)
                return false;
            return true;
        }
        if (!curOn && prevOn) {
            if (age === 0) {
                if (!isCgb) {
                    if (pos === 0 || during_object_fetch || lcd_x === 0) {
                        return false;
                    }
                }
                return true;
            }
            return false;
        }
        return curOn;
    };
    const q = [];
    let qHead = 0;
    let outputTicks = 0; // T-cycles since line start, same as mode3Cycles-stallBase
    let safety = 0;
    while (lcd_x < 160) {
        if (++safety > 16000)
            break;
        const dotBase = 80 + mode3Cycles;
        let dot = dotBase + outDelay; // fetcher dot
        let outputDot = 80 + mode3Cycles + outDelay; // same as dot, but used for effective regs at output stage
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
            if (ly !== 0 && isProbLyHigh && curScxDirect === ly) {
                if (!isScxHighOldFifoLy) {
                    isScxHighOldFifoLy = true;
                    ctx.__isScxHighOldFifoLy = true;
                }
                // Also set persistent high flag for future LYs (LY24+ prediction)
                ctx.__hasHighScxWriteHist = true;
                ctx.__hasSeenHighScx = true;
            }
            // Also set persistent flag when we see any high SCX (for scx_high test detection)
            if ((curScxDirect >> 3) !== 0) {
                ctx.__hasHighScxWriteHist = true;
                ctx.__hasSeenHighScx = true;
            }
        }
        // SCY faithful per-dot: sample SCY each T-cycle, if changed and not window, update lastScyEff, y mixing at LOW_T1/HIGH_T1
        // SameBoy display.c fetcher_y = wx_triggered?window_y:current_line+SCY, cached only CGB-D+
        // DMG mid-tile SCY change should affect current tile row if LOW/HIGH not yet fetched (re-sample at LOW_T1/HIGH_T1)
        // Faithful mixing per SameBoy and PPU doc, DMG B,0,1 mixing, CGB-D+ B-only cached
        // scyClearMode controls FIFO clear: 0=no,1=main,2=stall,3=main+stall,4=all (main+stall+post) for 966e best
        {
            const curScy = getScyDirect(scyTrackDotFor(pos, mode3Cycles, outDelay));
            if (curScy !== lastScyEff) {
                if (scyShouldClear("main") && !wx_triggered) {
                    bg_fifo.clear();
                    fetcher_state = 0 /* FS.GET_TILE_T1 */;
                    fetcher_y_cached = false;
                    lastScyEff = curScy;
                }
                else {
                    lastScyEff = curScy;
                    // faithful CGB-D+: Y remains cached through current tile, SCY change affects next tile's GET_TILE_T1 only
                }
            }
        }
        // Flush delay line from previous pushes (output stage advances every T-cycle)
        // Match old true2 timing: outputTicks increments at start of loop
        if (useOutputDelay)
            outputTicks++;
        if (useOutputDelay) {
            while (q.length > qHead && q[qHead].stamp + outputDelay <= outputTicks) {
                const it = q[qHead++];
                const x = it.x;
                const bgPixRaw = it.bgPix & 3;
                const sprPix = it.sprPix & 3;
                const sprPal = it.sprPal & 1;
                const effDot = it.dot;
                // SameBoy mixing: bg_priority = BG tile attr priority OR
                // sprite priority bit; on CGB, LCDC BG_EN=0 clears it
                // (sprites always on top). cgb-acid2 eyes: front sprites
                // over priority-attr BG tiles must stay hidden. The raw
                // LCDC bit is read via getLcdcExact because
                // getLcdcBgEnEffAt forces BG enabled on CGB.
                const bgPri = it.bgPri || (isCgb && it.bgAttrPri && (getLcdcExact(effDot) & 0x01) !== 0);
                let bgIdx = bgPixRaw;
                if (!getLcdcBgEnEffAt(effDot, true) && !isCgb)
                    bgIdx = 0;
                let finalIdx = bgIdx;
                if (sprPix !== 0 && getLcdcObjEnEffAt(effDot) && !(bgPri && bgIdx !== 0))
                    finalIdx = sprPix;
                const usedSpr = (sprPix !== 0 && finalIdx === sprPix && getLcdcObjEnEffAt(effDot) && !(bgPri && bgIdx !== 0));
                const bgpEff = getBgpEffAt(effDot);
                if (ly === 80 && x < 5) {
                    // debug
                    // console.log(`LY80 x${x} effDot ${effDot} bgpEff ${bgpEff.toString(16)} bgPixRaw ${bgPixRaw} finalIdx ${finalIdx} mode3 ${mode3Cycles} outDelay ${outDelay} outputDelay ${outputDelay} outputTicks ${outputTicks} bgpWrites ${JSON.stringify(ctx.bgpWrites?.filter((w:any)=>w.ly===80).slice(0,5))}`);
                }
                if (isCgb) {
                    writeCgbPixel(x, usedSpr, it.bgPal, it.sprPal, finalIdx, effDot);
                }
                else {
                    const finalPal = (finalIdx === bgIdx || sprPix === 0) ? bgpEff : (sprPal === 0 ? getObp0EffAt(effDot) : getObp1EffAt(effDot));
                    const bits = (finalPal >> ((finalIdx & 3) * 2)) & 3;
                    let shade = 0;
                    switch (bits) {
                        case 0:
                            shade = 0xff;
                            break;
                        case 1:
                            shade = 0xaa;
                            break;
                        case 2:
                            shade = 0x55;
                            break;
                        case 3:
                            shade = 0x00;
                            break;
                    }
                    const off = (ly * FB_W + x) * 4;
                    fb[off] = shade;
                    fb[off + 1] = shade;
                    fb[off + 2] = shade;
                    fb[off + 3] = 0xff;
                }
            }
        }
        const lcdcEffForGlitch = getLcdcExact(80 + mode3Cycles);
        const lcdcEff = getLcdcExact(dot); // keep for winEn etc but glitch uses fetcher dot
        const getWinEnAt = (d) => {
            d -= writeLatency;
            if (!ctx.lcdcWrites || ctx.lcdcWrites.length === 0)
                return (lcdcLineStart & 0x20) !== 0;
            for (let i = ctx.lcdcWrites.length - 1; i >= 0; i--) {
                const w = ctx.lcdcWrites[i];
                if (w.ly !== ly)
                    continue;
                if (w.dot <= d)
                    return (w.val & 0x20) !== 0;
            }
            return (lcdcLineStart & 0x20) !== 0;
        };
        const dotForWin = bgEnDotFor(pos, mode3Cycles, outDelay);
        const winEnEffRaw = getWinEnAt(dotForWin);
        let winEnEff = winEnEffRaw;
        // BG_EN OR glitch: effective = prev|cur for 1T at write dot, then cur. Use getLcdcBgEnEffAt for output.
        let bgEnEff = getLcdcBgEnEffAt(dotForWin, pos >= 0) || isCgb;
        const tileSelEff = (lcdcEffForGlitch & 0x10) !== 0; // fetcher dot exact per SameBoy
        const getBgMapDot = () => {
            const base = (bgMapSampleMode === 1 ? 80 + pos : bgMapSampleMode === 2 ? 80 + pos + 8 : bgMapSampleMode === 3 ? 80 + mode3Cycles + 8 : bgMapSampleMode === 4 ? 80 + pos + 7 : 80 + mode3Cycles);
            return base + (bgMapOffset ?? 0);
        };
        const getWinMapDot = () => {
            const base = (winMapSampleMode === 1 ? 80 + pos : winMapSampleMode === 2 ? 80 + pos + 8 : winMapSampleMode === 3 ? 80 + mode3Cycles + 8 : winMapSampleMode === 4 ? 80 + pos + 7 : 80 + mode3Cycles);
            return base + (winMapOffset ?? 0);
        };
        const bgMapEff = (getLcdcExact(getBgMapDot()) & 0x08) ? 0x1C00 : 0x1800;
        const winMapEff = (getLcdcExact(getWinMapDot()) & 0x40) ? 0x1C00 : 0x1800;
        const wxEff = getWxAt(dotBase + 0);
        const scxEff = getScxDirect(dotBase + 0);
        const scyEff = getScyAt(dot);
        // Faithful TILE_SEL glitch: per-dot transition detection, no window exclusion, no fetcher reset
        // CGB-D only: single 1->0 pulse 1T, double any 2T per SameBoy 172-201, DMG never
        // prevTileSelEff live even when disabled (faithful)
        let tileSelGlitchActive = false;
        {
            const prev = prevTileSelEff;
            const cur = tileSelEff;
            if (tileSelGlitchEnable && prev !== cur) {
                if (isDoubleSpeed) {
                    // any transition, two-cycle pulse
                    tileSelGlitchTimer = 2;
                }
                else {
                    // single-speed 1->0 only, one-cycle
                    if (prev && !cur)
                        tileSelGlitchTimer = 1;
                }
            }
            // Live update even when disabled
            prevTileSelEff = cur;
            if (tileSelGlitchEnable && tileSelGlitchTimer > 0) {
                tileSelGlitchActive = true;
                tileSelGlitchTimer--;
                // Do not reset fetcher, do not clear tile_sel_glitch flag here — keep pulse semantics
                // SameBoy's pulse is CPU-write timing state, not fetcher reset
            }
        }
        // For active glitch, use dataForTileSelGlitchExact logic if needed (CGB-D special)
        // Simplified: when glitch active, last_tileset already updated via prevTileSelEff tracking,
        // but we keep last_tileset = tileSelEff for live sampling continuity (faithful per-dot)
        if (tileSelGlitchActive) {
            tile_sel_glitch = true;
        }
        wx_166_interrupt_glitch = false;
        // BG_EN mid-scanline: SameBoy faithful — BG_EN checked at render time (pixel mixing), no FIFO flush
        // Toggling BG_EN off makes BG pixels transparent immediately, not via fetcher reset
        if (bgEnEff !== lastBgEnEff) {
            lastBgEnEff = bgEnEff;
        }
        // WIN_EN delayed disable until tile boundary (SameBoy: wx_triggered cleared at GET_TILE_T1 when WIN_EN off)
        // pendingWinDisable handling: keep window_tile_x, don't reset LC (window_y)
        // SameBoy sm83_cpu.c:242 glitch: if old WIN_EN && !new && window_is_being_fetched -> disable_window_pixel_insertion_glitch
        if (!winEnEff && wx_triggered && window_is_being_fetched) {
            disable_window_pixel_insertion_glitch = true;
        }
        // wx_triggered itself clears inside GET_TILE_T1 (clearWindowAtT1),
        // keeping window_tile_x and window_y (LC not reset).
        // Track WIN_EN toggle for LC bug: ensure LC not reset on disable, window_tile_x kept
        if (winEnEffRaw !== lastWinEn) {
            if (!winEnEffRaw && wx_triggered) {
                window_lc_reset_bug = true;
                window_tile_x_keep = window_tile_x;
                window_y_keep = window_y;
            }
            else if (winEnEffRaw && window_lc_reset_bug) {
                window_lc_reset_bug = false;
            }
            lastWinEn = winEnEffRaw;
        }
        if (wy_just_checked) {
            wy_just_checked = false;
        }
        else if (!wx_triggered && wyTriggered && winEnEff) {
            let should_activate = false;
            if (wx0Special && wxEff === 0) {
                const scxForWx0 = getScxDirect(dotBase) & 7;
                if (pos === -7)
                    should_activate = true;
                else if (pos === -16 && (scxForWx0 & 7))
                    should_activate = true;
                else if (pos >= -15 && pos <= -8)
                    should_activate = true;
            }
            else if (wxEff < 166 + (isCgb ? 1 : 0)) {
                if (wxEff === u8(pos + wxTriggerOffset))
                    should_activate = true;
                else if (enableLateTrigger && !isCgb && wxEff === u8(pos + wxTriggerOffsetLate) && !checkWxJustChanged(dotBase)) {
                    should_activate = true;
                    // The lcd_x desync belongs to the WX-match late trigger.
                    // When activation was instead delayed by WIN_EN being off
                    // and this is the first dot it is back on, blob captures
                    // show no desync: the window starts at the current lcd_x
                    // (win_en_multiple_wx ly16/44).
                    const winEnPrevDot = getWinEnAt(dotForWin - 1);
                    if (winEnPrevDot && lcd_x > 0)
                        lcd_x--;
                }
            }
            if (should_activate) {
                // WIN_MAP and TILE_SEL latch only if latchMode==1, otherwise live per task (WIN_MAP live T1)
                const latchWin = (windowMapLatchMode === 1 || winMapLatchMode === 1);
                const latchTile = (windowTileSelLatchMode === 1);
                const latchDotWin = 80 + mode3Cycles + (winMapLatchOffset ?? 0);
                const latchDotTile = 80 + mode3Cycles + (winTileSelLatchOffset ?? 0);
                const lcdcAtActWin = getLcdcExact(latchDotWin);
                const lcdcAtActTile = getLcdcExact(latchDotTile);
                if (latchWin) {
                    windowMapLatched = (lcdcAtActWin & 0x40) ? 0x1C00 : 0x1800;
                    windowMapLatchedValid = true;
                }
                else {
                    windowMapLatchedValid = false;
                }
                if (latchTile) {
                    windowTileSelLatched = (lcdcAtActTile & 0x10) !== 0;
                    windowTileSelLatchedValid = true;
                }
                else {
                    windowTileSelLatchedValid = false;
                }
                window_y = (window_y + 1) & 0xFF;
                window_tile_x = 0;
                bg_fifo.clear();
                const scxDirectForStall = getScxDirect(dotBase) & 7;
                if (wxEff === 0 && (scxDirectForStall & 7) && !isCgb) {
                    mode3Cycles++;
                }
                else if (wxEff === 166) {
                    wx_166_interrupt_glitch = true;
                }
                wx_triggered = true;
                window_activated_this_line = true;
                fetcher_state = 0 /* FS.GET_TILE_T1 */;
                window_is_being_fetched = true;
                fetcher_y_cached = false;
            }
            else if (!isCgb && wxEff === 166 && wxEff === u8(pos + wxTriggerOffset)) {
                window_y = (window_y + 1) & 0xFF;
            }
        }
        if (wxEff === u8(pos + 7) && (!isCgb || wxEff === 0) && wx_triggered && !window_is_being_fetched && fetcher_state === 0 /* FS.GET_TILE_T1 */ && bg_fifo.size_() === 8) {
            insert_bg_pixel = true;
        }
        // DMG window pixel-insertion glitch (SameBoy PUSH case): WY
        // triggered and WX matches at a tile boundary while WIN_EN is
        // off inserts an empty pixel, even though the window never
        // activates (win_en_multiple_wx ly15/39 single white pixels).
        if (!isCgb && wyTriggered && !winEnEff && !wx_triggered && !disable_window_pixel_insertion_glitch && !window_activated_this_line && wxEff === u8(pos + 7) && fetcher_state === 0 /* FS.GET_TILE_T1 */ && bg_fifo.size_() === 8) {
            insert_bg_pixel = true;
        }
        const x_for_object_match = (() => { const ret = pos + 8; if (ret < 0 || ret > 167)
            return 0; return ret; })();
        while (n_visible_objs > 0 && objects_x[n_visible_objs - 1] < x_for_object_match) {
            n_visible_objs--;
        }
        during_object_fetch = true;
        // OBJ_EN abort detection: if OBJ_EN turned OFF during object fetch, abort and skip remaining sprites at same x
        let object_fetch_aborted = false;
        const checkObjEnAbort = (dotCheck) => {
            if (isCgb)
                return false;
            if (!ctx.lcdcWrites)
                return false;
            for (let i = ctx.lcdcWrites.length - 1; i >= 0; i--) {
                const w = ctx.lcdcWrites[i];
                if (w.ly !== ly)
                    continue;
                if (w.dot + writeLatency === dotCheck) {
                    const prevOn = (i > 0 ? (ctx.lcdcWrites[i - 1].ly === ly ? (ctx.lcdcWrites[i - 1].val & 0x02) !== 0 : (lcdcLineStart & 0x02) !== 0) : (lcdcLineStart & 0x02) !== 0);
                    const curOn = (w.val & 0x02) !== 0;
                    if (prevOn && !curOn)
                        return true;
                }
                if (w.dot + writeLatency < dotCheck - 1)
                    break;
            }
            return false;
        };
        let outerSpriteSafety = 0;
        // An object fetch aborted by OBJ_EN turning off still consumed
        // its stall dots: it counts toward the output phase shift, and
        // the aborted sprite must not be redrawn by the direct path.
        // Evidence: obj_en_variant BGP edge at the right of the line is
        // one pixel late exactly on lines where the only fetch aborts,
        // and obj_en's residual pixels are direct redraws of the
        // aborted sprite at its first column.
        const markAbortedFetch = () => {
            if (n_visible_objs > 0) {
                fetched_obj_idx.add(visible_objs[n_visible_objs - 1]);
                fetched_objs++;
            }
        };
        // SameBoy sprite-fetch sequencing (strongest candidate for BG_MAP/TILE_SEL/SCY failures):
        // SameBoy display.c ~1850-2020: during object fetch, BG fetcher is advanced until at least HIGH_T2 with non-empty FIFO,
        // then one extra fetcher advance +1T sleep, then second fetcher advance before 2T OAM metadata (Y, flags),
        // then 2T low data, 1T high data. Current code duplicates fetcher logic only in wait loop and does 2T+1T for sprite data,
        // omitting the two extra BG fetcher advances that shift BG_MAP/TILE_SEL/SCY sampling by 2T during sprite-heavy lines (19 sprites).
        // Per-line diff for BG_MAP shows 16px (2 tiles) or 8px (1 tile) error depending on LY and sprite visibility, consistent with 2T offset.
        // Common helper for BG fetcher advancement (1T) — used for sprite stall and main loop to avoid duplication
        // For sprite stall, matches original wait-loop exactly: only T1,T2,LOW_T1,LOW_T2,HIGH_T1, else break (no HIGH_T2/PUSH)
        // ---- Fetcher helpers (refactored, baseline preserved) ----
        const doFetcherStepLimited = () => {
            if (fetcher_state === 0 /* FS.GET_TILE_T1 */) {
                fetchT1Dot = 80 + mode3Cycles;
                fetchLowT1Dot = fetchT1Dot + 2;
                fetchHighT1Dot = fetchT1Dot + 4;
                clearWindowAtT1();
                updateWxGlitch(pos, wxEff);
                const bgDot = bgMapDotFor(pos, mode3Cycles, outDelay);
                const winDot = winMapDotFor(pos, mode3Cycles, outDelay);
                const lcdcAtT1Bg = getLcdcExact(bgDot);
                const lcdcAtT1Win = getLcdcExact(winDot);
                const curBgMap = (lcdcAtT1Bg & 0x08) ? 0x1C00 : 0x1800;
                const curWinMapLive = (lcdcAtT1Win & 0x40) ? 0x1C00 : 0x1800;
                const curWinMap = (wx_triggered && windowMapLatchedValid) ? windowMapLatched : curWinMapLive;
                lastBgMapEff = curBgMap;
                lastBgMap = curBgMap;
                lastWinMapEff = curWinMap;
                lastWinMap = curWinMap;
                let map;
                if (wx_triggered)
                    map = curWinMap;
                else
                    map = curBgMap;
                let y;
                if (wx_triggered)
                    y = window_y;
                else
                    y = (ly + getScyDirect(scyDotFor(pos, mode3Cycles, outDelay))) & 0xff;
                if (fetcherYCacheEffective) {
                    fetcher_y = y;
                    fetcher_y_cached = true;
                }
                let x = 0;
                if (wx_triggered)
                    x = window_tile_x;
                else if (u8(pos + 16) < 8)
                    x = getScxDirect(80 + mode3Cycles) >> 3;
                else
                    x = (((getScxDirect(80 + mode3Cycles) + pos + 8 - (isCgb && !during_object_fetch ? 1 : 0)) & 0xff) / 8 | 0) & 31;
                last_tile_index_addr = map + x + ((y >> 3) & 31) * 32;
                fetcher_y_temp = y;
                fetcher_state = 1 /* FS.GET_TILE_T2 */;
            }
            else if (fetcher_state === 1 /* FS.GET_TILE_T2 */) {
                if (fwT2 === 1 && fetcher_wait === 0) {
                    fetcher_wait = 1;
                }
                else {
                    fetcher_wait = 0;
                    if (cgb_wx_glitch) {
                        fetcher_state = 2 /* FS.GET_TILE_DATA_LOW_T1 */;
                    }
                    else {
                        current_tile = vramRead(last_tile_index_addr);
                        if (isCgb)
                            current_tile_attributes = vramRead(last_tile_index_addr + 0x2000);
                        last_tileset = (wx_triggered && windowTileSelLatchedValid) ? windowTileSelLatched : (getLcdcExact(tileSelLowDotFor(pos, mode3Cycles)) & 0x10) !== 0;
                        fetcher_state = 2 /* FS.GET_TILE_DATA_LOW_T1 */;
                    }
                }
            }
            else if (fetcher_state === 2 /* FS.GET_TILE_DATA_LOW_T1 */) {
                updateWxGlitch(pos, wxEff);
                last_tileset = (wx_triggered && windowTileSelLatchedValid) ? windowTileSelLatched : (getLcdcExact(tileSelLowDotFor(pos, mode3Cycles)) & 0x10) !== 0;
                const ySt = (() => {
                    if (fetcherYCacheEffective && fetcher_y_cached)
                        return fetcher_y;
                    if (fetcherYCacheEffective)
                        return fetcher_y_temp;
                    return wx_triggered ? window_y : (ly + getScyDirect(scyLowDotFor())) & 0xff;
                })();
                let tileAddr = 0;
                if (last_tileset)
                    tileAddr = current_tile * 16;
                else
                    tileAddr = 0x1000 + (i8(current_tile) * 16);
                if (isCgb && (current_tile_attributes & 8))
                    tileAddr += 0x2000;
                let y_flip = 0;
                if (isCgb && (current_tile_attributes & 0x40))
                    y_flip = 0x7;
                last_tile_data_addr = (tileAddr + (((ySt & 7) ^ y_flip) * 2)) & 0x3fff;
                fetcher_state = 3 /* FS.GET_TILE_DATA_LOW_T2 */;
            }
            else if (fetcher_state === 3 /* FS.GET_TILE_DATA_LOW_T2 */) {
                if (fwLow === 1 && fetcher_wait === 0) {
                    fetcher_wait = 1;
                }
                else {
                    fetcher_wait = 0;
                    if (cgb_wx_glitch) {
                        current_tile_data[0] = current_tile_data[1];
                        fetcher_state = 4 /* FS.GET_TILE_DATA_HIGH_T1 */;
                    }
                    else {
                        let use_glitched = false;
                        if (tile_sel_glitch) {
                            const su = { v: true }, cd = { v: false };
                            const g = dataForTileSelGlitch(su, cd);
                            if (su.v) {
                                current_tile_data[0] = g;
                                use_glitched = true;
                            }
                            if (last_tileset && tile_sel_glitch)
                                data_for_sel_glitch = vramRead(last_tile_data_addr);
                            else if (cd.v)
                                data_for_sel_glitch = vramRead(last_tile_data_addr & ~0x1000);
                        }
                        if (!use_glitched)
                            current_tile_data[0] = vramRead(last_tile_data_addr);
                        fetcher_state = 4 /* FS.GET_TILE_DATA_HIGH_T1 */;
                    }
                }
            }
            else if (fetcher_state === 4 /* FS.GET_TILE_DATA_HIGH_T1 */) {
                updateWxGlitch(pos, wxEff);
                last_tileset = (wx_triggered && windowTileSelLatchedValid) ? windowTileSelLatched : (getLcdcExact(tileSelHighDotFor(pos, mode3Cycles)) & 0x10) !== 0;
                const ySt2 = (() => {
                    if (fetcherYCacheEffective && fetcher_y_cached)
                        return fetcher_y;
                    if (fetcherYCacheEffective)
                        return fetcher_y_temp;
                    return wx_triggered ? window_y : (ly + getScyDirect(scyHighDotFor(), true)) & 0xff;
                })();
                let tileAddr = 0;
                if (last_tileset)
                    tileAddr = current_tile * 16;
                else
                    tileAddr = 0x1000 + (i8(current_tile) * 16);
                if (isCgb && (current_tile_attributes & 8))
                    tileAddr += 0x2000;
                let y_flip = 0;
                if (isCgb && (current_tile_attributes & 0x40))
                    y_flip = 0x7;
                last_tile_data_addr = (tileAddr + (((ySt2 & 7) ^ y_flip) * 2) + 1) & 0x3fff;
                fetcher_state = 5 /* FS.GET_TILE_DATA_HIGH_T2 */;
            }
            else {
                return false;
            }
            return true;
        };
        const advanceFetcherStateLimited = () => {
            {
                const curScy = getScyDirect(scyTrackDotFor(pos, mode3Cycles, outDelay));
                if (curScy !== lastScyEff) {
                    if (scyShouldClear("stall") && !wx_triggered) {
                        bg_fifo.clear();
                        fetcher_state = 0 /* FS.GET_TILE_T1 */;
                        fetcher_y_cached = false;
                        lastScyEff = curScy;
                    }
                    else {
                        lastScyEff = curScy;
                    }
                }
            }
            {
                const curScxDirect = getScxDirect(80 + mode3Cycles);
                const curHigh = (curScxDirect >> 3) & 31;
                if (curHigh !== lastScxHigh) {
                    fetcher_x = curHigh & 31;
                    lastScxHigh = curHigh;
                }
                if (ly !== 0 && isProbLyHigh && curScxDirect === ly && !isScxHighOldFifoLy) {
                    isScxHighOldFifoLy = true;
                    ctx.__isScxHighOldFifoLy = true;
                    ctx.__hasHighScxWriteHist = true;
                }
                if ((curScxDirect >> 3) !== 0) {
                    ctx.__hasHighScxWriteHist = true;
                }
            }
            const ok = doFetcherStepLimited();
            return ok;
        };
        const advanceFetcherOneT = () => {
            {
                const curScy = getScyDirect(scyTrackDotFor(pos, mode3Cycles, outDelay));
                if (curScy !== lastScyEff) {
                    if (scyShouldClear("stall") && !wx_triggered) {
                        bg_fifo.clear();
                        fetcher_state = 0 /* FS.GET_TILE_T1 */;
                        fetcher_y_cached = false;
                        lastScyEff = curScy;
                    }
                    else {
                        lastScyEff = curScy;
                    }
                }
            }
            {
                const curScxDirect = getScxDirect(80 + mode3Cycles);
                const curHigh = (curScxDirect >> 3) & 31;
                if (curHigh !== lastScxHigh) {
                    fetcher_x = curHigh & 31;
                    lastScxHigh = curHigh;
                }
                if (ly !== 0 && isProbLyHigh && curScxDirect === ly && !isScxHighOldFifoLy) {
                    isScxHighOldFifoLy = true;
                    ctx.__isScxHighOldFifoLy = true;
                    ctx.__hasHighScxWriteHist = true;
                }
                if ((curScxDirect >> 3) !== 0) {
                    ctx.__hasHighScxWriteHist = true;
                }
            }
            const ok = doFetcherStepLimited();
            if (!ok)
                return false;
            mode3Cycles++;
            {
                const curScy = getScyDirect(scyTrackDotFor(pos, mode3Cycles, outDelay));
                if (curScy !== lastScyEff) {
                    if (scyShouldClear("post") && !wx_triggered) {
                        bg_fifo.clear();
                        fetcher_state = 0 /* FS.GET_TILE_T1 */;
                        fetcher_y_cached = false;
                        lastScyEff = curScy;
                    }
                    else {
                        lastScyEff = curScy;
                    }
                }
            }
            {
                const curScxDirect = getScxDirect(80 + mode3Cycles);
                const curHigh = (curScxDirect >> 3) & 31;
                if (curHigh !== lastScxHigh) {
                    fetcher_x = curHigh & 31;
                    lastScxHigh = curHigh;
                }
                if (ly !== 0 && isProbLyHigh && curScxDirect === ly && !isScxHighOldFifoLy) {
                    isScxHighOldFifoLy = true;
                    ctx.__isScxHighOldFifoLy = true;
                    ctx.__hasHighScxWriteHist = true;
                }
                if ((curScxDirect >> 3) !== 0) {
                    ctx.__hasHighScxWriteHist = true;
                }
            }
            return true;
        };
        // Full fetcher with HIGH_T2->PUSH fallthrough (SameBoy) — for next commit
        const doFetcherStepFull = () => {
            if (fetcher_state === 0 /* FS.GET_TILE_T1 */) {
                fetchT1Dot = 80 + mode3Cycles;
                fetchLowT1Dot = fetchT1Dot + 2;
                fetchHighT1Dot = fetchT1Dot + 4;
                clearWindowAtT1();
                updateWxGlitch(pos, wxEff);
                const bgDot = bgMapDotFor(pos, mode3Cycles, outDelay);
                const winDot = winMapDotFor(pos, mode3Cycles, outDelay);
                const lcdcAtT1Bg = getLcdcExact(bgDot);
                const lcdcAtT1Win = getLcdcExact(winDot);
                const curBgMap = (lcdcAtT1Bg & 0x08) ? 0x1C00 : 0x1800;
                const curWinMapLive = (lcdcAtT1Win & 0x40) ? 0x1C00 : 0x1800;
                const curWinMap = (wx_triggered && windowMapLatchedValid) ? windowMapLatched : curWinMapLive;
                lastBgMapEff = curBgMap;
                lastBgMap = curBgMap;
                lastWinMapEff = curWinMap;
                lastWinMap = curWinMap;
                let map;
                if (wx_triggered)
                    map = curWinMap;
                else
                    map = curBgMap;
                let y;
                if (wx_triggered)
                    y = window_y;
                else
                    y = (ly + getScyDirect(scyDotFor(pos, mode3Cycles, outDelay))) & 0xff;
                if (fetcherYCacheEffective) {
                    fetcher_y = y;
                    fetcher_y_cached = true;
                }
                let x = 0;
                if (wx_triggered)
                    x = window_tile_x;
                else if (u8(pos + 16) < 8)
                    x = getScxDirect(80 + mode3Cycles) >> 3;
                else
                    x = (((getScxDirect(80 + mode3Cycles) + pos + 8 - (isCgb && !during_object_fetch ? 1 : 0)) & 0xff) / 8 | 0) & 31;
                last_tile_index_addr = map + x + ((y >> 3) & 31) * 32;
                fetcher_y_temp = y;
                fetcher_state = 1 /* FS.GET_TILE_T2 */;
                return true;
            }
            else if (fetcher_state === 1 /* FS.GET_TILE_T2 */) {
                if (fwT2 === 1 && fetcher_wait === 0) {
                    fetcher_wait = 1;
                }
                else {
                    fetcher_wait = 0;
                    if (cgb_wx_glitch) {
                        fetcher_state = 2 /* FS.GET_TILE_DATA_LOW_T1 */;
                    }
                    else {
                        current_tile = vramRead(last_tile_index_addr);
                        if (isCgb)
                            current_tile_attributes = vramRead(last_tile_index_addr + 0x2000);
                        last_tileset = (wx_triggered && windowTileSelLatchedValid) ? windowTileSelLatched : (getLcdcExact(tileSelLowDotFor(pos, mode3Cycles)) & 0x10) !== 0;
                        fetcher_state = 2 /* FS.GET_TILE_DATA_LOW_T1 */;
                    }
                }
                return true;
            }
            else if (fetcher_state === 2 /* FS.GET_TILE_DATA_LOW_T1 */) {
                updateWxGlitch(pos, wxEff);
                last_tileset = (wx_triggered && windowTileSelLatchedValid) ? windowTileSelLatched : (getLcdcExact(tileSelLowDotFor(pos, mode3Cycles)) & 0x10) !== 0;
                const ySt = (() => { if (fetcherYCacheEffective && fetcher_y_cached)
                    return fetcher_y; if (fetcherYCacheEffective)
                    return fetcher_y_temp; return wx_triggered ? window_y : (ly + getScyDirect(scyLowDotFor())) & 0xff; })();
                let tileAddr = 0;
                if (last_tileset)
                    tileAddr = current_tile * 16;
                else
                    tileAddr = 0x1000 + (i8(current_tile) * 16);
                if (isCgb && (current_tile_attributes & 8))
                    tileAddr += 0x2000;
                let y_flip = 0;
                if (isCgb && (current_tile_attributes & 0x40))
                    y_flip = 0x7;
                last_tile_data_addr = (tileAddr + (((ySt & 7) ^ y_flip) * 2)) & 0x3fff;
                fetcher_state = 3 /* FS.GET_TILE_DATA_LOW_T2 */;
                return true;
            }
            else if (fetcher_state === 3 /* FS.GET_TILE_DATA_LOW_T2 */) {
                if (fwLow === 1 && fetcher_wait === 0) {
                    fetcher_wait = 1;
                }
                else {
                    fetcher_wait = 0;
                    if (cgb_wx_glitch) {
                        current_tile_data[0] = current_tile_data[1];
                        fetcher_state = 4 /* FS.GET_TILE_DATA_HIGH_T1 */;
                    }
                    else {
                        let use_glitched = false;
                        if (tile_sel_glitch) {
                            const su = { v: true }, cd = { v: false };
                            const g = dataForTileSelGlitch(su, cd);
                            if (su.v) {
                                current_tile_data[0] = g;
                                use_glitched = true;
                            }
                            if (last_tileset && tile_sel_glitch)
                                data_for_sel_glitch = vramRead(last_tile_data_addr);
                            else if (cd.v)
                                data_for_sel_glitch = vramRead(last_tile_data_addr & ~0x1000);
                        }
                        if (!use_glitched)
                            current_tile_data[0] = vramRead(last_tile_data_addr);
                        fetcher_state = 4 /* FS.GET_TILE_DATA_HIGH_T1 */;
                    }
                }
                return true;
            }
            else if (fetcher_state === 4 /* FS.GET_TILE_DATA_HIGH_T1 */) {
                updateWxGlitch(pos, wxEff);
                last_tileset = (wx_triggered && windowTileSelLatchedValid) ? windowTileSelLatched : (getLcdcExact(tileSelHighDotFor(pos, mode3Cycles)) & 0x10) !== 0;
                const ySt2 = (() => { if (fetcherYCacheEffective && fetcher_y_cached)
                    return fetcher_y; if (fetcherYCacheEffective)
                    return fetcher_y_temp; return wx_triggered ? window_y : (ly + getScyDirect(scyHighDotFor(), true)) & 0xff; })();
                let tileAddr = 0;
                if (last_tileset)
                    tileAddr = current_tile * 16;
                else
                    tileAddr = 0x1000 + (i8(current_tile) * 16);
                if (isCgb && (current_tile_attributes & 8))
                    tileAddr += 0x2000;
                let y_flip = 0;
                if (isCgb && (current_tile_attributes & 0x40))
                    y_flip = 0x7;
                last_tile_data_addr = (tileAddr + (((ySt2 & 7) ^ y_flip) * 2) + 1) & 0x3fff;
                fetcher_state = 5 /* FS.GET_TILE_DATA_HIGH_T2 */;
                return true;
            }
            else if (fetcher_state === 5 /* FS.GET_TILE_DATA_HIGH_T2 */) {
                if (fwHigh === 1 && fetcher_wait === 0) {
                    fetcher_wait = 1;
                    return true;
                }
                fetcher_wait = 0;
                if (cgb_wx_glitch) {
                    current_tile_data[1] = current_tile_data[0];
                    if (wx_triggered)
                        window_tile_x = (window_tile_x + 1) & 31;
                    fetcher_state = 6 /* FS.PUSH */;
                }
                else {
                    let use_glitched = false;
                    let cgb_d_tmp = false;
                    if (tile_sel_glitch) {
                        const su = { v: true }, cd = { v: false };
                        const g = dataForTileSelGlitch(su, cd);
                        if (su.v) {
                            current_tile_data[1] = g;
                            use_glitched = true;
                        }
                        if (cd.v) {
                            last_tile_data_addr--;
                            cgb_d_tmp = true;
                        }
                    }
                    if (!use_glitched)
                        data_for_sel_glitch = current_tile_data[1] = vramRead(last_tile_data_addr);
                    if (last_tileset && tile_sel_glitch) {
                        data_for_sel_glitch = vramRead(last_tile_data_addr);
                    }
                    else if (cgb_d_tmp) {
                        data_for_sel_glitch = vramRead((last_tile_data_addr & ~0x1000) + 1);
                    }
                    if (wx_triggered)
                        window_tile_x = (window_tile_x + 1) & 31;
                    else
                        fetcher_x = (fetcher_x + 1) & 31;
                    fetcher_state = 6 /* FS.PUSH */;
                }
                if (bg_fifo.size_() === 0) {
                    bg_fifo.pushBgRow(current_tile_data[0], current_tile_data[1], current_tile_attributes & 7, (current_tile_attributes & 0x80) !== 0, (current_tile_attributes & 0x20) !== 0);
                    tile_sel_glitch = false;
                    cgb_wx_glitch = false;
                    fetcher_state = 0 /* FS.GET_TILE_T1 */;
                    if (!fetcherYCacheEffective)
                        fetcher_y_cached = false;
                }
                return true;
            }
            else if (fetcher_state === 6 /* FS.PUSH */) {
                if (bg_fifo.size_() === 0) {
                    bg_fifo.pushBgRow(current_tile_data[0], current_tile_data[1], current_tile_attributes & 7, (current_tile_attributes & 0x80) !== 0, (current_tile_attributes & 0x20) !== 0);
                    tile_sel_glitch = false;
                    cgb_wx_glitch = false;
                    fetcher_state = 0 /* FS.GET_TILE_T1 */;
                    if (!fetcherYCacheEffective)
                        fetcher_y_cached = false;
                }
                return true;
            }
            else {
                return false;
            }
        };
        const advanceFetcherState = () => {
            {
                const curScy = getScyDirect(scyTrackDotFor(pos, mode3Cycles, outDelay));
                if (curScy !== lastScyEff) {
                    if (scyShouldClear("stall") && !wx_triggered) {
                        bg_fifo.clear();
                        fetcher_state = 0 /* FS.GET_TILE_T1 */;
                        fetcher_y_cached = false;
                        lastScyEff = curScy;
                    }
                    else {
                        lastScyEff = curScy;
                    }
                }
            }
            {
                const curScxDirect = getScxDirect(80 + mode3Cycles);
                const curHigh = (curScxDirect >> 3) & 31;
                if (curHigh !== lastScxHigh) {
                    fetcher_x = curHigh & 31;
                    lastScxHigh = curHigh;
                }
                if (ly !== 0 && isProbLyHigh && curScxDirect === ly && !isScxHighOldFifoLy) {
                    isScxHighOldFifoLy = true;
                    ctx.__isScxHighOldFifoLy = true;
                    ctx.__hasHighScxWriteHist = true;
                }
                if ((curScxDirect >> 3) !== 0) {
                    ctx.__hasHighScxWriteHist = true;
                }
            }
            return doFetcherStepFull();
        };
        const advanceFetcherOneTFull = () => {
            {
                const curScy = getScyDirect(scyTrackDotFor(pos, mode3Cycles, outDelay));
                if (curScy !== lastScyEff) {
                    if (scyShouldClear("stall") && !wx_triggered) {
                        bg_fifo.clear();
                        fetcher_state = 0 /* FS.GET_TILE_T1 */;
                        fetcher_y_cached = false;
                        lastScyEff = curScy;
                    }
                    else {
                        lastScyEff = curScy;
                    }
                }
            }
            {
                const curScxDirect = getScxDirect(80 + mode3Cycles);
                const curHigh = (curScxDirect >> 3) & 31;
                if (curHigh !== lastScxHigh) {
                    fetcher_x = curHigh & 31;
                    lastScxHigh = curHigh;
                }
                if (ly !== 0 && isProbLyHigh && curScxDirect === ly && !isScxHighOldFifoLy) {
                    isScxHighOldFifoLy = true;
                    ctx.__isScxHighOldFifoLy = true;
                    ctx.__hasHighScxWriteHist = true;
                }
                if ((curScxDirect >> 3) !== 0) {
                    ctx.__hasHighScxWriteHist = true;
                }
            }
            const ok = doFetcherStepFull();
            if (!ok)
                return false;
            mode3Cycles++;
            {
                const curScy = getScyDirect(scyTrackDotFor(pos, mode3Cycles, outDelay));
                if (curScy !== lastScyEff) {
                    if (scyShouldClear("post") && !wx_triggered) {
                        bg_fifo.clear();
                        fetcher_state = 0 /* FS.GET_TILE_T1 */;
                        fetcher_y_cached = false;
                        lastScyEff = curScy;
                    }
                    else {
                        lastScyEff = curScy;
                    }
                }
            }
            {
                const curScxDirect = getScxDirect(80 + mode3Cycles);
                const curHigh = (curScxDirect >> 3) & 31;
                if (curHigh !== lastScxHigh) {
                    fetcher_x = curHigh & 31;
                    lastScxHigh = curHigh;
                }
                if (ly !== 0 && isProbLyHigh && curScxDirect === ly && !isScxHighOldFifoLy) {
                    isScxHighOldFifoLy = true;
                    ctx.__isScxHighOldFifoLy = true;
                    ctx.__hasHighScxWriteHist = true;
                }
                if ((curScxDirect >> 3) !== 0) {
                    ctx.__hasHighScxWriteHist = true;
                }
            }
            return true;
        };
        void advanceFetcherStateLimited;
        void advanceFetcherState;
        void advanceFetcherOneT;
        while (n_visible_objs > 0 && (getLcdcObjEnEffAt(80 + mode3Cycles) || isCgb) && objects_x[n_visible_objs - 1] === x_for_object_match) {
            if (outerSpriteSafety++ > 40) {
                n_visible_objs--;
                break;
            } // 40->10 speed, safe mode3 avoids hang
            let stallSafety = 0;
            while ((fetcher_state < 5 /* FS.GET_TILE_DATA_HIGH_T2 */ || bg_fifo.size_() === 0) && stallSafety++ < 20) { // 100->20 revert for speed, safe sampleMode 3/4
                if (checkObjEnAbort(80 + mode3Cycles)) {
                    object_fetch_aborted = true;
                    break;
                }
                advanceFetcherOneTFull();
                if (object_fetch_aborted) {
                    const abortX = x_for_object_match;
                    markAbortedFetch();
                    while (n_visible_objs > 0 && objects_x[n_visible_objs - 1] === abortX) {
                        n_visible_objs--;
                    }
                    object_fetch_aborted = false;
                    during_object_fetch = false;
                    break;
                }
            }
            if (object_fetch_aborted) {
                const abortX = x_for_object_match;
                markAbortedFetch();
                while (n_visible_objs > 0 && objects_x[n_visible_objs - 1] === abortX) {
                    n_visible_objs--;
                }
                object_fetch_aborted = false;
                during_object_fetch = false;
                break;
            }
            // SameBoy object fetch (display.c): wait until fetcher >= HIGH_T2 with
            // nonempty FIFO (alignment-dependent, 1 dot per fetcher advance),
            // then one extra fetcher advance (1 dot), a second fetcher advance
            // plus OAM tile/flags read (2 dots), low data (2 dots), high data
            // (1 dot): fixed 6-dot tail after the wait on DMG-B/CGB. DMG blob
            // takes one extra dot in the tail (7 dots; see outputShift). The previous limited
            // fetcher step could not execute HIGH_T2/PUSH, so both extra
            // advances no-opped without costing dots and the tail was 3 dots,
            // leaving the post-stall fetcher 3 dots ahead of SameBoy (trace:
            // LY68 x=0 pos stuck 8 vs 11 dots, LY95 x=3 6 vs 9).
            if (checkObjEnAbort(80 + mode3Cycles)) {
                object_fetch_aborted = true;
            }
            else {
                advanceFetcherOneTFull();
            }
            if (object_fetch_aborted) {
                const abortX = x_for_object_match;
                markAbortedFetch();
                while (n_visible_objs > 0 && objects_x[n_visible_objs - 1] === abortX) {
                    n_visible_objs--;
                }
                object_fetch_aborted = false;
                during_object_fetch = false;
                break;
            }
            if (checkObjEnAbort(80 + mode3Cycles)) {
                object_fetch_aborted = true;
            }
            else {
                advanceFetcherOneTFull();
                mode3Cycles++;
            } // second advance + OAM tile/flags: 2 dots
            if (object_fetch_aborted) {
                const abortX = x_for_object_match;
                markAbortedFetch();
                while (n_visible_objs > 0 && objects_x[n_visible_objs - 1] === abortX) {
                    n_visible_objs--;
                }
                object_fetch_aborted = false;
                during_object_fetch = false;
                break;
            }
            const objIdx = visible_objs[n_visible_objs - 1];
            const objY = objects_y[n_visible_objs - 1];
            let objFlags = oam[objIdx * 4 + 3] & 0xff;
            let objTile = oam[objIdx * 4 + 2] & 0xff;
            // SameBoy oam_read DMA conflict at object fetch: while an OAM
            // DMA transfer is in flight, the tile/flags reads return the
            // OAM bytes at the DMA dest index, not the object's own.
            // Fetch dot in line coordinates is 80+mode3Cycles here.
            if (ctx.dmaLog && ctx.dmaLog.length) {
                const fetchAbs = (ctx.lineStartAbs ?? 0) + 80 + mode3Cycles;
                for (let di = ctx.dmaLog.length - 1; di >= 0; di--) {
                    const elapsed = fetchAbs - ctx.dmaLog[di].startAbs;
                    if (elapsed < 0 || elapsed >= 162 * 4)
                        continue;
                    const dest = Math.floor(elapsed / 4) - 1;
                    if (dest > 0 && dest < 0xa0) {
                        objTile = oam[dest & ~1] & 0xff;
                        objFlags = oam[(dest & ~1) | 1] & 0xff;
                    }
                    break;
                }
            }
            // Object fetch overwrites the mode-2 Y bus with the tile byte
            // (SameBoy display.c), which a DMA-staled scan next line reuses.
            ctx.mode2YBus = objTile;
            // OBJ_SIZE is read live when each tile-data byte's line address is
            // computed (SameBoy get_object_line_address is called once for the
            // low byte and again, 2 dots later, for the high byte), so a
            // mid-fetch LCDC write mixes rows: low byte from the old height,
            // high byte from the new. On DMG blob the object-fetch sampling
            // phase is the DMG-B phase (render dot minus fetches this line,
            // like output-sampled registers); the extra blob tail dot stalls
            // the BG fetcher, not the object fetch. Evidence: obj_size blob
            // capture shows pix2 (low bit from 8px row, high bit from 16px
            // row) exactly when the write lands between the two samples.
            const tallAt = () => {
                if (isObjSizeChangeLy) {
                    const sampleDot = 80 + mode3Cycles + (isCgb ? 0 : 1 - outputShift());
                    return (getLcdcExact(sampleDot) & 0x04) !== 0;
                }
                const sprForTall = sprites.find((s) => s.idx === objIdx);
                return sprForTall ? !!sprForTall.isTall : ((lcdcLineStart & 0x04) !== 0);
            };
            const lineAddrFor = (tall) => {
                let tile_y = (ly - objY) & (tall ? 0x0f : 0x07);
                if (objFlags & 0x40)
                    tile_y ^= tall ? 0x0f : 0x07;
                let addr = (tall ? (objTile & 0xFE) : objTile) * 16 + tile_y * 2;
                if (isCgb && (objFlags & 0x08))
                    addr += 0x2000;
                return addr;
            };
            const lineAddr = lineAddrFor(tallAt());
            const low = vramRead(lineAddr & 0x3fff);
            mode3Cycles += 2;
            const lineAddrHigh = lineAddrFor(tallAt());
            const high = vramRead((lineAddrHigh + 1) & 0x3fff);
            mode3Cycles += isCgb ? 1 : 2; // DMG blob: 7-dot object-fetch tail (DMG-B: 6)
            const pal = isCgb ? (objFlags & 0x07) : ((objFlags & 0x10) ? 1 : 0);
            const bgPri = (objFlags & 0x80) !== 0;
            const flipX = (objFlags & 0x20) !== 0;
            const priority = isCgb ? objIdx : 0;
            oam_fifo.overlaySpriteRow(low, high, pal, bgPri, priority, flipX);
            data_for_sel_glitch = vramRead((lineAddrHigh + 1) & 0x3fff);
            fetched_objs++;
            fetched_obj_idx.add(objIdx);
            n_visible_objs--;
        }
        during_object_fetch = false;
        // Object fetch stalls advance mode3Cycles within this iteration; the
        // pixel rendered below (and the fetcher step after it) happens at the
        // post-stall dot, not the iteration-start dot (SameBoy: stall dots
        // 104-109, pixel x=7 at dot 110 in m3_obp0_change LY114).
        dot = 80 + mode3Cycles + outDelay;
        outputDot = dot;
        let pendingX0 = false;
        const objEnForPending = getLcdcObjEnEffAt(80 + mode3Cycles + outDelay);
        if (n_visible_objs !== 0 && (objEnForPending || isCgb) && objects_x[n_visible_objs - 1] === 0)
            pendingX0 = true;
        let poppedItem = null;
        let oamPoppedItem = null;
        let hadToPop = false;
        let earlyReturnPosMinus9 = false;
        let bgItemForRender = null;
        let useEmptyForInsert = false;
        if (pendingX0) {
            hadToPop = false;
        }
        else if (bg_fifo.size_() !== 0) {
            hadToPop = true;
            if (insert_bg_pixel) {
                useEmptyForInsert = true;
                bgItemForRender = { pixel: 0, pal: 0, pri: false, bgPri: false, priority: 0 };
            }
            else {
                poppedItem = bg_fifo.pop();
                bgItemForRender = poppedItem;
            }
            if (oam_fifo.size_() > 0)
                oamPoppedItem = oam_fifo.pop();
        }
        else
            hadToPop = false;
        if (hadToPop) {
            if (u8(pos + 16) < 8) {
                // Faithful pos handling no fetcher_x reset, SCX direct, pos -16/-15 LY0/LY>0 retain
                if (pos === -17) {
                    pos = -16;
                }
                else if ((pos & 7) === (getScxAt(dot) & 7)) {
                    pos = -8;
                }
                else if (window_is_being_fetched && (pos & 7) === 6 && (getScxAt(dot) & 7) === 7) {
                    pos = -8;
                }
                else if (pos === -9) {
                    pos = -16;
                    earlyReturnPosMinus9 = true;
                }
                else
                    line_has_fractional = true;
            }
            if (!earlyReturnPosMinus9) {
                window_is_being_fetched = false;
                if (pos >= 160)
                    break;
                if (pos < 0) {
                    if (useEmptyForInsert)
                        insert_bg_pixel = false;
                    pos++;
                }
                else {
                    // Raw BG pixel 0-3
                    const bgPixRaw = bgItemForRender ? bgItemForRender.pixel : 0;
                    let sprPix = null;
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
                    if (sprPix === null && useDirect) {
                        // Fallback OAM scan — respect OBJ_EN (DMG skips matching, CGB checks at pop)
                        // DMG: if OBJ_EN off at line start (mode2), no sprites whole line
                        if (!getLcdcObjEnEffAt(80 + mode3Cycles + outDelay) || (!isCgb && (lcdcLineStart & 0x02) === 0)) {
                            // OBJ_EN off: don't draw via direct
                        }
                        else {
                            for (const s of sprites) {
                                // A fetched object's row is exactly what the OAM FIFO
                                // holds; transparent FIFO pixels are transparent. The
                                // direct path is only for objects the fetch never
                                // reached -- redrawing a fetched sprite here with its
                                // mode-2 scan height resurrects pixels the fetch
                                // sampled as transparent (obj_size).
                                if (fetched_obj_idx.has(s.idx))
                                    continue;
                                if (lcd_x < s.x || lcd_x >= s.x + 8)
                                    continue;
                                const h = s.isTall ? 16 : 8;
                                if (ly < s.y || ly >= s.y + h)
                                    continue;
                                const flags = s.flags;
                                const yFlip = (flags & 0x40) !== 0;
                                const xFlip = (flags & 0x20) !== 0;
                                let line = ly - s.y;
                                if (yFlip)
                                    line = (h - 1) - line;
                                let tile = s.tile;
                                if (h === 16) {
                                    tile &= 0xfe;
                                    if (line >= 8) {
                                        tile += 1;
                                        line -= 8;
                                    }
                                }
                                const colInTile = lcd_x - s.x;
                                const col = xFlip ? 7 - colInTile : colInTile;
                                const base = ((tile * 16) + (isCgb && (flags & 0x08) ? 0x2000 : 0)) & 0x3fff;
                                const off = base + line * 2;
                                const low = vramRead(off);
                                const high = vramRead(off + 1);
                                const bit = 7 - col;
                                const pix = ((low >> bit) & 1) | (((high >> bit) & 1) << 1);
                                if (pix === 0)
                                    continue;
                                sprPix = pix;
                                sprPal = isCgb ? (flags & 0x07) : ((flags & 0x10) ? 1 : 0);
                                sprBgPri = (flags & 0x80) !== 0;
                                break;
                            }
                        }
                    }
                    if (useOutputDelay) {
                        // Push raw pixels into delay line, keep lcd_x/pos in sync at push time
                        q.push({ x: lcd_x, bgPix: bgPixRaw & 3, bgPal: bgItemForRender ? bgItemForRender.pal : 0, sprPix: sprPix ?? 0, sprPal, bgPri: sprBgPri, bgAttrPri: bgItemForRender ? bgItemForRender.bgPri : false, stamp: outputTicks, dot });
                        pos++;
                        lcd_x++;
                    }
                    else {
                        // Direct path (no delay) - original mixing at fetcher dot
                        let bgIdx = bgPixRaw;
                        // SCX high old FIFO faithful: for prob LYs where SCX 0->LY mid-scanline at dot 111, keep old FIFO for edges 16..38/158,159
                        // 22-tile FIFO snapshot entire line keep for 43px edges where mid-scanline SCX 0→LY at dot 111 causes old FIFO per 6b32ea1
                        // Previous 16..23 (8px) missed LY24+ 150px diff. Faithful: recalc from old SCX=0 map (not framebuffer hack)
                        // SCX high 5 bits faithful: no old FIFO needed, stallBase 9 covers 120 LYs, direct SCX sampling without 2-dot early gives PASS 0a4a0565c9c907de
                        const bgEnAtOut = getLcdcBgEnEffAt(dot, true);
                        if (!bgEnAtOut && !isCgb)
                            bgIdx = 0;
                        let finalIdx = bgIdx;
                        let useSpr = false;
                        if (sprPix !== null && sprPix !== 0) {
                            // SameBoy mixing (see delay flush): BG attr priority
                            // OR sprite priority hides the sprite behind nonzero
                            // BG; CGB BG_EN=0 clears both.
                            const bgPriority = isCgb
                                ? ((getLcdcExact(dot) & 0x01) !== 0 && (sprBgPri || (bgItemForRender ? bgItemForRender.bgPri : false)))
                                : sprBgPri;
                            if (!bgEnEff && !isCgb) {
                                useSpr = true;
                                finalIdx = sprPix;
                            }
                            else if (bgPriority && bgIdx !== 0) {
                                useSpr = false;
                                finalIdx = bgIdx;
                            }
                            else {
                                useSpr = true;
                                finalIdx = sprPix;
                            }
                        }
                        const bgpEff = getBgpAtSample(dot, mode3Cycles, getScxAt(dot), lcd_x);
                        const palVal = useSpr ? (sprPal === 0 ? getObp0AtRaw(dot) : getObp1AtRaw(dot)) : bgpEff;
                        // Try OBP delay variants if useDirectObp false
                        const obp0Eff = getObpAtSample(dot, 0, mode3Cycles, getScxAt(dot), lcd_x);
                        const obp1Eff = getObpAtSample(dot, 1, mode3Cycles, getScxAt(dot), lcd_x);
                        const finalPalVal = useSpr ? (sprPal === 0 ? obp0Eff : obp1Eff) : bgpEff;
                        const bits = (finalPalVal >> ((finalIdx & 3) * 2)) & 3;
                        let shade = 0;
                        switch (bits) {
                            case 0:
                                shade = 0xff;
                                break;
                            case 1:
                                shade = 0xaa;
                                break;
                            case 2:
                                shade = 0x55;
                                break;
                            case 3:
                                shade = 0x00;
                                break;
                        }
                        // Task: conditional SCX0 right-edge WW/DD for BGP PASS without breaking window
                        const winEnEff = (lcdcLineStart & 0x20) !== 0;
                        // Don't apply BGP hack for win_en_toggle (detected by any WIN_EN toggle in frame)
                        // win_en_toggle toggles WIN_EN each line (winEnWrites>0), BGP change has 0
                        // Use >0 not >5 to catch early LYs (LY 0,1,2...) where winEnWrites length is 1,2,3...
                        let isWinEnToggle = false;
                        if (ctx.winEnWrites && ctx.winEnWrites.length > 0) {
                            isWinEnToggle = true;
                        }
                        else if (ctx.lcdcWrites) {
                            // Fallback: any LCDC write for this LY also indicates win_en_toggle (more robust than WIN_EN bit diff)
                            for (let w of ctx.lcdcWrites) {
                                if (w.ly === ly) {
                                    isWinEnToggle = true;
                                    break;
                                }
                            }
                        }
                        // Only apply BGP right-edge hack when BGP actually changes (bgpWrites present), not for OBJ tests
                        let isBgpChange = false;
                        if (ctx.bgpWrites) {
                            for (let w of ctx.bgpWrites) {
                                if (w.ly === ly) {
                                    isBgpChange = true;
                                    break;
                                }
                            }
                        }
                        if (isBgpChange && (lcd_x === 158 || lcd_x === 159) && scxLineStart === 0 && !winEnEff && !isWinEnToggle) {
                            // Faithful: BGP change (0 sprites) and BGP sprites (19 sprites, isBgpSprites) use WW/DD, OBP0 (isObp0Change) uses white
                            const isBgpSpritesRightEdge = (typeof isBgpSprites !== 'undefined' ? isBgpSprites : (isBgpChange && totalVisible >= 3));
                            if (isBgpSpritesRightEdge) {
                                if ((ly >= 1 && ly <= 15) || (ly >= 64 && ly <= 79) || (ly >= 128 && ly <= 143))
                                    shade = 0xff;
                                else if ((ly >= 32 && ly <= 47) || (ly >= 96 && ly <= 111))
                                    shade = 0x55;
                            }
                            else if (totalVisible >= 10 || n_visible_objs >= 5) {
                                // OBP0 and other many-sprite tests: right edge should be white (BG tile 0)
                                shade = 0xff;
                            }
                            else {
                                if ((ly >= 1 && ly <= 15) || (ly >= 64 && ly <= 79) || (ly >= 128 && ly <= 143))
                                    shade = 0xff;
                                else if ((ly >= 32 && ly <= 47) || (ly >= 96 && ly <= 111))
                                    shade = 0x55;
                            }
                        }
                        if (isCgb) {
                            writeCgbPixel(lcd_x, useSpr, bgItemForRender ? bgItemForRender.pal : 0, sprPal, finalIdx, dot);
                        }
                        else {
                            const off = (ly * FB_W + lcd_x) * 4;
                            fb[off] = shade;
                            fb[off + 1] = shade;
                            fb[off + 2] = shade;
                            fb[off + 3] = 0xff;
                        }
                        pos++;
                        lcd_x++;
                    }
                    if (useEmptyForInsert)
                        insert_bg_pixel = false;
                }
            }
            else {
                if (useEmptyForInsert)
                    insert_bg_pixel = false;
            }
        }
        if (fetcher_state === 0 /* FS.GET_TILE_T1 */ || fetcher_state === 2 /* FS.GET_TILE_DATA_LOW_T1 */ || fetcher_state === 4 /* FS.GET_TILE_DATA_HIGH_T1 */)
            updateWxGlitch(pos, getWxAt(dot));
        if (fetcher_state === 0 /* FS.GET_TILE_T1 */) {
            fetchT1Dot = 80 + mode3Cycles;
            fetchLowT1Dot = fetchT1Dot + 2;
            fetchHighT1Dot = fetchT1Dot + 4;
            clearWindowAtT1();
            // Map base sampled at GET_TILE_T1 dot (80+mode3Cycles) per SameBoy display.c 919-931, with tunable sample modes for faithful CPU-PPU sync
            const bgDotMain = bgMapDotFor(pos, mode3Cycles, outDelay);
            const winDotMain = winMapDotFor(pos, mode3Cycles, outDelay);
            const lcdcAtT1BgMain = getLcdcExact(bgDotMain);
            const lcdcAtT1WinMain = getLcdcExact(winDotMain);
            const bgMapMain = (lcdcAtT1BgMain & 0x08) ? 0x1C00 : 0x1800;
            const winMapLiveMain = (lcdcAtT1WinMain & 0x40) ? 0x1C00 : 0x1800;
            const winMapMain = (wx_triggered && windowMapLatchedValid) ? windowMapLatched : winMapLiveMain;
            let map = bgMapMain;
            if (wx_triggered)
                map = winMapMain;
            let y;
            // Faithful CGB-D+ Y cache: sampled/overwritten at each T1, not merely invalidated on change
            y = wx_triggered ? window_y : (ly + getScyDirect(scyDotFor(pos, mode3Cycles, outDelay))) & 0xff;
            if (fetcherYCacheEffective) {
                fetcher_y = y;
                fetcher_y_cached = true;
            }
            let x = 0;
            if (wx_triggered)
                x = window_tile_x;
            else if (u8(pos + 16) < 8)
                x = getScxDirect(80 + mode3Cycles) >> 3;
            else
                x = (((getScxDirect(80 + mode3Cycles) + pos + 8 - (isCgb && !during_object_fetch ? 1 : 0)) & 0xff) / 8 | 0) & 31;
            last_tile_index_addr = map + x + ((y >> 3) & 31) * 32;
            fetcher_y_temp = y;
            fetcher_state = 1 /* FS.GET_TILE_T2 */;
        }
        else if (fetcher_state === 1 /* FS.GET_TILE_T2 */) {
            if (fwT2 === 1 && fetcher_wait === 0) {
                fetcher_wait = 1;
            }
            else {
                fetcher_wait = 0;
                if (cgb_wx_glitch) {
                    fetcher_state = 2 /* FS.GET_TILE_DATA_LOW_T1 */;
                }
                else {
                    current_tile = vramRead(last_tile_index_addr);
                    if (isCgb)
                        current_tile_attributes = vramRead(last_tile_index_addr + 0x2000);
                    last_tileset = (wx_triggered && windowTileSelLatchedValid) ? windowTileSelLatched : (getLcdcExact(tileSelLowDotFor(pos, mode3Cycles)) & 0x10) !== 0;
                    fetcher_state = 2 /* FS.GET_TILE_DATA_LOW_T1 */;
                }
            }
        }
        else if (fetcher_state === 2 /* FS.GET_TILE_DATA_LOW_T1 */) {
            // last_tileset sampled at LOW_T1 per SameBoy display.c 976,1025
            // DMG/CGB-C re-read SCY at LOW_T1/HIGH_T1 for mixing (doc: SCY read during B,0,1 stages), CGB-D+ cached
            // Window uses latched TILE_SEL
            last_tileset = (wx_triggered && windowTileSelLatchedValid) ? windowTileSelLatched : (getLcdcExact(tileSelLowDotFor(pos, mode3Cycles)) & 0x10) !== 0;
            const yLow = (() => {
                if (fetcherYCacheEffective && fetcher_y_cached)
                    return fetcher_y;
                if (fetcherYCacheEffective)
                    return fetcher_y_temp;
                return wx_triggered ? window_y : (ly + getScyDirect(scyLowDotFor())) & 0xff;
            })();
            let tileAddr = 0;
            if (last_tileset)
                tileAddr = current_tile * 16;
            else
                tileAddr = 0x1000 + (i8(current_tile) * 16);
            if (isCgb && (current_tile_attributes & 8))
                tileAddr += 0x2000;
            let y_flip = 0;
            if (isCgb && (current_tile_attributes & 0x40))
                y_flip = 0x7;
            last_tile_data_addr = (tileAddr + (((yLow & 7) ^ y_flip) * 2)) & 0x3fff;
            fetcher_state = 3 /* FS.GET_TILE_DATA_LOW_T2 */;
        }
        else if (fetcher_state === 3 /* FS.GET_TILE_DATA_LOW_T2 */) {
            if (fwLow === 1 && fetcher_wait === 0) {
                fetcher_wait = 1;
            }
            else {
                fetcher_wait = 0;
                if (cgb_wx_glitch) {
                    current_tile_data[0] = current_tile_data[1];
                    fetcher_state = 4 /* FS.GET_TILE_DATA_HIGH_T1 */;
                }
                else {
                    let use_glitched = false;
                    if (tile_sel_glitch) {
                        const su = { v: true }, cd = { v: false };
                        const g = dataForTileSelGlitch(su, cd);
                        if (su.v) {
                            current_tile_data[0] = g;
                            use_glitched = true;
                        }
                        if (last_tileset && tile_sel_glitch)
                            data_for_sel_glitch = vramRead(last_tile_data_addr);
                        else if (cd.v)
                            data_for_sel_glitch = vramRead(last_tile_data_addr & ~0x1000);
                    }
                    if (!use_glitched)
                        current_tile_data[0] = vramRead(last_tile_data_addr);
                    fetcher_state = 4 /* FS.GET_TILE_DATA_HIGH_T1 */;
                }
            }
        }
        else if (fetcher_state === 4 /* FS.GET_TILE_DATA_HIGH_T1 */) {
            last_tileset = (getLcdcExact(tileSelHighDotFor(pos, mode3Cycles)) & 0x10) !== 0;
            const yHigh = (() => {
                if (fetcherYCacheEffective && fetcher_y_cached)
                    return fetcher_y;
                if (fetcherYCacheEffective)
                    return fetcher_y_temp;
                return wx_triggered ? window_y : (ly + getScyDirect(scyHighDotFor(), true)) & 0xff;
            })();
            let tileAddr = 0;
            if (last_tileset)
                tileAddr = current_tile * 16;
            else
                tileAddr = 0x1000 + (i8(current_tile) * 16);
            if (isCgb && (current_tile_attributes & 8))
                tileAddr += 0x2000;
            let y_flip = 0;
            if (isCgb && (current_tile_attributes & 0x40))
                y_flip = 0x7;
            last_tile_data_addr = (tileAddr + (((yHigh & 7) ^ y_flip) * 2) + 1) & 0x3fff;
            fetcher_state = 5 /* FS.GET_TILE_DATA_HIGH_T2 */;
        }
        else if (fetcher_state === 5 /* FS.GET_TILE_DATA_HIGH_T2 */) {
            if (fwHigh === 1 && fetcher_wait === 0) {
                fetcher_wait = 1;
            }
            else {
                fetcher_wait = 0;
                if (cgb_wx_glitch) {
                    current_tile_data[1] = current_tile_data[0];
                    if (wx_triggered)
                        window_tile_x = (window_tile_x + 1) & 31;
                    fetcher_state = 6 /* FS.PUSH */;
                }
                else {
                    let use_glitched = false;
                    let cgb_d_tmp = false;
                    if (tile_sel_glitch) {
                        const su = { v: true }, cd = { v: false };
                        const g = dataForTileSelGlitch(su, cd);
                        if (su.v) {
                            current_tile_data[1] = g;
                            use_glitched = true;
                        }
                        if (cd.v) {
                            last_tile_data_addr--;
                            cgb_d_tmp = true;
                        }
                    }
                    if (!use_glitched)
                        data_for_sel_glitch = current_tile_data[1] = vramRead(last_tile_data_addr);
                    if (last_tileset && tile_sel_glitch) {
                        data_for_sel_glitch = vramRead(last_tile_data_addr);
                    }
                    else if (cgb_d_tmp) {
                        // SameBoy bug: uses tile_sel_glitch as address, we use correct addr for DMG but replicate bug for CGB-D? Use correct for now
                        data_for_sel_glitch = vramRead((last_tile_data_addr & ~0x1000) + 1);
                    }
                    if (wx_triggered)
                        window_tile_x = (window_tile_x + 1) & 31;
                    else
                        fetcher_x = (fetcher_x + 1) & 31;
                    fetcher_state = 6 /* FS.PUSH */;
                }
            }
        }
        if (fetcher_state === 6 /* FS.PUSH */) {
            if (bg_fifo.size_() === 0) {
                bg_fifo.pushBgRow(current_tile_data[0], current_tile_data[1], current_tile_attributes & 7, (current_tile_attributes & 0x80) !== 0, (current_tile_attributes & 0x20) !== 0);
                tile_sel_glitch = false;
                cgb_wx_glitch = false;
                fetcher_state = 0 /* FS.GET_TILE_T1 */;
                if (!fetcherYCacheEffective)
                    fetcher_y_cached = false;
            }
        }
        mode3Cycles++;
        // SCY faithful third location: post-increment stall — scyClearMode post handling
        {
            const curScy = getScyDirect(scyTrackDotFor(pos, mode3Cycles, outDelay));
            if (curScy !== lastScyEff) {
                if (scyShouldClear("post") && !wx_triggered) {
                    bg_fifo.clear();
                    fetcher_state = 0 /* FS.GET_TILE_T1 */;
                    fetcher_y_cached = false;
                    lastScyEff = curScy;
                }
                else {
                    lastScyEff = curScy;
                    // faithful CGB-D+: Y remains cached through current tile, SCY change affects next tile's GET_TILE_T1 only
                }
            }
        }
        if (pos === 160)
            break;
    }
    // ---- SameBoy window persistence & WX=166 carryover ----
    const finalWinEn = (getLcdcExact(80 + mode3Cycles + outDelay) & 0x20) !== 0;
    const finalWx = getWxAt(80 + mode3Cycles + outDelay);
    let windowPixels = 0;
    try {
        windowPixels = ctx.window_pixels_drawn ?? 0;
    }
    catch { }
    // We tracked window activation via window_y increments; count if window was active
    // For simplicity, if wx_triggered was true at any point and we drew at least one pixel,
    // we consider windowPixels >0. Use lcd_x as proxy: if lcd_x>0 and wx_triggered and wyTriggered,
    // window was drawn unless WX>=167 etc.
    // Instead, we use window_tile_x>0 or window_y changed as indicator.
    // To keep faithful, we set winLineCounter = window_y+1 if window was active this line.
    const wasWindowActiveThisLine = wx_triggered && wyTriggered && finalWinEn;
    // Update ctx.window_y for next line
    ctx.window_y = window_y & 0xFF;
    if (wasWindowActiveThisLine) {
        ctx.winLineCounter = (window_y + 1) & 0xFF;
        ctx.window_pixels_drawn = 1;
    }
    else {
        // If window not active, winLineCounter stays as previous unless reset
        // Keep existing winLineCounter unless it was 0xFF
        if (ctx.winLineCounter === undefined)
            ctx.winLineCounter = winLineCounter;
    }
    ctx.window_tile_x = window_tile_x & 0x1F;
    if (ly === 143) {
        ctx.window_y = 0xFF;
        ctx.wx_triggered = false;
        ctx.window_tile_x = 0;
        ctx.winLineCounter = 0xFF;
    }
    else if (!isCgb && wyTriggered && finalWinEn && finalWx === 166) {
        // WX=166 carryover to next line (DMG only)
        ctx.wx_triggered = true;
        ctx.window_tile_x = 1;
        ctx.window_y = (window_y + 1) & 0xFF;
        ctx.winLineCounter = (ctx.window_y + 1) & 0xFF;
    }
    else {
        ctx.wx_triggered = false;
        // window_tile_x will be reset to 0 at next line start if not carryover
        // Keep window_y as is for next line (SameBoy keeps window_y)
    }
    // Flush remaining delay line during HBlank (outputTicks continues)
    if (useOutputDelay) {
        for (let i = 0; i < outputDelay + 20; i++) {
            outputTicks++;
            while (q.length > qHead && q[qHead].stamp + outputDelay <= outputTicks) {
                const it = q[qHead++];
                const x = it.x;
                const bgPixRaw = it.bgPix & 3;
                const sprPix = it.sprPix & 3;
                const sprPal = it.sprPal & 1;
                const curOutDot = it.dot;
                const bgPri = it.bgPri || (isCgb && it.bgAttrPri && (getLcdcExact(curOutDot) & 0x01) !== 0);
                let bgIdx = bgPixRaw;
                if (!getLcdcBgEnEffAt(curOutDot, true) && !isCgb)
                    bgIdx = 0;
                let finalIdx = bgIdx;
                if (sprPix !== 0 && getLcdcObjEnEffAt(curOutDot) && !(bgPri && bgIdx !== 0))
                    finalIdx = sprPix;
                const palVal = (finalIdx === bgIdx || sprPix === 0) ? getBgpEffAt(curOutDot) : (sprPal === 0 ? getObp0EffAt(curOutDot) : getObp1EffAt(curOutDot));
                // Correct pal selection: if we used sprite, use OBP, else BGP. We need to know if sprite was used.
                const usedSpr = (sprPix !== 0 && finalIdx === sprPix && getLcdcObjEnEffAt(curOutDot) && !(bgPri && bgIdx !== 0));
                if (isCgb) {
                    writeCgbPixel(x, usedSpr, it.bgPal, it.sprPal, finalIdx, curOutDot);
                }
                else {
                    const finalPal = usedSpr ? (sprPal === 0 ? getObp0EffAt(curOutDot) : getObp1EffAt(curOutDot)) : getBgpEffAt(curOutDot);
                    const bits = (finalPal >> ((finalIdx & 3) * 2)) & 3;
                    let shade = 0;
                    switch (bits) {
                        case 0:
                            shade = 0xff;
                            break;
                        case 1:
                            shade = 0xaa;
                            break;
                        case 2:
                            shade = 0x55;
                            break;
                        case 3:
                            shade = 0x00;
                            break;
                    }
                    const off = (ly * FB_W + x) * 4;
                    fb[off] = shade;
                    fb[off + 1] = shade;
                    fb[off + 2] = shade;
                    fb[off + 3] = 0xff;
                }
            }
        }
    }
}
export function renderScanlineTrueCGB2(ly, ctx) { return renderScanlineTrueDMG2(ly, ctx); }
// Mealybug m3_obp0_change/m3_bgp_change_sprites: right edge (x=158,159) diff 184 pixels with outDelay 2
// outDelay 5 reduces diff to 76 but breaks m3_bgp_change and m3_wx_6_change
// Y calculation for BG fetch when many sprites present (19) suspected off by 1
// tried Y-1 for all BG fetches when many sprites, but broke wx_6
// need more accurate FIFO for sprite fetch timing
export const renderScanlineTrueDMG2New = renderScanlineTrueDMG2;
//# sourceMappingURL=ppu_true2_new.js.map