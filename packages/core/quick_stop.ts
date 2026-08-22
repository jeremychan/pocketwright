import fs from "node:fs";
import { GameBoy } from "./src/gameboy.ts";
import { decodePNGFile } from "./src/harness/png-util.ts";

function run(romPath: string, model: "DMG"|"CGB", frames: number) {
  const rom = fs.readFileSync(romPath);
  const gb = new GameBoy({ model, rom, allowRomWrite: true });
  for(let f=0; f<frames; f++) gb.runFrame();
  const fb = gb.ppu.framebuffer();
  // hash simple
  let h=0; for(let i=0;i<fb.length;i+=4){ h=(h*31+fb[i]+fb[i+1]*2+fb[i+2]*3)>>>0; }
  console.log(`${romPath} ${model} fbHash ${h.toString(16)} ly=${gb.ppu.ly} mode=${gb.ppu.mode} lcd=${gb.ppu.lcdOn} stopped=${(gb.cpu as any).stopped} halted=${(gb.cpu as any).halted} pc=${(gb.cpu as any).pc.toString(16)}`);
  // compare to pngs
  const base = romPath.replace(/\.gb$/,"");
  const candidates = [
    `${base}.png`,
    `${base}.dmg.png`,
    `${base}.gbc.png`,
    `${base}_dmg.png`,
    `${base.replace(/\.gb$/,"")}.dmg.png`,
  ];
  // for daid, try known
  const known = [
    `../../tools/shootout-reference/testroms/daid/stop_instr.dmg.png`,
    `../../tools/shootout-reference/testroms/daid/stop_instr.gbc.png`,
    `../../tools/shootout-reference/testroms/daid/stop_instr_gbc_mode3.png`,
  ];
  for(const p of known){
    try{
      const dec = decodePNGFile(p);
      let diff=0; let first:any=null;
      const data=dec.data; const w=dec.width;
      for(let y=0;y<dec.height;y++){
        for(let x=0;x<w;x++){
          const fbIdx=(y*w+x)*4;
          const r=fb[fbIdx],g=fb[fbIdx+1],b=fb[fbIdx+2];
          const dr=data[(y*w+x)*4],dg=data[(y*w+x)*4+1],db=data[(y*w+x)*4+2];
          if(r!==dr||g!==dg||b!==db){ diff++; if(!first) first={x,y,fb:[r,g,b],ref:[dr,dg,db]}; if(diff>100) break; }
        }
        if(diff>100) break;
      }
      if(diff===0) console.log(`  MATCH ${p}`);
      else console.log(`  DIFF ${p} diff=${diff} first=${JSON.stringify(first)}`);
    }catch(e:any){ console.log(`  no ${p}: ${e.message}`); }
  }
}

run("../../tools/shootout-reference/testroms/daid/stop_instr.gb","DMG",60);
run("../../tools/shootout-reference/testroms/daid/stop_instr.gb","CGB",60);
run("../../tools/shootout-reference/testroms/daid/stop_instr_gbc_mode3.gb","CGB",60);
run("../../tools/shootout-reference/testroms/daid/stop_instr_gbc_mode3.gb","DMG",60);
