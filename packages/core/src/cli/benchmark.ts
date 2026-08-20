#!/usr/bin/env tsx
// Benchmark — correctness first, perf second
import { GameBoy } from "../index.js";

async function bench() {
  const rom = new Uint8Array(0x8000);
  // Fill with NOPs + JP 0x100 loop
  rom[0x100] = 0x00; rom[0x101] = 0xc3; rom[0x102] = 0x00; rom[0x103] = 0x01;

  const gb = new GameBoy({ model: "DMG" });
  await gb.loadRom(rom);

  const frames = 600;
  const t0 = performance.now();
  gb.runFrames(frames);
  const dt = performance.now() - t0;
  const fps = (frames * 1000) / dt;

  const result = {
    date: new Date().toISOString(),
    model: "DMG",
    frames,
    ms: dt,
    fps,
    cyclesPerSec: (70224 * frames * 1000) / dt,
  };

  console.log(JSON.stringify(result, null, 2));

  // Historical store
  try {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const dir = path.resolve("benchmarks/results");
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `bench-${Date.now()}.json`), JSON.stringify(result, null, 2));
  } catch {}
}

bench().catch(e => { console.error(e); process.exit(1); });
