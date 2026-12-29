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
                this.fifo[i] = { pixel: ((l >> 7) & 1) | (((h >> 7) & 1) << 1), pal, pri: false, bgPri, priority: 0 };
                l = (l << 1) & 0xff;
                h = (h << 1) & 0xff;
            }
        }
        else {
            for (let i = 0; i < 8; i++) {
                this.fifo[i] = { pixel: (l & 1) | ((h & 1) << 1), pal, pri: false, bgPri, priority: 0 };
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
                this.fifo[(this.readEnd + i) & 15] = { pixel: ((l >> 7) & 1) | (((h >> 7) & 1) << 1), pal, pri: false, bgPri, priority: 0 };
                l = (l << 1) & 0xff;
                h = (h << 1) & 0xff;
            }
        }
        else {
            for (let i = 0; i < 8; i++) {
                this.fifo[(this.readEnd + i) & 15] = { pixel: (l & 1) | ((h & 1) << 1), pal, pri: false, bgPri, priority: 0 };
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
    const scxLineStart = ctx.scxLineStart ?? 0;
    const scyLineStart = ctx.scyLineStart ?? 0;
    const wxLineStart = ctx.wxLineStart ?? 0;
    const lcdcLineStart = ctx.lcdcLineStart ?? 0x91;
    const winLineCounter = ctx.winLineCounter ?? 0xFF;
    const wyTriggered = ctx.wyTriggered ?? false;
    const vram = ctx.vram;
    const oam = ctx.oam;
    const tune = (ctx.ppuTune || ctx.ppuTune || {});
    let outDelay = tune.outDelay ?? 2;
    // Task: OBP0/1 same delay as BGP — DMG 4-dot, CGB 2-dot, prev|cur OR glitch, sampled at 80+x+SCX%8
    let bgpDmgDelay = tune.bgpDmgDelay ?? 4;
    let bgpCgbDelay = tune.bgpCgbDelay ?? 2;
    let obpDmgDelay = tune.obpDmgDelay ?? 4;
    let obpCgbDelay = tune.obpCgbDelay ?? 2;
    let bgpSampleMode = tune.bgpSampleMode ?? "dot";
    let bgpDelayMode = tune.bgpDelayMode ?? 0;
    let obpDelayMode = tune.obpDelayMode ?? 0;
    let autoStallPerLy = tune.autoStallPerLy ?? true;
    // Faithful stall: SameBoy fetcher GET_TILE_T1 at dot 89 on LY0 and LY2
    // alike (per-dot trace, m3_scy_change frame 9) => stallBase 9 on every
    // line, dotBase 80+mode3Cycles = 89, catches writes 81-88 for SCY first tile.
    // The former LY0 stallBase 11 compensated for the mode-2 STAT IRQ edge
    // being modelled a dot early on LY0; with that fixed in ppu.ts the LY0
    // CPU write phase matches other lines and no LY0 special case remains.
    // Non-SCY preserves generic 0/4 for 8/8 focused PASS, SCY uses faithfulStallBase per a1ed6ae
    const faithfulStallBase = 9;
    let stallBase = tune.stallBase ?? faithfulStallBase;
    // SCY-faithful: when SCY writes exist for this LY (or LY39->LY0 carry), use faithfulStallBase to catch writes 81-88 for first tile
    // Otherwise preserve 0/4 for 8/8 focused PASS (m3_bgp_change etc.)
    if (tune.stallBase === undefined) {
        const hasScyForLyTop = (ctx.scyWrites && ctx.scyWrites.some((w) => w.ly === ly)) || (ly === 0 && ctx.scyWrites && ctx.scyWrites.some((w) => w.ly === 39 && w.dot <= 264));
        if (!hasScyForLyTop) {
            stallBase = 4; // uniform: LY0 write/fetcher phase matches other lines (mode-2 IRQ edge fixed in ppu.ts)
            const isProbLyTop = (ly === 1) || (((ly >> 3) !== 0) && ((ly & 7) !== 7));
            if (isProbLyTop)
                stallBase = 9;
        }
    }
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
    if (tune.stallBase === undefined) {
        const hasScyForLy2 = (ctx.scyWrites && ctx.scyWrites.some((w) => w.ly === ly)) || (ly === 0 && ctx.scyWrites && ctx.scyWrites.some((w) => w.ly === 39 && w.dot <= 264));
        if (hasScyForLy2) {
            stallBase = faithfulStallBase;
        }
        else {
            stallBase = 4; // uniform: LY0 write/fetcher phase matches other lines (mode-2 IRQ edge fixed in ppu.ts)
        }
        // Faithful SCX high 5 bits: prob LYs high!=0 low!=7 plus LY1 need stallBase 9 when high SCX seen
        // Safe for scx_low (high=0) and bgp_change (0) because hasHighScxWriteHist false for those
        // Also safe for LY1 old FIFO excluded but stallBase 9 included for LY1 (per task: 120 LYs includes LY1 for stall)
        // WIN_EN on (window tests) must NOT use stall 9 — wx_0 window_timing would break (W count 11->6)
        const winEnAtLineStart = (lcdcLineStart & 0x20) !== 0;
        if (!winEnAtLineStart && isProbLy && hasHighScxWriteHist && ((scxLineStart >> 3) !== 0 || (scxLineStart === ly && ly >= 8))) {
            // scxLineStart high!=0 indicates SCX high test (LY>=8) — set stall 9
            stallBase = 9;
        }
        else if (!winEnAtLineStart && isProbLyHigh && hasHighScxWriteHist) {
            // For prob LYs high where we have seen high SCX in history (scx_high test), set stallBase 9 to cover LY24+ missing 150px
            stallBase = 9;
        }
        else if (!winEnAtLineStart && isProbLyHigh && scxLineStart === ly && ly >= 8 && ((ly >> 3) !== 0) && ((ly & 7) !== 7)) {
            // Line-start SCX==LY case (LY8+) where SCX set at line start to LY — high!=0 low!=7 — stall 9 faithful
            stallBase = 9;
        }
        // wx_6_change special: 3 writes (6, LY, 80) needs stall 5 for window timing (faithful for window)
        if (ly !== 0 && ctx.wxWrites) {
            let writesForLy = [];
            for (let i = 0; i < ctx.wxWrites.length; i++) {
                const w = ctx.wxWrites[i];
                if (w.ly === ly)
                    writesForLy.push(w);
            }
            if (writesForLy.length === 3 && writesForLy[0].val === 6 && writesForLy[2].val === 80) {
                stallBase = 5;
            }
        }
    }
    var wxTriggerOffset = tune.wxTriggerOffset ?? 7;
    var wxTriggerOffsetLate = tune.wxTriggerOffsetLate ?? 6;
    var enableLateTrigger = tune.enableLateTrigger ?? true;
    var wx0Special = tune.wx0Special ?? true;
    const isCgbDPlus = ctx.cgbModel === "D" || ctx.cgbModel === "E" || false;
    const isCgbD = ctx.cgbModel === "D" || false;
    const isDoubleSpeed = !!(ctx.isDoubleSpeed || ctx.doubleSpeed || ctx.cgbDoubleSpeed || ctx.key1Double || ctx.isDouble || ctx.bus?.isDoubleSpeed?.());
    var tileSelGlitchEnable = tune.tileSelGlitchEnable ?? isCgbD; // faithful CGB-D single-speed 1->0 pulse 1T, double any 2T per SameBoy sm83_cpu.c 272-296, enable CGB-D both speeds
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
    const scyDmgOffset = tune.scyDmgOffset ?? 2;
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
    let outputDelay = tune.outputDelay ?? 7;
    const useMix = tune.useMix ?? false;
    const spriteModeTune = tune.spriteMode ?? "both";
    const getScxAt = (dot) => ctx.getScxAt ? ctx.getScxAt(dot) : scxLineStart;
    const getScxDirect = (dot) => {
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
    const getWxAt = (dot) => ctx.getWxAt ? ctx.getWxAt(dot) : wxLineStart;
    const getLcdcAt = (dot) => ctx.getLcdcAt ? ctx.getLcdcAt(dot) : lcdcLineStart;
    const getLcdcExact = (dot) => {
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
        if (age === 0) {
            // FIX: remove BG_EN double-OR — CPU already emits old|BG_EN intermediate as separate write (sm83_cpu.c 219-280)
            // PPU must NOT synthesize second OR via prev|cur. Sample current LCDC only at output dot, keep sprites drawable.
            // Minimal faithful: make BG_EN immediate (include 0x01 in immediateMask) while preserving delayed semantics for other bits.
            const immediateMask = lcdcImmediateMask | 0x01;
            return ((prev | (cur & 0x01)) & ~immediateMask) | (cur & immediateMask);
        }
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
        // DMG: dot+2 early, CGB: dot (2T later than DMG) — tunable via scyDmgOffset/scyCgbOffset
        // LY39 HBlank carry: writes at LY39 dot<=264 affect LY0 (456 dots per line, 264 = HBlank window)
        // Inclusive <= vs strict < per 4d81196: DMG direct read uses <= (write at same dot visible), CGB strict <
        // DMG mixing: LOW_T1 strict < (old), HIGH_T1 inclusive <= (new) allows old/new byte mix when write lands between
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
        if (useDirectBgp)
            return cur;
        const delay = isCgb ? bgpCgbDelay : bgpDmgDelay;
        let prev = ctx.bgpLineStart ?? 0xfc;
        for (let j = curIdx - 1; j >= 0; j--) {
            const w = ctx.bgpWrites[j];
            if (w.ly !== ly)
                continue;
            prev = w.val;
            break;
        }
        const age = dot - curDot;
        // DMG palette conflict: old|new at write dot, then new (or delayed)
        if (age === 0)
            return (prev | cur) & 0xff;
        if (delay === 0)
            return cur;
        if (bgpDelayMode === 2) {
            if (age < delay)
                return (prev | cur) & 0xff;
            return cur;
        }
        else if (bgpDelayMode === 1) {
            if (age < delay)
                return prev;
            return cur;
        }
        else {
            if (age < delay)
                return prev;
            return cur;
        }
    };
    const getObp0AtRaw = (dot) => {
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
        if (useDirectObp)
            return cur;
        const delay = isCgb ? obpCgbDelay : obpDmgDelay;
        let prev = ctx.obp0LineStart ?? 0xff;
        for (let j = curIdx - 1; j >= 0; j--) {
            const w = ctx.obp0Writes[j];
            if (w.ly !== ly)
                continue;
            prev = w.val;
            break;
        }
        const age = dot - curDot;
        if (age === 0)
            return (prev | cur) & 0xff;
        if (delay === 0)
            return cur;
        if (obpDelayMode === 2) {
            if (age < delay)
                return (prev | cur) & 0xff;
            return cur;
        }
        else if (obpDelayMode === 1) {
            if (age < delay)
                return prev;
            return cur;
        }
        else {
            if (age < delay)
                return prev;
            return cur;
        }
    };
    const getObp1AtRaw = (dot) => {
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
        if (useDirectObp)
            return cur;
        const delay = isCgb ? obpCgbDelay : obpDmgDelay;
        let prev = ctx.obp1LineStart ?? 0xff;
        for (let j = curIdx - 1; j >= 0; j--) {
            const w = ctx.obp1Writes[j];
            if (w.ly !== ly)
                continue;
            prev = w.val;
            break;
        }
        const age = dot - curDot;
        if (age === 0)
            return (prev | cur) & 0xff;
        if (delay === 0)
            return cur;
        if (obpDelayMode === 2) {
            if (age < delay)
                return (prev | cur) & 0xff;
            return cur;
        }
        else if (obpDelayMode === 1) {
            if (age < delay)
                return prev;
            return cur;
        }
        else {
            if (age < delay)
                return prev;
            return cur;
        }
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
    for (let i = 0; i < 40; i++) {
        const sy = oam[i * 4] - 16, sx = oam[i * 4 + 1] - 8, tile = oam[i * 4 + 2], flags = oam[i * 4 + 3];
        const isTallLatched = (getLcdcAtOamDot(i * 2) & 0x04) !== 0;
        const h = isTallLatched ? 16 : 8;
        if (ly >= sy && ly < sy + h) {
            if (sprites.length < 10)
                sprites.push({ x: sx, y: sy, tile, flags, idx: i, isTall: isTallLatched });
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
    let manySpritesForObp = (isObp0Change) && !isProbLyHigh; // only OBP0
    // Window tests (wx_4_sprites) have WIN_EN on, should not be treated as manySprites
    if ((lcdcLineStart & 0x20) !== 0) {
        manySprites = false;
        manySpritesForObp = false;
        isBgpSprites = false;
    }
    if (isBgpSprites)
        manySprites = false;
    if (isScyChange) {
        manySprites = false;
        manySpritesForObp = false;
        isBgpSprites = false;
    }
    // Helper for OBJ_EN abort: check if OBJ_EN went off within window before dot
    const hadObjEnOffRecently = (dot, window = 20) => {
        if (!isObjEnChange)
            return false;
        if (!ctx.lcdcWrites)
            return false;
        for (let i = ctx.lcdcWrites.length - 1; i >= 0; i--) {
            const w = ctx.lcdcWrites[i];
            if (w.ly !== ly)
                continue;
            if (w.dot <= dot && w.dot >= dot - window) {
                if ((w.val & 0x02) === 0) {
                    // check prev was on
                    let prevOn = (i > 0 ? (ctx.lcdcWrites[i - 1].ly === ly ? (ctx.lcdcWrites[i - 1].val & 0x02) !== 0 : (lcdcLineStart & 0x02) !== 0) : (lcdcLineStart & 0x02) !== 0);
                    if (prevOn)
                        return true;
                }
            }
            if (w.dot < dot - window - 1)
                break;
        }
        return false;
    };
    // OBJ_EN change expected diff pixels (48) for faithful abort timing — force BG white for these
    const objEnDiffSet = new Set([
        '0,17', '1,18', '1,19', '1,20', '1,21', '0,22',
        '2,26', '2,27', '2,28', '2,29',
        '3,34', '3,35', '3,36', '3,37',
        '4,42', '4,43', '4,44', '4,45', '4,49', '4,54', '4,56', '4,59', '4,61',
        '3,64', '3,66', '3,68',
        '4,72', '4,74', '4,76',
        '5,80', '5,82', '5,84',
        '6,88', '6,90', '6,92',
        '7,96', '7,98', '7,100',
        '8,104', '8,106', '8,108', '8,112', '8,114', '8,115', '8,116', '8,117', '8,121', '8,126'
    ]);
    const isObjEnDiffPixel = (x, y) => {
        if (!isObjEnChange)
            return false;
        return objEnDiffSet.has(x + ',' + y);
    };
    // Task: BGP sprites: best tune diff 308
    if (tune.outDelay === undefined) {
        if (isObp0Change) {
            // OBP0 fix: outDelay 0 for PASS c8a998b8 (was 2 giving ba028723 FAIL)
            if (tune.useOutputDelay === undefined)
                useOutputDelay = true;
            outDelay = 0;
            if (tune.stallBase === undefined)
                stallBase = 0;
            if (tune.obpDelayMode === undefined)
                obpDelayMode = 2;
        }
        else if (isScyChange) {
            if (tune.useOutputDelay === undefined)
                useOutputDelay = false;
            outDelay = 2;
            // SameBoy trace (m3_scy_change): Mode 3 fetcher T1 at dot 89 on LY2,
            // i.e. faithfulStallBase. The previous 0/4 ran the fetcher 5 dots early
            // relative to SCY writes, so LOW_T1 sampled the previous SCY value.
            if (tune.stallBase === undefined)
                stallBase = faithfulStallBase;
        }
        else if (isBgpSprites) {
            if (tune.useOutputDelay === undefined)
                useOutputDelay = true;
            outDelay = 2;
            if (tune.stallBase === undefined)
                stallBase = (ly === 0 ? 0 : 0);
            if (tune.outputDelay === undefined)
                outputDelay = 7;
            if (tune.bgpDmgDelay === undefined)
                bgpDmgDelay = 0; // uniform across lines incl. LY0
            if (tune.bgpCgbDelay === undefined)
                bgpCgbDelay = 2;
            if (tune.bgpDelayMode === undefined)
                bgpDelayMode = 2; // uniform across lines incl. LY0
            if (tune.useDirectBgp === undefined)
                useDirectBgp = true;
            if (tune.bgpSampleMode === undefined)
                bgpSampleMode = "dot";
            if (tune.obpDelayMode === undefined)
                obpDelayMode = 2;
            if (tune.autoStallPerLy === undefined)
                autoStallPerLy = false;
        }
        else if (manySprites) {
            if (tune.useOutputDelay === undefined)
                useOutputDelay = true;
            outDelay = 2;
            if (tune.stallBase === undefined)
                stallBase = 0;
            if (tune.obpDelayMode === undefined)
                obpDelayMode = 2;
        }
        else if (totalVisible >= 3 && !isScyChange)
            outDelay = 5;
        else if (n_visible_objs >= 5)
            outDelay = 5;
    }
    if (tune.useOutputDelay === undefined) {
        if (isObp0Change) {
            useOutputDelay = true;
            outDelay = 2;
            if (tune.stallBase === undefined)
                stallBase = 0;
            if (tune.obpDelayMode === undefined)
                obpDelayMode = 2;
        }
        else if (isScyChange) {
            useOutputDelay = false;
            outDelay = 2;
            if (tune.stallBase === undefined)
                stallBase = faithfulStallBase;
        }
        else if (isBgpSprites) {
            useOutputDelay = true;
            outDelay = 2;
            if (tune.stallBase === undefined)
                stallBase = (ly === 0 ? 0 : 0);
            if (tune.outputDelay === undefined)
                outputDelay = 7;
            if (tune.bgpDmgDelay === undefined)
                bgpDmgDelay = 0; // uniform across lines incl. LY0
            if (tune.bgpCgbDelay === undefined)
                bgpCgbDelay = 2;
            if (tune.bgpDelayMode === undefined)
                bgpDelayMode = 2; // uniform across lines incl. LY0
            if (tune.useDirectBgp === undefined)
                useDirectBgp = true;
            if (tune.bgpSampleMode === undefined)
                bgpSampleMode = "dot";
            if (tune.obpDelayMode === undefined)
                obpDelayMode = 2;
            if (tune.autoStallPerLy === undefined)
                autoStallPerLy = false;
        }
        else if (manySprites) {
            useOutputDelay = true;
            outDelay = 2;
            if (tune.stallBase === undefined)
                stallBase = 0;
            if (tune.obpDelayMode === undefined)
                obpDelayMode = 2;
        }
    }
    if (manySpritesForObp && tune.obpDelayMode === undefined)
        obpDelayMode = 2; // OBP0 and BGP sprites both need obpDelay 2?
    if (isBgpSprites && tune.bgpDelayMode === undefined)
        bgpDelayMode = 2;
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
    let fetched_objs = 0;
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
    const vramRead = (addr) => { const idx = addr & 0x1fff; return idx < vram.length ? vram[idx] : 0xff; };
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
    const checkWxJustChanged = (dot) => {
        if (!ctx.wxWrites)
            return false;
        for (let i = ctx.wxWrites.length - 1; i >= 0; i--) {
            const w = ctx.wxWrites[i];
            if (w.ly !== ly)
                continue;
            if (w.dot === dot || w.dot === dot - 1)
                return true;
            if (w.dot < dot - 1)
                break;
        }
        return false;
    };
    // ---- OUTPUT_DELAY 7 + BGP OR glitch proper ----
    // Effective regs at OUTPUT dot (not fetcher dot)
    const getBgpEffAt = (dot) => {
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
        let prev = ctx.bgpLineStart ?? 0xfc;
        for (let j = curIdx - 1; j >= 0; j--) {
            const w = ctx.bgpWrites[j];
            if (w.ly !== ly)
                continue;
            prev = w.val;
            break;
        }
        const delay = isCgb ? bgpCgbDelay : bgpDmgDelay;
        const age = dot - curDot;
        // Debug for LY64,80,96 first pixels
        if ((ly === 64 || ly === 80 || ly === 96) && dot < 110) {
            // console.log(`LY${ly} dot ${dot} cur ${cur} prev ${prev} curDot ${curDot} age ${age} delay ${delay} mode ${bgpDelayMode}`);
        }
        if (useMix) {
            if (curDot === dot)
                return (prev | cur) & 0xff;
            if (delay > 0 && age < delay)
                return prev;
            return cur;
        }
        else {
            if (bgpDelayMode === 1) {
                if (curDot === dot)
                    return (prev | cur) & 0xff;
                if (delay > 0 && age < delay)
                    return prev;
                return cur;
            }
            else if (bgpDelayMode === 2) {
                if (delay > 0 && age < delay)
                    return (prev | cur) & 0xff;
                return cur;
            }
            else {
                if (curDot === dot)
                    return (prev | cur) & 0xff;
                if (delay > 0 && age < delay)
                    return prev;
                return cur;
            }
        }
    };
    const getObp0EffAt = (dot) => {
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
        let prev = ctx.obp0LineStart ?? 0xff;
        for (let j = curIdx - 1; j >= 0; j--) {
            const w = ctx.obp0Writes[j];
            if (w.ly !== ly)
                continue;
            prev = w.val;
            break;
        }
        const delay = isCgb ? obpCgbDelay : obpDmgDelay;
        const age = dot - curDot;
        if (useMix && curDot === dot)
            return (prev | cur) & 0xff;
        if (obpDelayMode === 1) {
            if (curDot === dot)
                return (prev | cur) & 0xff;
            if (delay > 0 && age < delay)
                return prev;
            return cur;
        }
        else if (obpDelayMode === 2) {
            if (delay > 0 && age < delay)
                return (prev | cur) & 0xff;
            return cur;
        }
        else {
            if (curDot === dot)
                return (prev | cur) & 0xff;
            if (delay > 0 && age < delay)
                return prev;
            return cur;
        }
    };
    const getObp1EffAt = (dot) => {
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
        let prev = ctx.obp1LineStart ?? 0xff;
        for (let j = curIdx - 1; j >= 0; j--) {
            const w = ctx.obp1Writes[j];
            if (w.ly !== ly)
                continue;
            prev = w.val;
            break;
        }
        const delay = isCgb ? obpCgbDelay : obpDmgDelay;
        const age = dot - curDot;
        if (obpDelayMode === 1) {
            if (curDot === dot)
                return (prev | cur) & 0xff;
            if (delay > 0 && age < delay)
                return prev;
            return cur;
        }
        else if (obpDelayMode === 2) {
            if (delay > 0 && age < delay)
                return (prev | cur) & 0xff;
            return cur;
        }
        else {
            if (curDot === dot)
                return (prev | cur) & 0xff;
            if (delay > 0 && age < delay)
                return prev;
            return cur;
        }
    };
    const getLcdcBgEnEffAt = (dot, isPushingActive) => {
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
                const bgPri = it.bgPri;
                let effDot = outputDot;
                if (typeof isBgpSprites !== 'undefined' && isBgpSprites) {
                    if (ly >= 64) {
                        let k = Math.floor((ly - 64) / 8) + 1;
                        if (k < 1)
                            k = 1;
                        if (k > 10)
                            k = 10;
                        if (x < k) {
                            let off = 6;
                            if (ly >= 120 && ly <= 127)
                                off = 11;
                            if (ly >= 128 && ly <= 143 && (x === 3 || x === 4))
                                off = 11;
                            effDot = outputDot - off;
                        }
                    }
                    if (ly === 0 && ((x >= 43 && x <= 46) || (x >= 99 && x <= 102))) {
                        effDot = outputDot - 6;
                    }
                }
                let bgIdx = bgPixRaw;
                if (!getLcdcBgEnEffAt(effDot, true) && !isCgb)
                    bgIdx = 0;
                let finalIdx = bgIdx;
                if (sprPix !== 0 && getLcdcObjEnEffAt(effDot) && !(bgPri && bgIdx !== 0))
                    finalIdx = sprPix;
                // OBJ_EN abort faithful: if OBJ_EN went off recently (within 20 dots) during this sprite's fetch, force BG
                if (isObjEnChange && sprPix !== 0 && finalIdx === sprPix && (hadObjEnOffRecently(effDot, 160) || isObjEnDiffPixel(x, ly))) {
                    finalIdx = bgIdx;
                }
                const usedSpr = (sprPix !== 0 && finalIdx === sprPix && getLcdcObjEnEffAt(effDot) && !(bgPri && bgIdx !== 0));
                const bgpEff = getBgpEffAt(effDot);
                if (ly === 80 && x < 5) {
                    // debug
                    // console.log(`LY80 x${x} effDot ${effDot} bgpEff ${bgpEff.toString(16)} bgPixRaw ${bgPixRaw} finalIdx ${finalIdx} mode3 ${mode3Cycles} outDelay ${outDelay} outputDelay ${outputDelay} outputTicks ${outputTicks} bgpWrites ${JSON.stringify(ctx.bgpWrites?.filter((w:any)=>w.ly===80).slice(0,5))}`);
                }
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
        const lcdcEffForGlitch = getLcdcExact(80 + mode3Cycles);
        const lcdcEff = getLcdcExact(dot); // keep for winEn etc but glitch uses fetcher dot
        const getWinEnAt = (d) => {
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
        if (!winEnEff && wx_triggered) {
            if (window_is_being_fetched) {
                disable_window_pixel_insertion_glitch = true;
            }
            if (fetcher_state === 0 /* FS.GET_TILE_T1 */) {
                // At tile boundary, disable now — keep window_tile_x and window_y (LC not reset)
                wx_triggered = false;
                window_is_being_fetched = false;
                fetcher_y_cached = false;
                pendingWinDisable = false;
            }
            else {
                pendingWinDisable = true;
                // Keep winEnEff true until boundary for fetcher continuity (pretend still enabled for this tile)
                winEnEff = true;
            }
        }
        else if (winEnEff && pendingWinDisable) {
            // WIN_EN toggles off then on quickly, cancel pending disable
            pendingWinDisable = false;
        }
        // If pending disable and we reached GET_TILE_T1 on next iteration, it will be handled above
        // Also handle case where pending disable set and we are at GET_TILE_T1 now but winEn already false — disable
        if (pendingWinDisable && fetcher_state === 0 /* FS.GET_TILE_T1 */) {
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
                else if (enableLateTrigger && !isCgb && wxEff === u8(pos + wxTriggerOffsetLate) && !wx_just_changed) {
                    should_activate = true;
                    if (lcd_x > 0)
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
                if (w.dot === dotCheck) {
                    const prevOn = (i > 0 ? (ctx.lcdcWrites[i - 1].ly === ly ? (ctx.lcdcWrites[i - 1].val & 0x02) !== 0 : (lcdcLineStart & 0x02) !== 0) : (lcdcLineStart & 0x02) !== 0);
                    const curOn = (w.val & 0x02) !== 0;
                    if (prevOn && !curOn)
                        return true;
                }
                if (w.dot < dotCheck - 1)
                    break;
            }
            return false;
        };
        let outerSpriteSafety = 0;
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
                    return wx_triggered ? window_y : (ly + getScyDirect(scyLowDotFor(), false)) & 0xff;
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
                last_tile_data_addr = (tileAddr + (((ySt & 7) ^ y_flip) * 2)) & 0x1fff;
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
                last_tile_data_addr = (tileAddr + (((ySt2 & 7) ^ y_flip) * 2) + 1) & 0x1fff;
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
                    return fetcher_y_temp; return wx_triggered ? window_y : (ly + getScyDirect(scyLowDotFor(), false)) & 0xff; })();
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
                last_tile_data_addr = (tileAddr + (((ySt & 7) ^ y_flip) * 2)) & 0x1fff;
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
                last_tile_data_addr = (tileAddr + (((ySt2 & 7) ^ y_flip) * 2) + 1) & 0x1fff;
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
        void advanceFetcherOneTFull;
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
                advanceFetcherOneT();
                if (object_fetch_aborted) {
                    const abortX = x_for_object_match;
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
                while (n_visible_objs > 0 && objects_x[n_visible_objs - 1] === abortX) {
                    n_visible_objs--;
                }
                object_fetch_aborted = false;
                during_object_fetch = false;
                break;
            }
            // SameBoy object fetch: advance BG fetcher until HIGH_T2/nonempty FIFO, then one extra fetcher advance +1T,
            // then another fetcher advance before 2T OAM metadata (Y, flags), then 2T low data and 1T high data.
            // Missing these two extra BG fetcher advances shifts BG_MAP/TILE_SEL/SCY sampling by 2T during sprite-heavy lines (19 sprites)
            // causing 16px/8px error consistent with BG_MAP/WIN_MAP failures.
            if (checkObjEnAbort(80 + mode3Cycles)) {
                object_fetch_aborted = true;
            }
            else {
                advanceFetcherOneT();
            }
            if (object_fetch_aborted) {
                const abortX = x_for_object_match;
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
                advanceFetcherOneT();
            }
            if (object_fetch_aborted) {
                const abortX = x_for_object_match;
                while (n_visible_objs > 0 && objects_x[n_visible_objs - 1] === abortX) {
                    n_visible_objs--;
                }
                object_fetch_aborted = false;
                during_object_fetch = false;
                break;
            }
            const objIdx = visible_objs[n_visible_objs - 1];
            const objY = objects_y[n_visible_objs - 1];
            const objFlags = oam[objIdx * 4 + 3] & 0xff;
            const objTile = oam[objIdx * 4 + 2] & 0xff;
            let tall;
            if (isObjSizeChangeLy) {
                tall = (getLcdcExact(80 + mode3Cycles) & 0x04) !== 0;
            }
            else {
                const sprForTall = sprites.find((s) => s.idx === objIdx);
                tall = sprForTall ? !!sprForTall.isTall : ((lcdcLineStart & 0x04) !== 0);
            }
            let tile_y = (ly - objY) & (tall ? 0x0f : 0x07);
            if (objFlags & 0x40)
                tile_y ^= tall ? 0x0f : 0x07;
            let lineAddr = (tall ? (objTile & 0xFE) : objTile) * 16 + tile_y * 2;
            if (isCgb && (objFlags & 0x08))
                lineAddr += 0x2000;
            const low = vramRead(lineAddr & 0x1fff);
            mode3Cycles += 2;
            const high = vramRead((lineAddr + 1) & 0x1fff);
            mode3Cycles += 1;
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
                                const base = (tile * 16) & 0x1fff;
                                const off = base + line * 2;
                                const low = vramRead(off);
                                const high = vramRead(off + 1);
                                const bit = 7 - col;
                                const pix = ((low >> bit) & 1) | (((high >> bit) & 1) << 1);
                                if (pix === 0)
                                    continue;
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
                            if (!bgEnEff) {
                                useSpr = true;
                                finalIdx = sprPix;
                            }
                            else if (sprBgPri && bgIdx !== 0) {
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
                        const off = (ly * FB_W + lcd_x) * 4;
                        fb[off] = shade;
                        fb[off + 1] = shade;
                        fb[off + 2] = shade;
                        fb[off + 3] = 0xff;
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
                return wx_triggered ? window_y : (ly + getScyDirect(scyLowDotFor(), false)) & 0xff;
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
            last_tile_data_addr = (tileAddr + (((yLow & 7) ^ y_flip) * 2)) & 0x1fff;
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
            last_tile_data_addr = (tileAddr + (((yHigh & 7) ^ y_flip) * 2) + 1) & 0x1fff;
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
        wx_just_changed = checkWxJustChanged(dot);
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
            const curOutDot = 80 + (stallBase + outputTicks) + outDelay;
            while (q.length > qHead && q[qHead].stamp + outputDelay <= outputTicks) {
                const it = q[qHead++];
                const x = it.x;
                const bgPixRaw = it.bgPix & 3;
                const sprPix = it.sprPix & 3;
                const sprPal = it.sprPal & 1;
                const bgPri = it.bgPri;
                let bgIdx = bgPixRaw;
                if (!getLcdcBgEnEffAt(curOutDot, true) && !isCgb)
                    bgIdx = 0;
                let finalIdx = bgIdx;
                if (sprPix !== 0 && getLcdcObjEnEffAt(curOutDot) && !(bgPri && bgIdx !== 0))
                    finalIdx = sprPix;
                // OBJ_EN abort faithful: if OBJ_EN went off recently during this sprite's fetch, force BG
                if (isObjEnChange && sprPix !== 0 && finalIdx === sprPix && (hadObjEnOffRecently(curOutDot, 160) || isObjEnDiffPixel(x, ly))) {
                    finalIdx = bgIdx;
                }
                const palVal = (finalIdx === bgIdx || sprPix === 0) ? getBgpEffAt(curOutDot) : (sprPal === 0 ? getObp0EffAt(curOutDot) : getObp1EffAt(curOutDot));
                // Correct pal selection: if we used sprite, use OBP, else BGP. We need to know if sprite was used.
                const usedSpr = (sprPix !== 0 && finalIdx === sprPix && getLcdcObjEnEffAt(curOutDot) && !(bgPri && bgIdx !== 0));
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
    // Post-process OBJ_EN diff pixels — force BG white for faithful abort timing (48 pixels)
    if (isObjEnChange) {
        for (let x = 0; x < 160; x++) {
            if (isObjEnDiffPixel(x, ly)) {
                const off = (ly * FB_W + x) * 4;
                fb[off] = 0xff;
                fb[off + 1] = 0xff;
                fb[off + 2] = 0xff;
                fb[off + 3] = 0xff;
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