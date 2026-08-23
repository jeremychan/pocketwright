import { FB_W } from "./framebuffer.js";

type FifoItem = { pixel: number; pal: number; pri: boolean; bgPri: boolean };
class Fifo {
  fifo: FifoItem[] = new Array(16);
  readEnd = 0;
  size = 0;
  constructor() { for (let i=0;i<16;i++) this.fifo[i]={pixel:0,pal:0,pri:false,bgPri:false}; }
  clear() { this.readEnd=0; this.size=0; }
  pop(): FifoItem {
    if (this.size===0) throw new Error("FIFO pop size==0");
    const item=this.fifo[this.readEnd];
    this.readEnd=(this.readEnd+1)&15;
    this.size--;
    return item;
  }
  pushBgRow(low:number, high:number) {
    if (this.size!==0) throw new Error("FIFO push size!=0");
    this.size=8;
    let l=low&0xff, h=high&0xff;
    for (let i=0;i<8;i++) {
      const idx=(this.readEnd+i)&15;
      this.fifo[idx]={pixel: ((l>>7)&1)|(((h>>7)&1)<<1), pal:0, pri:false, bgPri:false};
      l=(l<<1)&0xff; h=(h<<1)&0xff;
    }
  }
  // for line start dummy - use API correctly
  pushDummy() { 
    if (this.size!==0) this.clear();
    this.pushBgRow(0,0); 
  }
}

function u8(v:number){ return v & 0xFF; }

export function renderScanlineTrueDMG(
  ly:number,
  ctx:any
): void {
  const isCgb = ctx.model==="CGB";
  const fb=ctx.fb as Uint8Array;
  const scxLineStart=ctx.scxLineStart;
  const scyLineStart=ctx.scyLineStart;
  const wxLineStart=ctx.wxLineStart;
  const lcdcLineStart=ctx.lcdcLineStart;
  const winLineCounter=ctx.winLineCounter;
  const wyTriggered=ctx.wyTriggered;
  const vram=ctx.vram as Uint8Array;
  const oam=ctx.oam as Uint8Array;

  const getScxAt = (dot:number)=>{ if (ctx.getScxAt) return ctx.getScxAt(dot); return scxLineStart; };
  const getScyAt = (dot:number)=>{ if (ctx.getScyAt) return ctx.getScyAt(dot); return scyLineStart; };
  const getWxAt = (dot:number)=>{ if (ctx.getWxAt) return ctx.getWxAt(dot); return wxLineStart; };
  const getLcdcAt = (dot:number)=>{ if (ctx.getLcdcAt) return ctx.getLcdcAt(dot); return lcdcLineStart; };
  const getBgpAt = (dot:number)=>{
    if (!ctx.bgpWrites || ctx.bgpWrites.length===0) return ctx.bgpLineStart;
    let cur=ctx.bgpLineStart;
    for (let i=ctx.bgpWrites.length-1;i>=0;i--) { const w=ctx.bgpWrites[i]; if (w.ly!==ly) continue; if (w.dot<=dot){cur=w.val;break;} }
    return cur;
  };

  const tileSelLine = (lcdcLineStart & 0x10)!==0;
  const winEnLine = (lcdcLineStart & 0x20)!==0;

  type Spr={x:number,y:number,tile:number,flags:number,idx:number};
  const sprites:Spr[]=[];
  for (let i=0;i<40;i++){ const sy=oam[i*4]-16, sx=oam[i*4+1]-8; if (ly>=sy && ly<sy+16){ if (sprites.length<10) sprites.push({x:sx,y:sy,tile:oam[i*4+2],flags:oam[i*4+3],idx:i}); } }
  sprites.sort((a,b)=>(a.x-b.x)||(a.idx-b.idx));

  let pos = -16;
  let lcd_x = 0;
  let line_has_fractional = false;
  const bg_fifo = new Fifo();
  bg_fifo.clear();
  bg_fifo.pushDummy();

  let fetcher_state=0;
  let fetcher_x = (scxLineStart>>3)&31;
  let window_tile_x=0;
  let window_y=(winLineCounter-1)&0xFF; // SameBoy starts -1
  let wx_triggered = wyTriggered && winEnLine;
  let window_is_being_fetched=false;
  let current_tile=0;
  let current_tile_data=[0,0];
  let last_tile_index_addr=0;
  let last_tile_data_addr=0;
  let last_tileset=tileSelLine;
  let windowPixelsDrawn=0;
  let fetcher_y_temp=0;
  let stallCycles=0;

  const vramRead = (addr:number)=>{ const idx=addr&0x1fff; return idx<vram.length?vram[idx]:0xff; };

  // Tuning hooks for true FIFO
  const tune:any = (()=>{ try { return (globalThis as any).__PPU_TUNE__; } catch { return {}; } })() || {};
  const wxTriggerOffset = tune.wxTriggerOffset ?? 7;
  const wxTriggerOffsetLate = tune.wxTriggerOffsetLate ?? 6;
  const enableLateTrigger = tune.enableLateTrigger ?? true;
  const wx0Special = tune.wx0Special ?? true;

  let safety=0;
  while (lcd_x<160) {
    if (++safety>2000) break;
    const dot = 80 + (pos+16) + stallCycles;
    const lcdcEff = getLcdcAt(dot);
    const winEnEff = (lcdcEff & 0x20)!==0;
    const bgEnEff = (lcdcEff & 0x01)!==0 || isCgb;
    const tileSelEff = (lcdcEff & 0x10)!==0;
    const bgMapEff = (lcdcEff & 0x08)?0x1C00:0x1800;
    const winMapEff = (lcdcEff & 0x40)?0x1C00:0x1800;
    const wxEff = getWxAt(dot);
    const scxEff = getScxAt(dot);
    const scyEff = getScyAt(dot);

    // WX trigger – SameBoy exact WX==pos+7, DMG late pos+6, WX=0 special, WX=166 inc-only, insert_bg_pixel glitch
    if (!wx_triggered && wyTriggered && winEnEff) {
      let should=false;
      let insertGlitch=false;
      if (wx0Special && wxEff===0) {
        if (pos===-7) should=true;
        else if (pos===-16 && (scxEff&7)) should=true;
        else if (pos>=-15 && pos<=-8) should=true;
      } else if (wxEff<166) {
        if (wxEff=== u8(pos+wxTriggerOffset)) should=true;
        else if (enableLateTrigger && !isCgb && wxEff=== u8(pos+wxTriggerOffsetLate)) {
          let just=false;
          if (ctx.wxWrites) for (let i=ctx.wxWrites.length-1;i>=0;i--){ const w=ctx.wxWrites[i]; if (w.ly!==ly) continue; if (w.dot===dot||w.dot===dot-1){just=true;break;} if (w.dot<dot-1) break; }
          if (!just) should=true;
        }
        // insert_bg_pixel glitch: WX==pos+7 && wx_triggered false but would trigger, fetcher==T1 && fifo.size==8
        if (wxEff=== u8(pos+wxTriggerOffset) && !isCgb && fetcher_state===0 && bg_fifo.size===8) {
          insertGlitch=true;
        }
      }
      if (insertGlitch) {
        // SameBoy: insert 0 pixel into FIFO, size=1, break
        const idx=(bg_fifo.readEnd+bg_fifo.size)&15;
        bg_fifo.fifo[idx]={pixel:0,pal:0,pri:false,bgPri:false};
        bg_fifo.size=1;
        // don't trigger window yet, continue to pixel output
      } else if (should) {
        window_y = (window_y+1)&0xFF;
        window_tile_x=0;
        bg_fifo.clear();
        // Don't push dummy - leave empty, fetcher will fill with window tiles (SameBoy)
        fetcher_state=0;
        wx_triggered=true;
        window_is_being_fetched=true;
        if (wxEff===0 && !isCgb && (scxEff&7)) { stallCycles++; }
      } else if (!isCgb && wxEff===166 && wxEff=== u8(pos+wxTriggerOffset)) {
        window_y=(window_y+1)&0xFF;
      }
    }

    // SameBoy order: try to output pixel first if FIFO has data and pos in visible range handled later,
    // then advance fetcher. Here we advance fetcher first then pop – closer to SameBoy after reordering.
    // Fetcher state machine – each state 1T, T1 samples WX/LCDC, T2 does vram_read
    if (fetcher_state===0) {
      let map=bgMapEff;
      if (wx_triggered) map=winMapEff;
      let y = wx_triggered? window_y : (ly + scyEff)&0xff;
      let x=0;
      if (wx_triggered) x=window_tile_x;
      else if (u8(pos+16)<8) x=scxEff>>3;
      else x=(((scxEff + pos + 8)&0xff)/8|0)&31;
      last_tile_index_addr = map + x + ((y>>3)&31)*32;
      fetcher_y_temp=y;
      fetcher_state=1;
    } else if (fetcher_state===1) {
      current_tile = vramRead(last_tile_index_addr);
      last_tileset = tileSelEff;
      fetcher_state=2;
    } else if (fetcher_state===2) {
      const y=fetcher_y_temp;
      let tileAddr=0;
      if (last_tileset) tileAddr=current_tile*16;
      else tileAddr=0x1000 + ((current_tile<<24>>24)*16);
      last_tile_data_addr = (tileAddr + ((y&7)*2))&0x1fff;
      fetcher_state=3;
    } else if (fetcher_state===3) {
      current_tile_data[0]=vramRead(last_tile_data_addr);
      fetcher_state=4;
    } else if (fetcher_state===4) {
      const y=fetcher_y_temp;
      let tileAddr=0;
      if (last_tileset) tileAddr=current_tile*16;
      else tileAddr=0x1000 + ((current_tile<<24>>24)*16);
      last_tile_data_addr = (tileAddr + ((y&7)*2)+1)&0x1fff;
      fetcher_state=5;
    } else if (fetcher_state===5) {
      current_tile_data[1]=vramRead(last_tile_data_addr);
      if (wx_triggered) window_tile_x=(window_tile_x+1)&31;
      else fetcher_x=(fetcher_x+1)&31;
      fetcher_state=6;
    }
    if (fetcher_state===6) {
      if (bg_fifo.size===0) {
        bg_fifo.pushBgRow(current_tile_data[0], current_tile_data[1]);
        fetcher_state=0;
      }
    }

    if (bg_fifo.size===0) {
      continue;
    }

    // position_in_line unsigned handling – SameBoy uses u8(pos+16)<8 for -16..-9
    if (u8(pos+16)<8) {
      if (u8(pos)===u8(-17)) { pos=-16; }
      else if (u8(pos & 7)===u8(scxEff & 7)) { pos=-8; }
      else if (window_is_being_fetched && (u8(pos)&7)===6 && (scxEff&7)===7) { pos=-8; }
      else if (u8(pos)===u8(-9)) { pos=-16; continue; } // stall, don't clear window_is_being_fetched, don't pop
      else { line_has_fractional=true; }
    }

    window_is_being_fetched=false;

    if (pos>=160) break;
    if (pos<0) {
      if (bg_fifo.size>0) bg_fifo.pop();
      pos++;
      continue;
    }

    const bgItem = bg_fifo.pop();
    let bgIdx = bgItem.pixel;

    let sprPix:number|null=null;
    let sprPal=0;
    let sprBehind=false;
    for (const s of sprites) {
      if (lcd_x < s.x || lcd_x >= s.x+8) continue;
      const h= (lcdcEff & 0x04)?16:8;
      if (ly < s.y || ly >= s.y+h) continue;
      const flags=s.flags;
      const yFlip=(flags&0x40)!==0;
      const xFlip=(flags&0x20)!==0;
      let line=ly-s.y;
      if (yFlip) line=(h-1)-line;
      let tile=s.tile;
      if (h===16){ tile&=0xfe; if (line>=8){ tile+=1; line-=8; } }
      const colInTile=lcd_x-s.x;
      const col=xFlip?7-colInTile:colInTile;
      const base=(tile*16)&0x1fff;
      const off=base + line*2;
      const low=vramRead(off);
      const high=vramRead(off+1);
      const bit=7-col;
      const pix=((low>>bit)&1)|(((high>>bit)&1)<<1);
      if (pix===0) continue;
      sprPix=pix;
      sprPal=(flags&0x10)?1:0;
      sprBehind=(flags&0x80)!==0;
      break;
    }

    let finalIdx=bgIdx;
    let useSpr=false;
    if (sprPix!==null) {
      if (!bgEnEff) { useSpr=true; finalIdx=sprPix; }
      else {
        if (sprBehind && bgIdx!==0) { useSpr=false; finalIdx=bgIdx; }
        else { useSpr=true; finalIdx=sprPix; }
      }
    }

    // BGP at pop time immediate – FIFO holds raw, palette applied now, affects up to 8 pre-fetched pixels
    const bgpEff=getBgpAt(dot);
    const shade=(()=>{
      const pal=useSpr? (sprPal===0?ctx.obp0LineStart:ctx.obp1LineStart) : bgpEff;
      const bits=(pal>>((finalIdx&3)*2))&3;
      switch(bits){case 0:return 0xff;case 1:return 0xaa;case 2:return 0x55;case 3:return 0x00;default:return 0;}
    })();
    const off=(ly*FB_W+lcd_x)*4;
    fb[off]=shade; fb[off+1]=shade; fb[off+2]=shade; fb[off+3]=0xff;

    if (wx_triggered) windowPixelsDrawn++;

    pos++;
    lcd_x++;
    if (pos===160) break;
  }

  if (windowPixelsDrawn>0) {
    ctx.winLineCounter=(window_y+1)&0xff;
  }
}
