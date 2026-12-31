/**
 * Real-time host for the upstream GBEmulatorShootout loop. Runs one ROM at
 * Game Boy speed (59.7275 fps) and answers each byte on stdin with the
 * current 160x144 RGB frame on stdout. Used by run.py; not a benchmark by
 * itself. Usage: bun bridge.ts <rom> <DMG|CGB|SGB>
 */
import fs from "node:fs";
import { GameBoy } from "../../../packages/core/src/index.js";

const FRAME_MS = (70224 / 4194304) * 1000;
const [romPath, model] = process.argv.slice(2);
const gb = new GameBoy({ model: model as "DMG" | "CGB" | "SGB" });
await gb.loadRom(new Uint8Array(fs.readFileSync(romPath)));

let requests = 0;
process.stdin.on("data", (d: Buffer) => { requests += d.length; });
process.stdin.on("end", () => process.exit(0));

function reply(): void {
  const rgba = gb.framebuffer();
  const rgb = Buffer.alloc(160 * 144 * 3);
  for (let i = 0, o = 0; i < rgba.length; i += 4) {
    rgb[o++] = rgba[i]; rgb[o++] = rgba[i + 1]; rgb[o++] = rgba[i + 2];
  }
  process.stdout.write(rgb);
}

process.stdout.write("R"); // ready: the equivalent of the window opening
const start = performance.now();
let frames = 0;
function loop(): void {
  // Never run ahead of real time; when behind, catch up a few frames at a
  // time so screenshot requests are still answered.
  for (let i = 0; i < 4 && frames * FRAME_MS <= performance.now() - start; i++) {
    gb.runFrame();
    frames++;
  }
  while (requests > 0) { requests--; reply(); }
  const wait = frames * FRAME_MS - (performance.now() - start);
  if (wait > 1) setTimeout(loop, wait);
  else setImmediate(loop);
}
loop();
