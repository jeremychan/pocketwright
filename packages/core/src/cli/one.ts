import { readFileSync } from "node:fs";
import crypto from "node:crypto";
import { GameBoy } from "../gameboy.js";
const romPath = process.argv[2];
if (!romPath) { console.error("usage: one.ts <rom>"); process.exit(1); }
const rom = readFileSync(romPath);
const model = process.env.MODEL === "CGB" ? "CGB" : process.env.MODEL === "SGB" ? "SGB" : "DMG";
const gb = new GameBoy({ model });
await gb.loadRom(new Uint8Array(rom), romPath);
gb.runFrames(10);
const fb = gb.framebuffer();
const h = crypto.createHash("sha1").update(fb).digest("hex").slice(0,16);
console.log(h);
