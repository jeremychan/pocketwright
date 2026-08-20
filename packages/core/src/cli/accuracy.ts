#!/usr/bin/env tsx
// Accuracy harness — will evolve to run real ROM suites
import { GameBoy } from "../index.js";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const jsonMode = args.includes("--json");

type Summary = {
  date: string;
  commit: string;
  model: string;
  totals: Record<string, { passed: number; failed: number; total: number }>;
  overall: { passed: number; failed: number; total: number; accuracy: number };
  results: any[];
};

async function main() {
  const model: "DMG" | "CGB" = args.includes("--cgb") ? "CGB" : "DMG";
  // Discover test ROMs if present
  const accuracyDir = path.resolve("tests/accuracy");
  if (!fs.existsSync(accuracyDir)) {
    // Fallback when run from package dir
    console.log(jsonMode ? JSON.stringify({ date: new Date().toISOString(), commit: "unknown", model, totals: {}, overall: { passed: 0, failed: 0, total: 0, accuracy: 0 }, results: [] }) : `Pocketwright Accuracy — no ROMs discovered yet (suite integration pending)\n${model}: 0/0`);
    return;
  }

  const totals: Record<string, { passed: number; failed: number; total: number }> = {};
  const results: any[] = [];

  // Placeholder — real harness will load Blargg/Mooneye/etc ROMs and check register/serial/mem expectations
  // For now create synthetic unit that core can boot
  const gb = new GameBoy({ model });

  const summary: Summary = {
    date: new Date().toISOString(),
    commit: process.env.GIT_SHA ?? "dev",
    model,
    totals,
    overall: { passed: 0, failed: 0, total: 0, accuracy: 0 },
    results,
  };

  if (jsonMode) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`Pocketwright Accuracy (${model})`);
    console.log(`Date: ${summary.date}`);
    console.log(`Commit: ${summary.commit}`);
    if (Object.keys(totals).length === 0) {
      console.log("\nNo accuracy ROMs integrated yet.");
      console.log("Next: integrate Blargg, Mooneye, SameSuite, Wilbert Pol, Mealybug, Acid, MBC, timer, DMA, etc.");
      console.log("\nTotal 0 / 0 (0%)");
    } else {
      for (const [suite, t] of Object.entries(totals)) {
        console.log(`${suite.padEnd(15)} ${t.passed} / ${t.total}`);
      }
      console.log(`\nTotal ${summary.overall.passed} / ${summary.overall.total} (${(summary.overall.accuracy * 100).toFixed(2)}%)`);
    }
    // Persist history
    try {
      const metricsDir = path.resolve("metrics");
      if (!fs.existsSync(metricsDir)) fs.mkdirSync(metricsDir, { recursive: true });
      const histFile = path.join(metricsDir, "accuracy.json");
      let hist: any[] = [];
      if (fs.existsSync(histFile)) {
        try { hist = JSON.parse(fs.readFileSync(histFile, "utf-8")); } catch { hist = []; }
      }
      hist.push(summary);
      fs.writeFileSync(histFile, JSON.stringify(hist, null, 2));
    } catch {}
  }
}

main().catch(e => { console.error(e); process.exit(1); });
