#!/usr/bin/env tsx
/**
 * Accuracy harness — Phase 2b real evaluator.
 *
 * Implements:
 * - Traverse tests/roms/** (populated via pnpm fetch-roms) and tools/shootout-reference/testroms/ as fallback
 * - SuiteRunner plugins (blargg, mooneye, acid, samesuite, mealybug, wilbertpol, generic)
 * - Model inference DMG vs CGB from directory/name/manifest
 * - Human table output per prompt §5 and --json machine-readable
 * - metrics/accuracy.json history appending
 *
 * Handles 0-ROM case gracefully: prints "0 ROMs — run pnpm fetch-roms to populate"
 */

import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { runHarness, ALL_RUNNERS } from "../harness/index.js";
import type { GameBoyModel } from "../harness/types.js";

const args = process.argv.slice(2);
const jsonMode = args.includes("--json");
const verbose = args.includes("--verbose");

// Parse --suite filters (allow multiple, also --suite=xxx)
const suiteFilters: string[] = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--suite" && args[i + 1]) { suiteFilters.push(args[i + 1]); i++; }
  else if (a.startsWith("--suite=")) { suiteFilters.push(a.slice("--suite=".length)); }
  else if (a.startsWith("--model=")) { /* handled */ }
}
const flatSuiteFilters = suiteFilters.flatMap(s => s.split(",")).map(s => s.trim()).filter(Boolean);
const wantsAll = flatSuiteFilters.includes("all") || flatSuiteFilters.length === 0; // default all for now (smoke later)

// Model filter
let modelFilter: GameBoyModel | undefined;
if (args.includes("--cgb") || args.includes("--model=CGB") || args.includes("--model") && args[args.indexOf("--model") + 1]?.toUpperCase() === "CGB") {
  modelFilter = "CGB";
}
if (args.includes("--dmg") || args.includes("--model=DMG") || (args.includes("--model") && args[args.indexOf("--model") + 1]?.toUpperCase() === "DMG")) {
  modelFilter = "DMG";
}
// explicit --model handling second pass
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--model" && args[i + 1]) {
    const m = args[i + 1].toUpperCase();
    if (m === "DMG" || m === "CGB") modelFilter = m as any;
  }
  if (args[i].startsWith("--model=")) {
    const m = args[i].split("=")[1].toUpperCase();
    if (m === "DMG" || m === "CGB") modelFilter = m as any;
  }
}

function getCommit(): string {
  if (process.env.GIT_SHA) return process.env.GIT_SHA;
  try {
    const r = execSync("git rev-parse --short HEAD", { encoding: "utf-8", cwd: process.cwd() }).trim();
    if (r) return r;
  } catch {}
  try {
    const r = execSync("git rev-parse --short HEAD", { encoding: "utf-8", cwd: path.resolve("packages/core") }).trim();
    if (r) return r;
  } catch {}
  return "dev";
}

async function main() {
  const commit = getCommit();
  const date = new Date().toISOString();

  // Search roots in priority order — robust to being run from packages/core (pnpm --filter) or repo root.
  const candidates = [
    "tests/roms",
    "../../tests/roms",
    "tools/shootout-reference/testroms",
    "../../tools/shootout-reference/testroms",
    "tests/accuracy",
    "../../tests/accuracy",
    "tests/fixtures",
    "../../tests/fixtures",
  ];
  const searchRootsAll = candidates.map(p => path.resolve(p)).filter(p => fs.existsSync(p));
  const searchRoots = [...new Set(searchRootsAll)];

  if (searchRoots.length === 0) {
    // No ROM roots at all
    if (jsonMode) {
      console.log(JSON.stringify({ date, commit, model: modelFilter ?? "DMG", totals: {}, overall: { passed: 0, failed: 0, total: 0, accuracy: 0 }, results: [], note: "0 ROMs — run pnpm fetch-roms" }, null, 2));
    } else {
      console.log(`Pocketwright Accuracy (${modelFilter ?? "DMG"})`);
      console.log(`Date: ${date}`);
      console.log(`Commit: ${commit}`);
      console.log("\nNo search roots found.");
      console.log("0 ROMs — run pnpm fetch-roms to populate (or clone shootout-reference already provides tools/shootout-reference/testroms/ fallback).");
      console.log("\nTotal 0 / 0 (0%)");
    }
    return;
  }

  const suiteArg = wantsAll ? undefined : flatSuiteFilters;
  let maxRoms: number | undefined;
  if (args.includes("--smoke")) maxRoms = 30;

  const { roms, results } = await runHarness({
    searchRoots,
    modelFilter,
    suiteFilter: suiteArg,
    maxRoms,
    verbose,
  });

  if (roms.length === 0) {
    if (jsonMode) {
      console.log(JSON.stringify({ date, commit, model: modelFilter ?? "DMG", totals: {}, overall: { passed: 0, failed: 0, total: 0, accuracy: 0 }, results: [], note: "0 ROMs — run pnpm fetch-roms to populate" }, null, 2));
    } else {
      console.log(`Pocketwright Accuracy`);
      console.log(`Date: ${date}`);
      console.log(`Commit: ${commit}`);
      console.log("");
      console.log(`0 ROMs discovered (searchRoots=${searchRoots.join(", ")})`);
      console.log(`→ Run pnpm fetch-roms to populate tests/roms/`);
      console.log("");
      console.log("DMG");
      console.log("  Blargg 0/0 (no roms)");
      console.log("  Mooneye 0/0 (no roms)");
      console.log("  SameSuite 0/0 (no roms)");
      console.log("  Mealybug 0/0 (no roms)");
      console.log("  Acid 0/0 (no roms)");
      console.log("CGB");
      console.log("  Blargg 0/0");
      console.log("  Acid 0/0");
      console.log("");
      console.log(`Total 0 / 0 (0%)`);
    }
    tryAppendHistory({ date, commit, model: (modelFilter ?? "DMG") as any, totals: {}, overall: { passed: 0, failed: 0, total: 0, accuracy: 0 }, results: [] }, jsonMode);
    return;
  }

  type Totals = { passed: number; failed: number; total: number; skipped: number };
  const bySuite = new Map<string, Totals>();
  const bySuiteModel = new Map<string, Map<GameBoyModel, Totals>>();
  let overallPassed = 0, overallFailed = 0, overallTotal = 0, overallSkipped = 0;

  const jsonResults: any[] = [];

  for (const r of results) {
    const suiteName = r.runner.name;
    const mod = r.rom.model;
    const passed = r.passed && !r.res.skipped;
    const failed = !r.passed && !r.res.skipped;
    const skipped = !!r.res.skipped;

    if (!bySuite.has(suiteName)) bySuite.set(suiteName, { passed: 0, failed: 0, total: 0, skipped: 0 });
    const tot = bySuite.get(suiteName)!;
    tot.total++; if (passed) tot.passed++; if (failed) tot.failed++; if (skipped) tot.skipped++;

    if (!bySuiteModel.has(suiteName)) bySuiteModel.set(suiteName, new Map());
    const modelMap = bySuiteModel.get(suiteName)!;
    if (!modelMap.has(mod)) modelMap.set(mod, { passed: 0, failed: 0, total: 0, skipped: 0 });
    const mt = modelMap.get(mod)!;
    mt.total++; if (passed) mt.passed++; if (failed) mt.failed++; if (skipped) mt.skipped++;

    overallTotal++; if (passed) overallPassed++; if (failed) overallFailed++; if (skipped) overallSkipped++;

    jsonResults.push({
      suite: suiteName,
      rom: path.relative(process.cwd(), r.rom.path),
      model: mod,
      passed,
      skipped,
      reason: r.res.reason ?? (r.res.skipped ? r.res.skipReason : undefined),
      details: r.res.details,
      frames: r.res.frames,
      registers: r.res.registers,
      serial: r.res.serial ? r.res.serial.slice(0, 400) : undefined,
      framebufferHash: r.res.framebufferHash,
    });
  }

  const totalsObj: Record<string, { passed: number; failed: number; total: number; skipped?: number }> = {};
  for (const [k, v] of bySuite.entries()) totalsObj[k] = v;

  const overall = { passed: overallPassed, failed: overallFailed, total: overallTotal, skipped: overallSkipped, accuracy: overallTotal > 0 ? overallPassed / overallTotal : 0 };

  const summary = {
    date,
    commit,
    model: (modelFilter ?? "BOTH") as any,
    totals: totalsObj,
    overall,
    results: jsonResults,
    models: {
      DMG: Object.fromEntries(Array.from(bySuiteModel.entries()).map(([suite, mm]) => [suite, mm.get("DMG") ?? { passed: 0, failed: 0, total: 0, skipped: 0 }])),
      CGB: Object.fromEntries(Array.from(bySuiteModel.entries()).map(([suite, mm]) => [suite, mm.get("CGB") ?? { passed: 0, failed: 0, total: 0, skipped: 0 }])),
    },
  };

  if (jsonMode) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(`Pocketwright Accuracy`);
    console.log(`Date: ${date}  Commit: ${commit}`);
    console.log(`Search: ${searchRoots.join(", ")}  ROMs: ${roms.length}  Runners: ${ALL_RUNNERS.map(r=>r.name).join(", ")}`);
    console.log("");

    const dmgRoms = results.filter(r => r.rom.model === "DMG");
    const cgbRoms = results.filter(r => r.rom.model === "CGB");
    console.log(`DMG`);
    if (dmgRoms.length === 0) console.log(`  (no DMG ROMs — run pnpm fetch-roms)`);
    else {
      for (const [suite, mm] of bySuiteModel.entries()) {
        const d = mm.get("DMG" as any);
        if (!d || d.total === 0) continue;
        const cpuStubNote = (d.passed === 0 && d.failed > 0) ? " (cpu stub — expected 0 until M1 CPU)" : "";
        const skipNote = d.skipped ? ` ${d.skipped} skipped` : "";
        console.log(`  ${suite.padEnd(12)} ${d.passed}/${d.total}${skipNote}${cpuStubNote}`);
      }
    }
    console.log(`CGB`);
    if (cgbRoms.length === 0) console.log(`  (no CGB ROMs)`);
    else {
      for (const [suite, mm] of bySuiteModel.entries()) {
        const c = mm.get("CGB" as any);
        if (!c || c.total === 0) continue;
        const skipNote = c.skipped ? ` ${c.skipped} skipped` : "";
        console.log(`  ${suite.padEnd(12)} ${c.passed}/${c.total}${skipNote}`);
      }
    }

    console.log("");
    console.log(`Suites (combined)`);
    for (const [suite, tot] of bySuite.entries()) {
      const pct = tot.total ? ((tot.passed / tot.total) * 100).toFixed(1) : "0.0";
      console.log(`  ${suite.padEnd(12)} ${tot.passed}/${tot.total} ${pct}%${tot.skipped ? ` ${tot.skipped} skipped` : ""}`);
    }

    console.log("");
    console.log(`Total ${overallPassed} / ${overallTotal} (${(overall.accuracy * 100).toFixed(2)}%)${overallSkipped ? ` ${overallSkipped} skipped` : ""}`);
    if (overallPassed === 0 && overallTotal > 0) {
      console.log("");
      console.log(`Note: CPU table not yet complete (Phase 1 stub). 0 passes expected until M1 functional milestone.`);
      console.log(`Harness is wired — each ROM ran through SuiteRunner plugins:`);
      for (const runner of ALL_RUNNERS) {
        if (runner.name === "Generic") continue;
        console.log(`  - ${runner.name}: ${runner.models.join("/")} — detect via path, run via ${runner.name.toLowerCase()} heuristics`);
      }
    }
    if (verbose) {
      console.log("");
      console.log(`Details (first 20 failures):`);
      for (const r of results.filter(r => !r.passed).slice(0, 20)) {
        console.log(`  FAIL ${r.rom.rel} [${r.runner.name}/${r.rom.model}] — ${r.res.reason ?? r.res.details ?? "no reason"}`);
      }
    }
  }

  tryAppendHistory(summary, jsonMode);
}

function tryAppendHistory(summary: any, jsonMode: boolean) {
  try {
    const candidates = [path.resolve("metrics"), path.resolve("../../metrics")];
    let metricsDir = candidates.find(p => fs.existsSync(p)) ?? path.resolve("metrics");
    if (!fs.existsSync(metricsDir)) fs.mkdirSync(metricsDir, { recursive: true });
    const histFile = path.join(metricsDir, "accuracy.json");
    let hist: any[] = [];
    if (fs.existsSync(histFile)) {
      try { hist = JSON.parse(fs.readFileSync(histFile, "utf-8")); if (!Array.isArray(hist)) hist = []; } catch { hist = []; }
    }
    hist.push(summary);
    if (hist.length > 500) hist = hist.slice(-500);
    fs.writeFileSync(histFile, JSON.stringify(hist, null, 2));
    fs.writeFileSync(path.join(metricsDir, "current.json"), JSON.stringify(summary, null, 2));
  } catch (e: any) {
    if (!jsonMode) console.warn(`WARN: could not append metrics/accuracy.json: ${e.message}`);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
