// Save states and battery RAM round-trip.
// Usage: node examples/save-state.mjs <rom.gb>
import { readFileSync } from "node:fs";
import { GameBoy } from "../packages/core/dist/index.js";

const rom = new Uint8Array(readFileSync(process.argv[2]));
const gb = new GameBoy();
await gb.loadRom(rom);
gb.runFrames(120);
const state = JSON.stringify(gb.saveState()); // JSON-safe, store anywhere
const sav = gb.exportSaveRam();               // .sav image (empty if no battery)
gb.runFrames(120);
gb.loadState(JSON.parse(state));              // back to frame 120 exactly
gb.importSaveRam(sav);
console.log(`restored to cycle ${gb.cyclesCount}, save RAM ${sav.length} bytes`);
