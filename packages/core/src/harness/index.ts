/**
 * Harness registry + traversal — Phase 2b accuracy evaluator core.
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { SuiteRunner, DiscoveredRom, GameBoyModel } from "./types.js";

import { blarggRunner } from "./suites/blargg.js";
import { mooneyeRunner } from "./suites/mooneye.js";
import { acidRunner } from "./suites/acid.js";
import { sameSuiteRunner } from "./suites/samesuite.js";
import { mealybugRunner } from "./suites/mealybug.js";
import { wilbertPolRunner } from "./suites/wilbertpol.js";
import { genericRunner } from "./suites/generic.js";

export const ALL_RUNNERS: SuiteRunner[] = [
  blarggRunner,
  mooneyeRunner,
  acidRunner,
  sameSuiteRunner,
  mealybugRunner,
  wilbertPolRunner,
  genericRunner, // must be last (catch-all)
];

export function inferModelFromPath(rel: string, manifestModel?: string): GameBoyModel {
  if (manifestModel) {
    const m = manifestModel.toUpperCase();
    if (m === "DMG" || m === "CGB" || m === "SGB" || m === "MGB") return m as GameBoyModel;
  }
  const low = rel.toLowerCase();
  if (low.endsWith(".gbc")) return "CGB";
  if (low.includes("/cgb/") || low.includes("cgb-") || low.includes("cgb_") || low.includes("_cgb") || low.includes("-cgb") || low.includes("cgb") && low.includes("acid")) {
    // Acid naming: cgb-acid2 is CGB, but careful: don't over-match "gbc"
    if (low.includes("cgb-acid")) return "CGB";
  }
  if (low.includes("cgb") && !low.includes("bully")) { // bully is DMG but mentions cgb?
    // Heuristic: many cgb roms have cgb in name
    if (low.includes("cgb")) return "CGB";
  }
  if (low.includes("dmg-acid")) return "DMG";
  return "DMG";
}

export function discoverRoms(searchRoots: string[]): DiscoveredRom[] {
  const roms: DiscoveredRom[] = [];
  const seen = new Set<string>();

  for (const root of searchRoots) {
    if (!fs.existsSync(root)) continue;
    function walk(dir: string) {
      const items = fs.readdirSync(dir, { withFileTypes: true });
      for (const it of items) {
        const abs = path.join(dir, it.name);
        if (it.isDirectory()) {
          // Skip .git, node_modules, dist
          if (it.name === ".git" || it.name === "node_modules" || it.name === "dist") continue;
          walk(abs);
        } else if (it.isFile()) {
          if (!/\.(gb|gbc)$/i.test(it.name)) continue;
          if (seen.has(abs)) continue;
          seen.add(abs);
          let bytes: Uint8Array;
          try { bytes = fs.readFileSync(abs); } catch { continue; }
          // skip obviously too small/truncated (< 1k) or boot ROMs
          if (bytes.length < 1024) continue;
          const rel = path.relative(process.cwd(), abs);
          roms.push({ path: abs, rel, suite: "unknown", model: inferModelFromPath(rel), bytes });
        }
      }
    }
    walk(root);
  }
  return roms;
}

export function loadManifests(romRoot: string): Map<string, any> {
  // returns map suiteName -> manifest
  const map = new Map<string, any>();
  if (!fs.existsSync(romRoot)) return map;
  const suites = fs.readdirSync(romRoot, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
  for (const s of suites) {
    const mfPath = path.join(romRoot, s, "manifest.json");
    if (fs.existsSync(mfPath)) {
      try {
        const j = JSON.parse(fs.readFileSync(mfPath, "utf-8"));
        map.set(s, j);
      } catch {}
    }
  }
  return map;
}

export function enrichWithManifest(roms: DiscoveredRom[], manifestMap: Map<string, any>, romRoot: string) {
  for (const rom of roms) {
    // Find which suite folder it belongs to
    const relativeToRoot = path.relative(romRoot, rom.path);
    const parts = relativeToRoot.split(path.sep);
    const suiteName = parts[0];
    const mf = manifestMap.get(suiteName);
    if (mf) {
      rom.suite = mf.suite ?? suiteName;
      // Try to find ROM entry for better model info
      const entry = mf.roms?.find((r: any) => relativeToRoot.endsWith(r.path) || rom.path.endsWith(r.path));
      if (entry) {
        rom.model = inferModelFromPath(rom.rel, entry.model);
      }
    } else {
      // infer from folder name
      if (parts.length > 1) rom.suite = suiteName;
    }
  }
}

export function findRunner(romPath: string): SuiteRunner {
  for (const r of ALL_RUNNERS) {
    if (r === genericRunner) continue; // defer
    if (r.detect(romPath)) return r;
  }
  return genericRunner;
}

export function sha1Bytes(bytes: Uint8Array): string {
  return crypto.createHash("sha1").update(bytes).digest("hex");
}

export interface HarnessRunOptions {
  searchRoots: string[];
  modelFilter?: GameBoyModel; // only DMG or CGB etc; if undefined, test all inferred
  suiteFilter?: string[]; // e.g., ["blargg", "mooneye"] lowercased
  maxRoms?: number; // limit for smoke
  verbose?: boolean;
}

export async function runHarness(opts: HarnessRunOptions) {
  const roms = discoverRoms(opts.searchRoots);
  const romRoot = opts.searchRoots.find(p => p.includes("tests/roms")) ?? opts.searchRoots[0];
  const manifests = loadManifests(romRoot ?? "tests/roms");
  if (romRoot) enrichWithManifest(roms, manifests, romRoot);

  let filtered = roms;
  if (opts.modelFilter) {
    filtered = filtered.filter(r => r.model === opts.modelFilter);
  }
  if (opts.suiteFilter && opts.suiteFilter.length > 0) {
    const wanted = new Set(opts.suiteFilter.map(s => s.toLowerCase()));
    filtered = filtered.filter(r => {
      const runner = findRunner(r.rel);
      const suiteLower = (r.suite ?? runner.name).toLowerCase();
      // allow blargg filter to match blargg runner even if suite is gameboy-test-roms
      if (wanted.has(runner.name.toLowerCase())) return true;
      if (wanted.has(suiteLower)) return true;
      // special smoke mapping
      if (wanted.has("mooneye-smoke") && runner.name === "Mooneye") return true;
      return false;
    });
  }
  if (opts.maxRoms && filtered.length > opts.maxRoms) filtered = filtered.slice(0, opts.maxRoms);

  // Sort for reproducibility
  filtered.sort((a, b) => a.rel.localeCompare(b.rel));

  type Result = { rom: DiscoveredRom; runner: SuiteRunner; res: any; passed: boolean; skipped?: boolean };
  const results: Result[] = [];

  for (const rom of filtered) {
    const runner = findRunner(rom.rel);
    let runnerResult: any;
    try {
      runnerResult = await runner.run(rom.bytes, rom.model, rom.rel);
    } catch (e: any) {
      runnerResult = { passed: false, reason: `runner-crash: ${e.message ?? e}`, skipped: false };
    }
    results.push({ rom, runner, res: runnerResult, passed: !!runnerResult.passed, skipped: !!runnerResult.skipped });
  }

  return { roms: filtered, results, manifests };
}
