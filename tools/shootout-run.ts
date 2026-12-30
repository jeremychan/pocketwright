#!/usr/bin/env bun
/**
 * GBEmulatorShootout-equivalent runner for Pocketwright.
 *
 * Scoring mirrors tools/shootout-reference (energeticbark/GBEmulatorShootout):
 * run each ROM on its model, poll the 160x144 screen, and PASS as soon as it
 * matches a reference PNG under util.compareImage semantics (grayscale,
 * every pixel within 50). Upstream (emulator.py Emulator.run) polls every
 * 0.1s of wall time while elapsed < runtime/speed + startup_time + 5.0,
 * where startup_time defaults to 1.0s in the Emulator base class (DocBoy,
 * the 258/261 comparator, also uses 1) and speed is 1.0 for realtime
 * emulators. Pocketwright starts at boot-ROM exit like DocBoy, so the
 * faithful emulated budget is runtime + 1 + 5 seconds; that is the
 * default here (--extra overrides the startup+5 allowance for
 * experiments). The previous default of runtime + 2s was stricter than
 * upstream by 4s and failed tests whose correct completion time
 * (verified frame-identical against SameBoy) exceeds runtime + 2:
 * cpu_instrs 09 completes at 9.18s vs runtime 7, 11 at 17.63s vs 13,
 * rtc3test-3 at 25.13s vs 20. We check every emulated frame rather
 * than every 0.1s, which is only more lenient for sub-0.1s transient
 * pass screens; upstream's final poll can also land up to 0.1s past
 * the deadline, which we do not model.
 *
 * Why not the old accuracy CLI: it walks tests/roms AND the shootout
 * reference tree (duplicate ROMs), runs everything sequentially in one
 * process, and several suite runners burn fixed huge frame budgets with
 * no early exit -- hence the 900s timeout. This runner uses the exact
 * shootout manifest (tools/shootout/tests.json, regenerate with
 * tools/shootout/gen-manifest.py), early-exits on the first matching
 * frame, shards across worker processes, and caches per-commit results.
 *
 * Usage:
 *   bun tools/shootout-run.ts [--suite blargg,mooneye] [--model DMG|CGB|SGB]
 *       [--filter substring] [--jobs N] [--extra seconds]
 *       [--out results.json] [--no-cache] [--list]
 *
 * ROMs/reference PNGs come from the gitignored local reference checkout
 * (tools/shootout-reference/); the manifest itself is committed metadata.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { GameBoy } from "../packages/core/src/gameboy.js";
import { decodePNGFile } from "../packages/core/src/harness/png-util.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FPS = 4194304 / 70224; // 59.7275
// Upstream Emulator.run budget: runtime/speed + startup_time + 5.0
// wall seconds, speed=1, startup_time default 1.0 (DocBoy: 1).
const UPSTREAM_STARTUP_SEC = 1.0;
const UPSTREAM_SLACK_SEC = 5.0;
const DEFAULT_EXTRA_SEC = UPSTREAM_STARTUP_SEC + UPSTREAM_SLACK_SEC;

interface ShootoutTest {
  suite: string;
  name: string;
  rom: string;
  model: "DMG" | "CGB" | "SGB";
  runtime: number;
  pcm: boolean;
  results: string[];
  failResults: string[];
}

interface TestResult {
  name: string;
  suite: string;
  model: string;
  result: "PASS" | "FAIL" | "INFO" | "ERROR";
  frame: number; // frame at match, or frames run
  bestDiffPixels: number; // min over frames of pixels with gray diff > 50 (-1 n/a)
  ms: number;
  error?: string;
}

function grayOf(rgba: Uint8Array): Uint8Array {
  const n = rgba.length / 4;
  const g = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    g[i] = (rgba[i * 4] * 299 + rgba[i * 4 + 1] * 587 + rgba[i * 4 + 2] * 114) / 1000;
  }
  return g;
}

/** Count pixels whose grayscale diff exceeds 50; abort once count > limit. */
function diffPixels(fb: Uint8Array, refGray: Uint8Array, limit: number): number {
  let diff = 0;
  const n = refGray.length;
  for (let i = 0; i < n; i++) {
    const g = (fb[i * 4] * 299 + fb[i * 4 + 1] * 587 + fb[i * 4 + 2] * 114) / 1000;
    if (Math.abs(g - refGray[i]) > 50) {
      diff++;
      if (diff > limit) return diff;
    }
  }
  return diff;
}

async function runTest(t: ShootoutTest, extraSec: number): Promise<TestResult> {
  const t0 = Date.now();
  const base = { name: t.name, suite: t.suite, model: t.model };
  try {
    const refs = t.results.map((r) => grayOf(decodePNGFile(path.join(root, r)).data));
    const romBytes = new Uint8Array(fs.readFileSync(path.join(root, t.rom)));
    const gb = new GameBoy({ model: t.model });
    await gb.loadRom(romBytes, t.rom);
    const maxFrames = Math.ceil((t.runtime + extraSec) * FPS);
    let best = Number.POSITIVE_INFINITY;
    for (let f = 1; f <= maxFrames; f++) {
      gb.runFrame();
      if (refs.length === 0) continue;
      const fb = gb.framebuffer();
      for (const ref of refs) {
        const d = diffPixels(fb, ref, best === 0 ? 0 : Math.min(best, 4096));
        if (d < best) best = d;
        if (d === 0) {
          return { ...base, result: "PASS", frame: f, bestDiffPixels: 0, ms: Date.now() - t0 };
        }
      }
    }
    if (refs.length === 0) {
      return { ...base, result: "INFO", frame: maxFrames, bestDiffPixels: -1, ms: Date.now() - t0 };
    }
    return { ...base, result: "FAIL", frame: maxFrames, bestDiffPixels: best, ms: Date.now() - t0 };
  } catch (e) {
    return {
      ...base,
      result: "ERROR",
      frame: 0,
      bestDiffPixels: -1,
      ms: Date.now() - t0,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

interface Args {
  suites?: Set<string>;
  model?: string;
  filter?: string;
  jobs: number;
  extra: number;
  out?: string;
  cache: boolean;
  list: boolean;
  worker?: { index: number; count: number };
  todo?: string;
}

function parseArgs(argv: string[]): Args {
  const a: Args = { jobs: 3, extra: DEFAULT_EXTRA_SEC, cache: true, list: false };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === "--suite") a.suites = new Set(argv[++i].split(","));
    else if (v === "--model") a.model = argv[++i].toUpperCase();
    else if (v === "--filter") a.filter = argv[++i];
    else if (v === "--jobs") a.jobs = Math.max(1, Number(argv[++i]));
    else if (v === "--extra") a.extra = Number(argv[++i]);
    else if (v === "--out") a.out = argv[++i];
    else if (v === "--todo") a.todo = argv[++i];
    else if (v === "--no-cache") a.cache = false;
    else if (v === "--list") a.list = true;
    else if (v === "--worker") {
      const [index, count] = argv[++i].split("/").map(Number);
      a.worker = { index, count };
    } else throw new Error(`unknown arg ${v}`);
  }
  return a;
}

function select(tests: ShootoutTest[], a: Args): ShootoutTest[] {
  return tests.filter(
    (t) =>
      (!a.suites || a.suites.has(t.suite)) &&
      (!a.model || t.model === a.model) &&
      (!a.filter || t.name.includes(a.filter)),
  );
}

function gitHead(): string {
  try {
    const head = fs.readFileSync(path.join(root, ".git", "HEAD"), "utf8").trim();
    if (head.startsWith("ref: ")) {
      return fs.readFileSync(path.join(root, ".git", head.slice(5)), "utf8").trim();
    }
    return head;
  } catch {
    return "unknown";
  }
}

async function runShard(tests: ShootoutTest[], a: Args): Promise<TestResult[]> {
  const mine = a.worker
    ? tests.filter((_, i) => i % a.worker!.count === a.worker!.index)
    : tests;
  const results: TestResult[] = [];
  for (const t of mine) {
    const r = await runTest(t, a.extra);
    results.push(r);
    if (a.worker) console.log(JSON.stringify(r));
    else console.log(`${r.result} ${r.name} frame=${r.frame} bestDiff=${r.bestDiffPixels} ${r.ms}ms`);
  }
  return results;
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const manifest: ShootoutTest[] = JSON.parse(
    fs.readFileSync(path.join(root, "tools/shootout/tests.json"), "utf8"),
  );
  const tests = select(manifest, a);
  if (a.list) {
    for (const t of tests) console.log(`${t.suite} ${t.model} ${t.runtime}s ${t.name}`);
    console.log(`${tests.length} tests`);
    return;
  }
  if (a.worker) {
    await runShard(tests, a);
    return;
  }

  // Cache: keyed by HEAD ref + extra seconds; any commit invalidates.
  const cachePath = path.join(root, "tools/shootout/.cache.json");
  const cacheKey = `${gitHead()}|extra=${a.extra}`;
  let cache: Record<string, TestResult> = {};
  if (a.cache && fs.existsSync(cachePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8"));
      if (parsed.key === cacheKey) cache = parsed.results;
    } catch { /* corrupt cache: rerun */ }
  }
  const todo = tests.filter((t) => !cache[t.name]);
  console.log(`${tests.length} tests selected, ${tests.length - todo.length} cached, ${todo.length} to run, jobs=${a.jobs}`);

  const fresh: TestResult[] = [];
  if (todo.length > 0 && a.jobs > 1) {
    // Shard the todo list (not the full selection) across workers.
    const todoFile = path.join(root, `tools/shootout/.todo-${process.pid}.json`);
    fs.writeFileSync(todoFile, JSON.stringify(todo));
    const jobs = Math.min(a.jobs, todo.length);
    await Promise.all(
      Array.from({ length: jobs }, (_, i) =>
        new Promise<void>((resolve, reject) => {
          const child = spawn(
            process.execPath,
            [fileURLToPath(import.meta.url), "--worker", `${i}/${jobs}`, "--extra", String(a.extra), "--todo", todoFile],
            { cwd: root, stdio: ["ignore", "pipe", "inherit"] },
          );
          let buf = "";
          child.stdout.on("data", (chunk: Buffer) => {
            buf += chunk.toString();
            let nl;
            while ((nl = buf.indexOf("\n")) >= 0) {
              const line = buf.slice(0, nl);
              buf = buf.slice(nl + 1);
              if (!line.trim()) continue;
              const r = JSON.parse(line) as TestResult;
              fresh.push(r);
              console.log(`${r.result} ${r.name} frame=${r.frame} bestDiff=${r.bestDiffPixels} ${r.ms}ms`);
            }
          });
          child.on("error", reject);
          child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`worker ${i} exit ${code}`))));
        }),
      ),
    );
    fs.rmSync(todoFile, { force: true });
  } else if (todo.length > 0) {
    fresh.push(...(await runShard(todo, a)));
  }

  for (const r of fresh) cache[r.name] = r;
  if (a.cache) fs.writeFileSync(cachePath, JSON.stringify({ key: cacheKey, results: cache }));

  const results = tests.map((t) => cache[t.name]).filter(Boolean);
  const bySuite = new Map<string, { pass: number; fail: number; info: number; error: number }>();
  for (const r of results) {
    const s = bySuite.get(r.suite) ?? { pass: 0, fail: 0, info: 0, error: 0 };
    if (r.result === "PASS") s.pass++;
    else if (r.result === "FAIL") s.fail++;
    else if (r.result === "INFO") s.info++;
    else s.error++;
    bySuite.set(r.suite, s);
  }
  console.log("\nPer-suite (PASS / total, INFO/ERROR noted):");
  let pass = 0, total = 0;
  for (const [suite, s] of [...bySuite.entries()].sort()) {
    const n = s.pass + s.fail + s.info + s.error;
    console.log(`  ${suite}: ${s.pass}/${n}${s.info ? ` info=${s.info}` : ""}${s.error ? ` error=${s.error}` : ""}`);
    pass += s.pass;
    total += n;
  }
  const dmgCgb = results.filter((r) => r.model !== "SGB");
  const dmgCgbPass = dmgCgb.filter((r) => r.result === "PASS").length;
  const dmgCgbInfo = dmgCgb.filter((r) => r.result === "INFO").length;
  const dmgCgbFail = dmgCgb.filter((r) => r.result === "FAIL").length;
  console.log(`  TOTAL selected: ${pass}/${total}`);
  // Upstream headline (build.py/main.py): passed = count(result != FAIL),
  // denominator = tests the emulator actually ran. INFO tests (no pass or
  // fail reference image: acid/which x2, daid/rom_and_ram) therefore count
  // in the numerator for every emulator; they can never PASS or FAIL
  // (test.py checkResult/getDefaultResult). DocBoy's 258/261 is thus
  // 255 PASS + 3 INFO + 3 FAIL over DMG+CGB (its startProcess returns
  // None for SGB, so the 3 SGB tests are not in its denominator;
  // SGB-capable emulators are scored /264). Pocketwright has an SGB
  // model, so both headlines are reported: DMG+CGB for the DocBoy
  // comparison and the full /264 basis.
  console.log(
    `  DMG+CGB upstream headline (non-FAIL/total): ${dmgCgbPass + dmgCgbInfo}/${dmgCgb.length}` +
      `  [PASS=${dmgCgbPass} INFO=${dmgCgbInfo} FAIL=${dmgCgbFail}]`,
  );
  // Pocketwright now has an SGB model, so the full upstream headline
  // includes the SGB rows (denominator 264, like SameBoy/mGBA/bgb).
  const allPass = results.filter((r) => r.result === "PASS").length;
  const allInfo = results.filter((r) => r.result === "INFO").length;
  const allFail = results.filter((r) => r.result === "FAIL").length;
  console.log(
    `  Full upstream headline incl. SGB (non-FAIL/total): ${allPass + allInfo}/${results.length}` +
      `  [PASS=${allPass} INFO=${allInfo} FAIL=${allFail}]`,
  );
  if (a.out) {
    fs.writeFileSync(
      path.resolve(a.out),
      JSON.stringify({ head: gitHead(), extra: a.extra, results }, null, 1),
    );
    console.log(`wrote ${a.out}`);
  }
}

const cliArgs = parseArgs(process.argv.slice(2));
if (cliArgs.todo) {
  const todo: ShootoutTest[] = JSON.parse(fs.readFileSync(cliArgs.todo, "utf8"));
  await runShard(todo, cliArgs);
} else {
  await main();
}
