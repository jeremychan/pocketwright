/**
 * Minimal PNG decoder for harness — no external deps, uses node:zlib inflate.
 * Supports:
 *  - 8-bit RGB (colorType 2)
 *  - 8-bit RGBA (6)
 *  - 8-bit grayscale (0)
 *  - 8-bit grayscale+alpha (4)
 *  - Indexed (3) with bitDepth 1,2,4,8, with PLTE, optional tRNS
 * Interlace 0 only.
 * Returns RGBA Uint8Array 160*144*4 etc.
 */

import { inflateSync } from "node:zlib";
import fs from "node:fs";

export interface DecodedPng {
  width: number;
  height: number;
  data: Uint8Array; // RGBA width*height*4
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePNG(buffer: Uint8Array | Buffer): DecodedPng {
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);

  // PNG signature 89 50 4E 47 0D 0A 1A 0A
  const sig = [0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A];
  for (let i=0;i<8;i++) if (b[i]!==sig[i]) throw new Error("not PNG");

  let off = 8;
  let width = 0, height = 0;
  let bitDepth = 0, colorType = 0;
  let interlace = 0;
  let plte: Uint8Array | null = null;
  let trns: Uint8Array | null = null;
  const idatParts: Buffer[] = [];

  while (off + 8 <= b.length) {
    const len = b.readUInt32BE(off);
    const type = b.slice(off+4, off+8).toString('ascii');
    const dataStart = off+8;
    const dataEnd = dataStart+len;
    if (dataEnd+4 > b.length) break;
    const chunkData = b.slice(dataStart, dataEnd);
    if (type === 'IHDR') {
      width = chunkData.readUInt32BE(0);
      height = chunkData.readUInt32BE(4);
      bitDepth = chunkData[8];
      colorType = chunkData[9];
      interlace = chunkData[12];
      if (interlace !== 0) throw new Error("interlaced PNG not supported");
    } else if (type === 'PLTE') {
      plte = new Uint8Array(chunkData);
    } else if (type === 'tRNS') {
      trns = new Uint8Array(chunkData);
    } else if (type === 'IDAT') {
      idatParts.push(chunkData);
    } else if (type === 'IEND') {
      break;
    }
    off = dataEnd + 4;
  }

  if (width===0 || height===0) throw new Error("no IHDR");
  if (idatParts.length===0) throw new Error("no IDAT");

  const compressed = Buffer.concat(idatParts);
  let inflated: Buffer;
  try {
    inflated = inflateSync(compressed);
  } catch (e:any) {
    throw new Error(`inflate failed: ${e.message}`);
  }

  let channels: number;
  switch (colorType) {
    case 0: channels = 1; break;
    case 2: channels = 3; break;
    case 3: channels = 1; break;
    case 4: channels = 2; break;
    case 6: channels = 4; break;
    default: throw new Error(`unsupported colorType ${colorType}`);
  }

  const bitsPerPixel = channels * bitDepth;
  let bytesPerLine: number;
  if (colorType === 3) {
    bytesPerLine = Math.ceil((width * bitDepth) / 8);
  } else {
    bytesPerLine = Math.ceil((width * bitsPerPixel) / 8);
  }

  const bpp = bitDepth < 8 ? 1 : Math.ceil(bitsPerPixel / 8);

  const stride = bytesPerLine;
  const recon = new Uint8Array(height * stride);
  let inOff = 0;
  for (let y=0; y<height; y++) {
    if (inOff >= inflated.length) throw new Error("truncated inflated data");
    const filterType = inflated[inOff++];
    if (filterType > 4) throw new Error(`unknown filter ${filterType}`);
    for (let i=0;i<stride;i++) {
      if (inOff >= inflated.length) throw new Error("truncated scanline");
      const filt = inflated[inOff++];
      let a = 0, bPrev = 0, c = 0;
      if (i >= bpp) a = recon[y*stride + i - bpp];
      if (y > 0) bPrev = recon[(y-1)*stride + i];
      if (i >= bpp && y>0) c = recon[(y-1)*stride + i - bpp];
      let val: number;
      switch (filterType) {
        case 0: val = filt; break;
        case 1: val = (filt + a) & 0xFF; break;
        case 2: val = (filt + bPrev) & 0xFF; break;
        case 3: val = (filt + ((a + bPrev) >> 1)) & 0xFF; break;
        case 4: val = (filt + paeth(a,bPrev,c)) & 0xFF; break;
        default: val = filt;
      }
      recon[y*stride + i] = val;
    }
  }

  const out = new Uint8Array(width*height*4);

  if (colorType === 2) {
    if (bitDepth !== 8) throw new Error("RGB only 8-bit supported");
    let outOff = 0;
    for (let y=0;y<height;y++) {
      const rowOff = y*stride;
      for (let x=0;x<width;x++) {
        const srcOff = rowOff + x*3;
        out[outOff++] = recon[srcOff];
        out[outOff++] = recon[srcOff+1];
        out[outOff++] = recon[srcOff+2];
        out[outOff++] = 0xFF;
      }
    }
  } else if (colorType === 6) {
    if (bitDepth !== 8) throw new Error("RGBA only 8-bit supported");
    let outOff=0;
    for (let y=0;y<height;y++) {
      const rowOff=y*stride;
      for (let x=0;x<width;x++) {
        const src=rowOff+x*4;
        out[outOff++]=recon[src];
        out[outOff++]=recon[src+1];
        out[outOff++]=recon[src+2];
        out[outOff++]=recon[src+3];
      }
    }
  } else if (colorType === 0) {
    if (bitDepth !== 8 && bitDepth!==1 && bitDepth!==2 && bitDepth!==4) throw new Error("gray bitDepth unsupported "+bitDepth);
    if (bitDepth===8) {
      let outOff=0;
      for (let y=0;y<height;y++) {
        const rowOff=y*stride;
        for (let x=0;x<width;x++) {
          const g=recon[rowOff+x];
          out[outOff++]=g; out[outOff++]=g; out[outOff++]=g; out[outOff++]=0xFF;
        }
      }
    } else {
      let outOff=0;
      const mask = (1<<bitDepth)-1;
      const max = mask;
      for (let y=0;y<height;y++) {
        const rowOff=y*stride;
        for (let x=0;x<width;x++) {
          const byteIdx = Math.floor((x*bitDepth)/8);
          const bitOffset = 8 - bitDepth - ((x*bitDepth)%8);
          const bVal = recon[rowOff+byteIdx];
          const idx = (bVal >> bitOffset) & mask;
          const g = Math.round(idx * 255 / max);
          out[outOff++]=g; out[outOff++]=g; out[outOff++]=g; out[outOff++]=0xFF;
        }
      }
    }
  } else if (colorType === 4) {
    if (bitDepth!==8) throw new Error("gray+alpha only 8-bit");
    let outOff=0;
    for (let y=0;y<height;y++) {
      const rowOff=y*stride;
      for (let x=0;x<width;x++) {
        const src=rowOff+x*2;
        const g=recon[src];
        const a=recon[src+1];
        out[outOff++]=g; out[outOff++]=g; out[outOff++]=g; out[outOff++]=a;
      }
    }
  } else if (colorType === 3) {
    if (!plte) throw new Error("PLTE missing for indexed");
    const numColors = plte.length/3;
    const alphaTable: number[] = new Array(numColors).fill(0xFF);
    if (trns) {
      for (let i=0;i<trns.length && i<numColors;i++) alphaTable[i]=trns[i];
    }
    let outOff=0;
    if (bitDepth===8) {
      for (let y=0;y<height;y++) {
        const rowOff=y*stride;
        for (let x=0;x<width;x++) {
          const idx=recon[rowOff+x];
          if (idx>=numColors) {
            out[outOff++]=0; out[outOff++]=0; out[outOff++]=0; out[outOff++]=0xFF;
          } else {
            out[outOff++]=plte[idx*3];
            out[outOff++]=plte[idx*3+1];
            out[outOff++]=plte[idx*3+2];
            out[outOff++]=alphaTable[idx];
          }
        }
      }
    } else {
      const mask = (1<<bitDepth)-1;
      for (let y=0;y<height;y++) {
        const rowOff=y*stride;
        for (let x=0;x<width;x++) {
          const bitIdx = x*bitDepth;
          const byteIdx = Math.floor(bitIdx/8);
          const bitOffset = 8 - bitDepth - (bitIdx % 8);
          const bVal = recon[rowOff+byteIdx];
          const idx = (bVal >> bitOffset) & mask;
          if (idx>=numColors) {
            out[outOff++]=0; out[outOff++]=0; out[outOff++]=0; out[outOff++]=0xFF;
          } else {
            out[outOff++]=plte[idx*3];
            out[outOff++]=plte[idx*3+1];
            out[outOff++]=plte[idx*3+2];
            out[outOff++]=alphaTable[idx];
          }
        }
      }
    }
  } else {
    throw new Error(`unsupported colorType ${colorType}`);
  }

  return { width, height, data: out };
}

export function decodePNGFile(filePath: string): DecodedPng {
  const buf = fs.readFileSync(filePath);
  return decodePNG(buf);
}

export function compareRGBA(a: Uint8Array, b: Uint8Array, tolerancePerChannel = 0, maxDiffPixels = 0): { equal: boolean; diffPixels: number; firstDiff?: { idx: number; a: number[]; b: number[]; x: number; y: number; width: number } } {
  if (a.length !== b.length) return { equal: false, diffPixels: -1 };
  const len = a.length;
  const width = 160;
  let diff = 0;
  for (let i=0;i<len;i+=4) {
    const dr = Math.abs(a[i]-b[i]);
    const dg = Math.abs(a[i+1]-b[i+1]);
    const db = Math.abs(a[i+2]-b[i+2]);
    const da = Math.abs(a[i+3]-b[i+3]);
    if (dr>tolerancePerChannel || dg>tolerancePerChannel || db>tolerancePerChannel || da>tolerancePerChannel) {
      diff++;
      if (diff>maxDiffPixels && maxDiffPixels>=0) {
        if (maxDiffPixels===0) {
          const pixelIdx = i/4;
          const y = Math.floor(pixelIdx / width);
          const x = pixelIdx % width;
          return { equal:false, diffPixels:diff, firstDiff:{ idx:pixelIdx, a:[a[i],a[i+1],a[i+2],a[i+3]], b:[b[i],b[i+1],b[i+2],b[i+3]], x, y, width } };
        }
      }
    }
  }
  if (diff>maxDiffPixels && maxDiffPixels>=0) return { equal:false, diffPixels:diff };
  if (diff>0 && maxDiffPixels===0) return { equal:false, diffPixels:diff };
  return { equal: diff===0 || diff<=maxDiffPixels, diffPixels:diff };
}

export function dmgTolerantCompare(fb: Uint8Array, ref: Uint8Array): { equal: boolean; diffPixels: number; details?: string } {
  if (fb.length!==ref.length) return { equal:false, diffPixels:-1, details:`len mismatch fb=${fb.length} ref=${ref.length}` };
  let diff=0;
  let first: any=null;
  for (let i=0;i<fb.length;i+=4) {
    const fr=fb[i], fg=fb[i+1], fbB=fb[i+2];
    const rr=ref[i], rg=ref[i+1], rb=ref[i+2];
    const tol=2;
    if (Math.abs(fr-rr)>tol || Math.abs(fg-rg)>tol || Math.abs(fbB-rb)>tol) {
      diff++;
      if (!first) {
        const pix=i/4;
        const x=pix%160, y=Math.floor(pix/160);
        first={x,y, fb:[fr,fg,fbB], ref:[rr,rg,rb], pix};
      }
      if (diff>10) break;
    }
  }
  if (diff===0) return { equal:true, diffPixels:0 };
  return { equal:false, diffPixels:diff, details: first ? `first diff at ${first.x},${first.y} fb=${first.fb} ref=${first.ref} diffCount~${diff}` : `diff ${diff}` };
}
