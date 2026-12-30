import { inflateSync } from "node:zlib";
/** Framebuffer pixels only. No RAM ever enters pokemon-bench. */
export interface Frame { width: number; height: number; gray: Uint8Array }
export const W = 160, H = 144;
export function blankFrame(fill = 255): Frame { return { width: W, height: H, gray: new Uint8Array(W * H).fill(fill) }; }
export function setPx(f: Frame, x: number, y: number, v: number) { if (x >= 0 && y >= 0 && x < f.width && y < f.height) f.gray[y * f.width + x] = v; }
export function fillRect(f: Frame, x: number, y: number, w: number, h: number, v: number) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) setPx(f, i, j, v);
}
export function frameHash(f: Frame): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < f.gray.length; i += 3) { h ^= f.gray[i]; h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, "0");
}
/** Minimal PNG decoder (8-bit gray/RGB/RGBA/palette, all filters).
 * Pocketwright serve emits RGBA PNG; this keeps the harness dependency-free. */
export function decodePng(buf: Buffer): Frame {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("not PNG");
  let off = 8, width = 0, height = 0, bitDepth = 8, colorType = 6;
  const idat: Buffer[] = []; let palette: Buffer | undefined;
  while (off < buf.length) {
    const len = buf.readUInt32BE(off), type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; }
    else if (type === "PLTE") palette = Buffer.from(data);
    else if (type === "IDAT") idat.push(Buffer.from(data));
    else if (type === "IEND") break;
    off += 12 + len;
  }
  if (bitDepth !== 8) throw new Error(`unsupported PNG bitDepth ${bitDepth}`);
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels, out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const prev = y ? out.subarray((y - 1) * stride, y * stride) : undefined;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0, b = prev ? prev[x] : 0, c = prev && x >= channels ? prev[x - channels] : 0;
      let v = row[x];
      if (filter === 1) v += a; else if (filter === 2) v += b; else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[x] = v & 255;
    }
  }
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    const p = i * channels;
    if (colorType === 3 && palette) { const q = out[p] * 3; gray[i] = (palette[q] * 2 + palette[q + 1] + palette[q + 2]) >> 2; }
    else if (channels >= 3) gray[i] = (out[p] * 2 + out[p + 1] + out[p + 2]) >> 2;
    else gray[i] = out[p];
  }
  return { width, height, gray };
}
