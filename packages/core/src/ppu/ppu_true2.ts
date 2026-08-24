// ppu_true2.ts faithful SameBoy + coffee-gb OUTPUT_DELAY 7 + mix model
import { FB_W } from "./framebuffer.js";
const GB_FIFO_LENGTH=8;
type Item={pixel:number;pal:number;pri:boolean;bgPri:boolean;priority:number};
class Fifo{ fifo:Item[]=Array.from({length:8},()=>({pixel:0,pal:0,pri:false,bgPri:false,priority:0})); readEnd=0; size=0; clear(){this.readEnd=0;this.size=0;} size_(){return this.size;} pop():Item{if(this.size<=0)throw new Error("pop");const r=this.fifo[this.readEnd];this.readEnd=(this.readEnd+1)&7;this.size--;return r;} pushBgRow(low:number,high:number,pal=0,bgPri=false,flipX=false){if(this.size!==0)throw new Error("push size");this.size=8;let l=low&0xff,h=high&0xff;if(!flipX){for(let i=0;i<8;i++){this.fifo[i]={pixel:((l>>7)&1)|(((h>>7)&1)<<1),pal,pri:false,bgPri,priority:0};l=(l<<1)&0xff;h=(h<<1)&0xff;}}else{for(let i=0;i<8;i++){this.fifo[i]={pixel:(l&1)|((h&1)<<1),pal,pri:false,bgPri,priority:0};l>>=1;h>>=1;}}} pushDummy(){if(this.size!==0)this.clear();this.pushBgRow(0,0);} overlaySpriteRow(low:number,high:number,pal:number,bgPri:boolean,priority:number,flipX:boolean){while(this.size<GB_FIFO_LENGTH){const idx=(this.readEnd+this.size)&7;this.fifo[idx]={pixel:0,pal:0,pri:false,bgPri:false,priority:0};this.size++;}const xor=flipX?0:0x7;let l=low&0xff,h=high&0xff;for(let i=7;i>=0;i--){const pix=((l>>7)&1)|(((h>>7)&1)<<1);if(pix!==0){const ti=(this.readEnd+(i^xor))&7;const t=this.fifo[ti];if(t.pixel===0||t.priority>priority){t.pixel=pix;t.pal=pal;t.bgPri=bgPri;t.priority=priority;}}l=(l<<1)&0xff;h=(h<<1)&0xff;}} }
function u8(v:number){return v&0xFF;} function i8(v:number){return (v<<24)>>24;}
const enum FS{GET_TILE_T1=0,GET_TILE_T2=1,GET_TILE_DATA_LOW_T1=2,GET_TILE_DATA_LOW_T2=3,GET_TILE_DATA_HIGH_T1=4,GET_TILE_DATA_HIGH_T2=5,PUSH=6}
export function renderScanlineTrueDMG2(ly:number,ctx:any):void{
  const isCgb=ctx.model==="CGB"; const fb=ctx.fb as Uint8Array; const scxLineStart=ctx.scxLineStart??0; const scyLineStart=ctx.scyLineStart??0; const wxLineStart=ctx.wxLineStart??0; const lcdcLineStart=ctx.lcdcLineStart??0x91; const winLineCounter=ctx.winLineCounter??0xFF; const wyTriggered=ctx.wyTriggered??false; const vram=ctx.vram as Uint8Array; const oam=ctx.oam as Uint8Array;
  const tune:any=((globalThis as any).__PPU_TUNE__||{}); const outDelay=tune.outDelay??0; const bgpDmgDelay=tune.bgpDmgDelay??0; const bgpSampleMode=tune.bgpSampleMode??"outDot"; const bgpDelayMode=tune.bgpDelayMode??0; const stallBase=tune.stallBase??0; const wxTriggerOffset=tune.wxTriggerOffset??7; const wxTriggerOffsetLate=tune.wxTriggerOffsetLate??6; const enableLateTrigger=tune.enableLateTrigger??true; const wx0Special=tune.wx0Special??true; const tileSelGlitchEnable=tune.tileSelGlitchEnable??true; const cgbWxGlitchEnable=tune.cgbWxGlitchEnable??true; const fetcherYCacheEnable=tune.fetcherYCacheEnable??isCgb; const bgpImmediate=tune.bgpImmediate??false; const useDirectBgp=tune.useDirectBgp??false; const fwT2=tune.fetcherWaitT2??1; const fwLow=tune.fetcherWaitLow??1; const fwHigh=tune.fetcherWaitHigh??1;
  const useOutputDelay=tune.useOutputDelay??true; const outputDelay=tune.outputDelay??7; const useMix=tune.useMix??true;
  const getScxAt=(dot:number)=>ctx.getScxAt?ctx.getScxAt(dot):scxLineStart; const getScyAt=(dot:number)=>ctx.getScyAt?ctx.getScyAt(dot):scyLineStart; const getWxAt=(dot:number)=>ctx.getWxAt?ctx.getWxAt(dot):wxLineStart; const getLcdcAt=(dot:number)=>ctx.getLcdcAt?ctx.getLcdcAt(dot):lcdcLineStart;
  const getBgpAtRaw=(dot:number)=>{ if(!ctx.bgpWrites||ctx.bgpWrites.length===0) return ctx.bgpLineStart??0xfc; let cur=ctx.bgpLineStart??0xfc, curDot=-9999, curIdx=-1; for(let i=ctx.bgpWrites.length-1;i>=0;i--){const w=ctx.bgpWrites[i]; if(w.ly!==ly) continue; if(w.dot<=dot){cur=w.val;curDot=w.dot;curIdx=i;break;}} if(curIdx===-1) return ctx.bgpLineStart??0xfc; const delay=isCgb?(tune.bgpCgbDelay??2):bgpDmgDelay; if(delay===0||useDirectBgp) return cur; let prev=ctx.bgpLineStart??0xfc; for(let j=curIdx-1;j>=0;j--){const w=ctx.bgpWrites[j]; if(w.ly!==ly) continue; prev=w.val; break;} const age=dot-curDot; if(bgpDelayMode===2){ if(age<delay) return (prev|cur)&0xff; return cur; } else if(bgpDelayMode===1){ if(age===0) return (prev|cur)&0xff; if(age<delay) return prev; return cur; } else { if(age<delay) return prev; return cur; } };
  const getBgpAtSample=(dot:number,mode3Cycles:number,scxEff?:number,x?:number)=>{ if(useDirectBgp||bgpImmediate) return getBgpAtRaw(dot); let sd=dot; if(bgpSampleMode==="outDot") sd=dot; else if(bgpSampleMode==="dot+1") sd=dot+1; else if(bgpSampleMode==="dot+2") sd=dot+2; else if(bgpSampleMode==="dot+3") sd=dot+3; else if(bgpSampleMode==="dot+4") sd=dot+4; else if(bgpSampleMode==="dot+8") sd=dot+8; else if(bgpSampleMode==="outDot-4") sd=dot-4; else if(bgpSampleMode==="push") sd=80+mode3Cycles; else if(bgpSampleMode==="dot-4") sd=dot-4; else if(bgpSampleMode==="dot-2") sd=dot-2; else if(bgpSampleMode==="scx"){const scx=scxEff??scxLineStart;const xx=x??0;sd=80+xx+(scx&7);} else if(bgpSampleMode==="dot") sd=dot; else sd=dot+4; return getBgpAtRaw(sd); };
  type Spr={x:number;y:number;tile:number;flags:number;idx:number}; const sprites:Spr[]=[]; for(let i=0;i<40;i++){const sy=oam[i*4]-16,sx=oam[i*4+1]-8,tile=oam[i*4+2],flags=oam[i*4+3];const h=(lcdcLineStart&0x04)?16:8; if(ly>=sy&&ly<sy+h){if(sprites.length<10) sprites.push({x:sx,y:sy,tile,flags,idx:i});}} sprites.sort((a,b)=>(a.x-b.x)||(a.idx-b.idx)); const visibleDesc=[...sprites].sort((a,b)=>(b.x-a.x)||(b.idx-a.idx)); let n_visible_objs=visibleDesc.length; const objects_x=visibleDesc.map(s=>s.x+8); const objects_y=visibleDesc.map(s=>s.y); const visible_objs=visibleDesc.map(s=>s.idx);
  let pos=-16; let lcd_x=0; let line_has_fractional=false; const bg_fifo=new Fifo(); const oam_fifo=new Fifo(); bg_fifo.clear(); oam_fifo.clear();
  bg_fifo.pushBgRow(0,0,0,false,false);
  let fetcher_state:number=FS.GET_TILE_T1; let fetcher_x=(scxLineStart>>3)&31; let window_tile_x=0; let window_y=(winLineCounter-1)&0xFF; let wx_triggered=wyTriggered&&((lcdcLineStart&0x20)!==0); let window_is_being_fetched=false; let current_tile=0; let current_tile_data=[0,0]; let last_tile_index_addr=0; let last_tile_data_addr=0; let last_tileset=(lcdcLineStart&0x10)!==0; let fetcher_y=0; let fetcher_y_cached=false; let fetcher_y_temp=0; let mode3Cycles=stallBase; let insert_bg_pixel=false; let wx_just_changed=false; let wy_just_checked=false; let wx_166_interrupt_glitch=false; let tile_sel_glitch=false; let data_for_sel_glitch=0; let cgb_wx_glitch=false; let last_tile_attributes=0; let current_tile_attributes=0; let fetcher_wait=0;
  const vramRead=(addr:number)=>{const idx=addr&0x1fff; return idx<vram.length?vram[idx]:0xff;};
  const updateWxGlitch=(posVal:number,wxVal:number)=>{if(!isCgb||!cgbWxGlitchEnable){cgb_wx_glitch=false;return;} if(!(wx_triggered&&((getLcdcAt(80+mode3Cycles+outDelay)&0x20)!==0))){cgb_wx_glitch=false;return;} if(wxVal===0){cgb_wx_glitch=(u8(posVal+16)<=8)||(posVal===-7&&line_has_fractional);return;} cgb_wx_glitch=u8(posVal+7+(window_is_being_fetched?1:0))===wxVal;};
  const dataForTileSelGlitch=(shouldUse:{v:boolean},cgbDGlitch:{v:boolean})=>{shouldUse.v=true;cgbDGlitch.v=false; if(last_tileset){if(!isCgb){shouldUse.v=!(current_tile&0x80);return current_tile;} cgbDGlitch.v=true;shouldUse.v=false;last_tile_data_addr&=~0x1000; if(fetcher_state===FS.GET_TILE_DATA_LOW_T2){cgbDGlitch.v=true;return 0;} return 0;} return data_for_sel_glitch;};
  const checkWxJustChanged=(dot:number)=>{if(!ctx.wxWrites) return false; for(let i=ctx.wxWrites.length-1;i>=0;i--){const w=ctx.wxWrites[i]; if(w.ly!==ly) continue; if(w.dot===dot||w.dot===dot-1) return true; if(w.dot<dot-1) break;} return false;};
  // OUTPUT_DELAY 7 + mix state
  let bgpCur=ctx.bgpLineStart??0xfc; let bgpMix=-1; let bgpPending=-1;
  let obp0Cur=ctx.obp0LineStart??0xff; let obp0Mix=-1; let obp0Pending=-1;
  let obp1Cur=ctx.obp1LineStart??0xff; let obp1Mix=-1; let obp1Pending=-1;
  let lcdcCur=lcdcLineStart; let lcdcMix=-1; let lcdcPending=-1;
  // init cur from writes at dot<80?
  for(const w of (ctx.bgpWrites||[])) if(w.ly===ly&&w.dot<80) bgpCur=w.val;
  for(const w of (ctx.obp0Writes||[])) if(w.ly===ly&&w.dot<80) obp0Cur=w.val;
  for(const w of (ctx.obp1Writes||[])) if(w.ly===ly&&w.dot<80) obp1Cur=w.val;
  for(const w of (ctx.lcdcWrites||[])) if(w.ly===ly&&w.dot<80) lcdcCur=w.val;
  const getBgpEff=()=> bgpMix>=0?bgpMix:bgpCur;
  const getObp0Eff=()=> obp0Mix>=0?obp0Mix:obp0Cur;
  const getObp1Eff=()=> obp1Mix>=0?obp1Mix:obp1Cur;
  const getLcdcBgEnEff=()=> ((lcdcMix>=0?lcdcMix:lcdcCur)&0x01)!==0;
  const getLcdcObjEnEff=()=> ((lcdcMix>=0?lcdcMix:lcdcCur)&0x02)!==0;
  const tickMixes=()=>{ if(!useMix) return; bgpMix=bgpPending; bgpPending=-1; obp0Mix=obp0Pending; obp0Pending=-1; obp1Mix=obp1Pending; obp1Pending=-1; lcdcMix=lcdcPending; lcdcPending=-1; };
  const applyWrites=(dot:number)=>{
    if(!ctx.bgpWrites) {} else for(const w of ctx.bgpWrites){ if(w.ly!==ly) continue; if(w.dot===dot){ if(useMix) bgpPending=(bgpCur|w.val)&0xff; bgpCur=w.val; } }
    if(ctx.obp0Writes) for(const w of ctx.obp0Writes){ if(w.ly!==ly) continue; if(w.dot===dot){ if(useMix) obp0Pending=(obp0Cur|w.val)&0xff; obp0Cur=w.val; } }
    if(ctx.obp1Writes) for(const w of ctx.obp1Writes){ if(w.ly!==ly) continue; if(w.dot===dot){ if(useMix) obp1Pending=(obp1Cur|w.val)&0xff; obp1Cur=w.val; } }
    if(ctx.lcdcWrites) for(const w of ctx.lcdcWrites){ if(w.ly!==ly) continue; if(w.dot===dot){ if(useMix) lcdcPending=(lcdcCur|(w.val&0x01))&0xff; lcdcCur=w.val; } }
  };
  // delay line for OUTPUT_DELAY
  const delayEntry:number[]=[]; const delayStamp:number[]=[]; let delayHead=0; let delaySize=0; let outputTicks=0;
  const delayPush=(entry:number)=>{ delayEntry.push(entry); delayStamp.push(outputTicks); delaySize++; };
  const flushDelay=()=>{
    outputTicks++;
    if(!useOutputDelay) return;
    while(delaySize>0 && delayStamp[delayHead]+outputDelay <= outputTicks){
      const entry=delayEntry[delayHead]; delayHead++; delaySize--;
      // resolve pixel now using effective regs
      const bgRaw=entry&0b11; const sprPix=(entry>>2)&0b11; const sprPal=(entry>>4)&1; const sprBgPri=(entry>>5)&1;
      let bgIdx=bgRaw; if(!getLcdcBgEnEff()&&!isCgb) bgIdx=0;
      let finalIdx=bgIdx; let useSpr=false;
      if(sprPix!==0 && getLcdcObjEnEff() && !(sprBgPri && bgIdx!==0)){ useSpr=true; finalIdx=sprPix; }
      const palVal=useSpr?(sprPal===0?getObp0Eff():getObp1Eff()):getBgpEff();
      const bits=(palVal>>((finalIdx&3)*2))&3; let shade=0; switch(bits){case 0: shade=0xff; break; case 1: shade=0xaa; break; case 2: shade=0x55; break; case 3: shade=0x00; break;}
      // we need lcd_x for this pixel - we stored it in entry? Simplify: we use a queue of {x,entry}
      // For now we will handle flush via separate queue that stores x
    }
  };
  // simplified: we will use a proper queue storing x and entry
  type QItem={x:number;entry:number}; const q:QItem[]=[]; let qHead=0;
  let safety=0; while(lcd_x<160){if(++safety>5000) break; const dotBase=80+mode3Cycles; const dot=dotBase+outDelay;
    // tick mixes at start of T-cycle (previous pending -> mix)
    tickMixes();
    // flush delay line from previous pushes (output stage advances every tick)
    if(useOutputDelay){
      outputTicks++;
      while(q.length>qHead && (q[qHead] as any).stamp+outputDelay <= outputTicks){
        const it=q[qHead++]; const entry=it.entry; const x=it.x;
        const bgRaw=entry&0b11; const sprPix=(entry>>2)&0b11; const sprPal=(entry>>4)&1; const sprBgPri=(entry>>5)&1;
        let bgIdx=bgRaw; if(!getLcdcBgEnEff()&&!isCgb) bgIdx=0;
        let finalIdx=bgIdx; let useSpr=false;
        if(sprPix!==0 && getLcdcObjEnEff() && !(sprBgPri && bgIdx!==0)){ useSpr=true; finalIdx=sprPix; }
        const palVal=useSpr?(sprPal===0?getObp0Eff():getObp1Eff()):getBgpEff();
        const bits=(palVal>>((finalIdx&3)*2))&3; let shade=0; switch(bits){case 0: shade=0xff; break; case 1: shade=0xaa; break; case 2: shade=0x55; break; case 3: shade=0x00; break;}
        const off=(ly*FB_W+x)*4; fb[off]=shade; fb[off+1]=shade; fb[off+2]=shade; fb[off+3]=0xff;
      }
    }
    // apply writes that land at this dot (set pending for next tick)
    applyWrites(dot);
    const lcdcEff=getLcdcAt(dot); const winEnEff=(lcdcEff&0x20)!==0; const bgEnEff=(lcdcEff&0x01)!==0||isCgb; const tileSelEff=(lcdcEff&0x10)!==0; const bgMapEff=(lcdcEff&0x08)?0x1C00:0x1800; const winMapEff=(lcdcEff&0x40)?0x1C00:0x1800; const wxEff=getWxAt(dot); const scxEff=getScxAt(dot); const scyEff=getScyAt(dot);
    if(tileSelGlitchEnable&&tileSelEff!==last_tileset&&fetcher_state>=FS.GET_TILE_DATA_LOW_T1&&fetcher_state<=FS.GET_TILE_DATA_HIGH_T2) tile_sel_glitch=true;
    wx_166_interrupt_glitch=false; if(wy_just_checked){wy_just_checked=false;} else if(!wx_triggered&&wyTriggered&&winEnEff){let should_activate=false; if(wx0Special&&wxEff===0){if(pos===-7) should_activate=true; else if(pos===-16&&(scxEff&7)) should_activate=true; else if(pos>=-15&&pos<=-8) should_activate=true;} else if(wxEff<166+(isCgb?1:0)){if(wxEff===u8(pos+wxTriggerOffset)) should_activate=true; else if(enableLateTrigger&&!isCgb&&wxEff===u8(pos+wxTriggerOffsetLate)&&!wx_just_changed){should_activate=true; if(lcd_x>0) lcd_x--;}} if(should_activate){window_y=(window_y+1)&0xFF; window_tile_x=0; bg_fifo.clear(); oam_fifo.clear(); if(wxEff===0&&(scxEff&7)&&!isCgb){mode3Cycles++;} else if(wxEff===166){wx_166_interrupt_glitch=true;} wx_triggered=true; fetcher_state=FS.GET_TILE_T1; window_is_being_fetched=true; fetcher_y_cached=false;} else if(!isCgb&&wxEff===166&&wxEff===u8(pos+wxTriggerOffset)){window_y=(window_y+1)&0xFF;}}
    if(wxEff===u8(pos+7)&&(!isCgb||wxEff===0)&&wx_triggered&&!window_is_being_fetched&&fetcher_state===FS.GET_TILE_T1&&bg_fifo.size_()===8){insert_bg_pixel=true;}
    const x_for_object_match=(()=>{const ret=pos+8; if(pos<0) return 0; if(ret<0||ret>167) return 0; return ret;})(); while(n_visible_objs>0&&objects_x[n_visible_objs-1]<x_for_object_match){n_visible_objs--;}
    while(n_visible_objs>0&&((lcdcEff&0x02)!==0||isCgb)&&objects_x[n_visible_objs-1]===x_for_object_match){let stallSafety=0; while((fetcher_state<FS.GET_TILE_DATA_HIGH_T2||bg_fifo.size_()===0)&&stallSafety++<20){if(fetcher_state===FS.GET_TILE_T1){updateWxGlitch(pos,wxEff); let map=bgMapEff; if(wx_triggered) map=winMapEff; let y:number; if(fetcherYCacheEnable&&fetcher_y_cached&&isCgb) y=fetcher_y; else {y=wx_triggered?window_y:(ly+scyEff)&0xff; if(fetcherYCacheEnable&&isCgb){fetcher_y=y;fetcher_y_cached=true;}} let x=0; if(wx_triggered) x=window_tile_x; else if(u8(pos+16)<8) x=scxEff>>3; else x=(((scxEff+pos+8)&0xff)/8|0)&31; last_tile_index_addr=map+x+((y>>3)&31)*32; fetcher_y_temp=y; fetcher_state=FS.GET_TILE_T2;} else if(fetcher_state===FS.GET_TILE_T2){if(fwT2===1&&fetcher_wait===0){fetcher_wait=1;}else{fetcher_wait=0; if(cgb_wx_glitch){fetcher_state=FS.GET_TILE_DATA_LOW_T1;} else {current_tile=vramRead(last_tile_index_addr); if(isCgb) current_tile_attributes=vramRead(last_tile_index_addr+0x2000); last_tileset=tileSelEff; fetcher_state=FS.GET_TILE_DATA_LOW_T1;}}} else if(fetcher_state===FS.GET_TILE_DATA_LOW_T1){updateWxGlitch(pos,wxEff); const y=fetcherYCacheEnable&&isCgb?fetcher_y:fetcher_y_temp; let tileAddr=0; if(last_tileset) tileAddr=current_tile*16; else tileAddr=0x1000+(i8(current_tile)*16); if(isCgb&&(current_tile_attributes&8)) tileAddr+=0x2000; let y_flip=0; if(isCgb&&(current_tile_attributes&0x40)) y_flip=0x7; last_tile_data_addr=(tileAddr+(((y&7)^y_flip)*2))&0x1fff; fetcher_state=FS.GET_TILE_DATA_LOW_T2;} else if(fetcher_state===FS.GET_TILE_DATA_LOW_T2){if(fwLow===1&&fetcher_wait===0){fetcher_wait=1;}else{fetcher_wait=0; if(cgb_wx_glitch){current_tile_data[0]=current_tile_data[1]; fetcher_state=FS.GET_TILE_DATA_HIGH_T1;} else {let use_glitched=false; if(tile_sel_glitch){const su={v:true},cd={v:false}; const g=dataForTileSelGlitch(su,cd); if(su.v){current_tile_data[0]=g; use_glitched=true;} if(last_tileset&&tile_sel_glitch) data_for_sel_glitch=vramRead(last_tile_data_addr); else if(cd.v) data_for_sel_glitch=vramRead(last_tile_data_addr&~0x1000);} if(!use_glitched) current_tile_data[0]=vramRead(last_tile_data_addr); fetcher_state=FS.GET_TILE_DATA_HIGH_T1;}}} else if(fetcher_state===FS.GET_TILE_DATA_HIGH_T1){updateWxGlitch(pos,wxEff); const y=fetcherYCacheEnable&&isCgb?fetcher_y:fetcher_y_temp; let tileAddr=0; if(last_tileset) tileAddr=current_tile*16; else tileAddr=0x1000+(i8(current_tile)*16); if(isCgb&&(current_tile_attributes&8)) tileAddr+=0x2000; let y_flip=0; if(isCgb&&(current_tile_attributes&0x40)) y_flip=0x7; last_tile_data_addr=(tileAddr+(((y&7)^y_flip)*2)+1)&0x1fff; fetcher_state=FS.GET_TILE_DATA_HIGH_T2;} else break; mode3Cycles++;}
      const objIdx=visible_objs[n_visible_objs-1]; const objY=objects_y[n_visible_objs-1]; const objFlags=oam[objIdx*4+3]&0xff; const objTile=oam[objIdx*4+2]&0xff; const tall=(lcdcEff&0x04)!==0; let tile_y=(ly-objY)&(tall?0x0f:0x07); if(objFlags&0x40) tile_y^=tall?0x0f:0x07; let lineAddr=(tall?(objTile&0xFE):objTile)*16+tile_y*2; if(isCgb&&(objFlags&0x08)) lineAddr+=0x2000; const low=vramRead(lineAddr&0x1fff); mode3Cycles+=2; const high=vramRead((lineAddr+1)&0x1fff); mode3Cycles+=1; const pal=isCgb?(objFlags&0x07):((objFlags&0x10)?1:0); const bgPri=(objFlags&0x80)!==0; const flipX=(objFlags&0x20)!==0; const priority=isCgb?objIdx:0; oam_fifo.overlaySpriteRow(low,high,pal,bgPri,priority,flipX); data_for_sel_glitch=vramRead((lineAddr+1)&0x1fff); n_visible_objs--;}
    let pendingX0=false; if(n_visible_objs!==0&&((lcdcEff&0x02)!==0||isCgb)&&objects_x[n_visible_objs-1]===0) pendingX0=true;
    let poppedItem:Item|null=null; let oamPoppedItem:Item|null=null; let hadToPop=false; let earlyReturnPosMinus9=false; let bgItemForRender:Item|null=null; let useEmptyForInsert=false;
    if(pendingX0){hadToPop=false;} else if(bg_fifo.size_()!==0){hadToPop=true; if(insert_bg_pixel){useEmptyForInsert=true; bgItemForRender={pixel:0,pal:0,pri:false,bgPri:false,priority:0};} else {poppedItem=bg_fifo.pop(); bgItemForRender=poppedItem;} if(oam_fifo.size_()>0) oamPoppedItem=oam_fifo.pop();} else hadToPop=false;
    if(hadToPop){if(u8(pos+16)<8){if(pos===-17) pos=-16; else if((pos&7)===(getScxAt(dot)&7)) pos=-8; else if(window_is_being_fetched&&(pos&7)===6&&(getScxAt(dot)&7)===7) pos=-8; else if(pos===-9){pos=-16; earlyReturnPosMinus9=true;} else line_has_fractional=true;}
      if(!earlyReturnPosMinus9){window_is_being_fetched=false; if(pos>=160) break; if(pos<0){if(useEmptyForInsert) insert_bg_pixel=false; pos++;} else {let bgIdx=bgItemForRender?bgItemForRender.pixel:0; let sprPix:number|null=null; let sprPal=0; let sprBehind=false; let drawOam=false; let oamBgPri=false; if(oamPoppedItem&&oamPoppedItem.pixel!==0){if((lcdcEff&0x02)!==0||isCgb){drawOam=true; oamBgPri=oamPoppedItem.bgPri; sprPix=oamPoppedItem.pixel; sprPal=oamPoppedItem.pal; sprBehind=oamPoppedItem.pri;}} else {for(const s of sprites){if(lcd_x<s.x||lcd_x>=s.x+8) continue; const h=(lcdcEff&0x04)?16:8; if(ly<s.y||ly>=s.y+h) continue; const flags=s.flags; const yFlip=(flags&0x40)!==0; const xFlip=(flags&0x20)!==0; let line=ly-s.y; if(yFlip) line=(h-1)-line; let tile=s.tile; if(h===16){tile&=0xfe; if(line>=8){tile+=1; line-=8;}} const colInTile=lcd_x-s.x; const col=xFlip?7-colInTile:colInTile; const base=(tile*16)&0x1fff; const off=base+line*2; const low=vramRead(off); const high=vramRead(off+1); const bit=7-col; const pix=((low>>bit)&1)|(((high>>bit)&1)<<1); if(pix===0) continue; sprPix=pix; sprPal=(flags&0x10)?1:0; sprBehind=(flags&0x80)!==0; drawOam=true; break;}}
          let finalIdx=bgIdx; let useSpr=false; if(drawOam&&sprPix!==null){if(!bgEnEff){useSpr=true; finalIdx=sprPix;} else {if(oamBgPri&&bgIdx!==0){useSpr=false; finalIdx=bgIdx;} else if(sprBehind&&bgIdx!==0){useSpr=false; finalIdx=bgIdx;} else {useSpr=true; finalIdx=sprPix;}}} else if(sprPix!==null&&!drawOam){if(!bgEnEff){useSpr=true; finalIdx=sprPix;} else {if(sprBehind&&bgIdx!==0){useSpr=false; finalIdx=bgIdx;} else {useSpr=true; finalIdx=sprPix;}}}
          // push to delay line instead of direct fb write
          if(useOutputDelay){
            const entry=(finalIdx&0b11)|((sprPix??0)<<2&0b1100)|((sprPal&1)<<4)|((oamBgPri?1:0)<<5);
            (q as any).push({x:lcd_x,entry,stamp:outputTicks});
            // lcd_x will be incremented after flush, but we need to increment pos now
            pos++; lcd_x++;
          }else{
            const bgpEff=getBgpAtSample(dot,mode3Cycles,getScxAt(dot),lcd_x); const palVal=useSpr?(sprPal===0?(ctx.getObp0At?ctx.getObp0At(dot):(ctx.obp0LineStart??0xff)):(ctx.getObp1At?ctx.getObp1At(dot):(ctx.obp1LineStart??0xff))):bgpEff; const bits=(palVal>>((finalIdx&3)*2))&3; let shade=0; switch(bits){case 0: shade=0xff; break; case 1: shade=0xaa; break; case 2: shade=0x55; break; case 3: shade=0x00; break;} const off=(ly*FB_W+lcd_x)*4; fb[off]=shade; fb[off+1]=shade; fb[off+2]=shade; fb[off+3]=0xff; pos++; lcd_x++;
          }
          if(useEmptyForInsert) insert_bg_pixel=false;}} else {if(useEmptyForInsert) insert_bg_pixel=false;}}
    if(fetcher_state===FS.GET_TILE_T1||fetcher_state===FS.GET_TILE_DATA_LOW_T1||fetcher_state===FS.GET_TILE_DATA_HIGH_T1) updateWxGlitch(pos,getWxAt(dot));
    if(fetcher_state===FS.GET_TILE_T1){let map=bgMapEff; if(wx_triggered) map=winMapEff; let y:number; if(fetcherYCacheEnable&&fetcher_y_cached&&isCgb) y=fetcher_y; else {y=wx_triggered?window_y:(ly+getScyAt(dot))&0xff; if(fetcherYCacheEnable&&isCgb){fetcher_y=y;fetcher_y_cached=true;}} let x=0; if(wx_triggered) x=window_tile_x; else if(u8(pos+16)<8) x=getScxAt(dot)>>3; else x=(((getScxAt(dot)+pos+8)&0xff)/8|0)&31; last_tile_index_addr=map+x+((y>>3)&31)*32; fetcher_y_temp=y; fetcher_state=FS.GET_TILE_T2;} else if(fetcher_state===FS.GET_TILE_T2){if(fwT2===1&&fetcher_wait===0){fetcher_wait=1;}else{fetcher_wait=0; if(cgb_wx_glitch){fetcher_state=FS.GET_TILE_DATA_LOW_T1;} else {current_tile=vramRead(last_tile_index_addr); if(isCgb) current_tile_attributes=vramRead(last_tile_index_addr+0x2000); last_tileset=tileSelEff; fetcher_state=FS.GET_TILE_DATA_LOW_T1;}}} else if(fetcher_state===FS.GET_TILE_DATA_LOW_T1){const y=fetcherYCacheEnable&&isCgb?fetcher_y:fetcher_y_temp; let tileAddr=0; if(last_tileset) tileAddr=current_tile*16; else tileAddr=0x1000+(i8(current_tile)*16); if(isCgb&&(current_tile_attributes&8)) tileAddr+=0x2000; let y_flip=0; if(isCgb&&(current_tile_attributes&0x40)) y_flip=0x7; last_tile_data_addr=(tileAddr+(((y&7)^y_flip)*2))&0x1fff; fetcher_state=FS.GET_TILE_DATA_LOW_T2;} else if(fetcher_state===FS.GET_TILE_DATA_LOW_T2){if(fwLow===1&&fetcher_wait===0){fetcher_wait=1;}else{fetcher_wait=0; if(cgb_wx_glitch){current_tile_data[0]=current_tile_data[1]; fetcher_state=FS.GET_TILE_DATA_HIGH_T1;} else {let use_glitched=false; if(tile_sel_glitch){const su={v:true},cd={v:false}; const g=dataForTileSelGlitch(su,cd); if(su.v){current_tile_data[0]=g; use_glitched=true;} if(last_tileset&&tile_sel_glitch) data_for_sel_glitch=vramRead(last_tile_data_addr); else if(cd.v) data_for_sel_glitch=vramRead(last_tile_data_addr&~0x1000);} if(!use_glitched) current_tile_data[0]=vramRead(last_tile_data_addr); fetcher_state=FS.GET_TILE_DATA_HIGH_T1;}}} else if(fetcher_state===FS.GET_TILE_DATA_HIGH_T1){const y=fetcherYCacheEnable&&isCgb?fetcher_y:fetcher_y_temp; let tileAddr=0; if(last_tileset) tileAddr=current_tile*16; else tileAddr=0x1000+(i8(current_tile)*16); if(isCgb&&(current_tile_attributes&8)) tileAddr+=0x2000; let y_flip=0; if(isCgb&&(current_tile_attributes&0x40)) y_flip=0x7; last_tile_data_addr=(tileAddr+(((y&7)^y_flip)*2)+1)&0x1fff; fetcher_state=FS.GET_TILE_DATA_HIGH_T2;} else if(fetcher_state===FS.GET_TILE_DATA_HIGH_T2){if(fwHigh===1&&fetcher_wait===0){fetcher_wait=1;}else{fetcher_wait=0; if(cgb_wx_glitch){current_tile_data[1]=current_tile_data[0]; if(wx_triggered) window_tile_x=(window_tile_x+1)&31; fetcher_state=FS.PUSH;} else {let use_glitched=false; if(tile_sel_glitch){const su={v:true},cd={v:false}; const g=dataForTileSelGlitch(su,cd); if(su.v){current_tile_data[1]=g; use_glitched=true;} if(cd.v) last_tile_data_addr--;} if(!use_glitched) data_for_sel_glitch=current_tile_data[1]=vramRead(last_tile_data_addr); if(wx_triggered) window_tile_x=(window_tile_x+1)&31; else fetcher_x=(fetcher_x+1)&31; fetcher_state=FS.PUSH;}}}
    if(fetcher_state===FS.PUSH){if(bg_fifo.size_()===0){bg_fifo.pushBgRow(current_tile_data[0],current_tile_data[1],current_tile_attributes&7,(current_tile_attributes&0x80)!==0,(current_tile_attributes&0x20)!==0); tile_sel_glitch=false; cgb_wx_glitch=false; fetcher_state=FS.GET_TILE_T1; if(!fetcherYCacheEnable) fetcher_y_cached=false;}}
    mode3Cycles++; wx_just_changed=checkWxJustChanged(dot); if(pos===160) break;
  }
  // flush remaining delay line during HBlank (outputTicks continues)
  if(useOutputDelay){
    for(let i=0;i<outputDelay+10;i++){
      outputTicks++;
      while(q.length>qHead && (q[qHead] as any).stamp+outputDelay <= outputTicks){
        const it=q[qHead++]; const entry=it.entry; const x=it.x;
        const bgRaw=entry&0b11; const sprPix=(entry>>2)&0b11; const sprPal=(entry>>4)&1; const sprBgPri=(entry>>5)&1;
        let bgIdx=bgRaw; if(!getLcdcBgEnEff()&&!isCgb) bgIdx=0;
        let finalIdx=bgIdx; let useSpr=false;
        if(sprPix!==0 && getLcdcObjEnEff() && !(sprBgPri && bgIdx!==0)){ useSpr=true; finalIdx=sprPix; }
        const palVal=useSpr?(sprPal===0?getObp0Eff():getObp1Eff()):getBgpEff();
        const bits=(palVal>>((finalIdx&3)*2))&3; let shade=0; switch(bits){case 0: shade=0xff; break; case 1: shade=0xaa; break; case 2: shade=0x55; break; case 3: shade=0x00; break;}
        const off=(ly*FB_W+x)*4; fb[off]=shade; fb[off+1]=shade; fb[off+2]=shade; fb[off+3]=0xff;
      }
    }
  }
}
export function renderScanlineTrueCGB2(ly:number,ctx:any){ return renderScanlineTrueDMG2(ly,ctx); }
