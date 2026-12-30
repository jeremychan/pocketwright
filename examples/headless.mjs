// Run a ROM headless and hash the framebuffer.
// Usage: node examples/headless.mjs <rom.gb> [frames]
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { GameBoy } from "../packages/core/dist/index.js";
// After `npm install @pocketwright/core`, that import becomes:
// import { GameBoy } from "@pocketwright/core";

const [romPath, frames = "600"] = process.argv.slice(2);
if (!romPath) { console.error("usage: node examples/headless.mjs <rom.gb> [frames]"); process.exit(2); }
const rom = new Uint8Array(readFileSync(romPath));
const gb = new GameBoy({ model: (rom[0x143] & 0x80) ? "CGB" : "DMG" });
await gb.loadRom(rom, romPath);
gb.press("start");
gb.runFrames(Number(frames));
gb.release("start");
const hash = createHash("sha1").update(gb.framebuffer()).digest("hex").slice(0, 16);
console.log(`${gb.cartridgeInfo().title || romPath} model=${gb.model} frames=${frames} sha1=${hash}`);
const serial = gb.serialOutput().trim();
if (serial) console.log(`serial:\n${serial}`);
