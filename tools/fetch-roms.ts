#!/usr/bin/env tsx
/**
 * fetch-roms.ts — legally fetches redistributable GB test ROMs
 *
 * Per docs/third-party.md and docs/baseline.md.
 * - Shallow clones each upstream repo into /tmp/pocketwright-roms/<suite>
 * - Copies *.gb/*.gbc into tests/roms/<suite>/
 * - Generates manifest.json: {suite, repo, commit, date, license, roms: [{path, sha1, model, license}]}
 * - Never downloads boot ROMs or commercial ROMs
 * - Handles offline / DNS failure gracefully — creates empty manifest with note
 *
 * Usage:
 *   pnpm fetch-roms
 *   tsx tools/fetch-roms.ts [--clean]
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execSync, spawnSync } from "node:child_process";

type SuiteDef = {
  name: string; // folder name under tests/roms/
  repo: string;
  license: string;
  description: string;
  filter?: (relPath: string) => boolean; // include filter, default *.gb/*.gbc
  modelHint?: (relPath: string) => "DMG" | "CGB" | "AUTO";
};

const SUITES: SuiteDef[] = [
  {
    name: "blargg",
    repo: "https://github.com/retrio/gb-test-roms",
    license: "Mixed permissive (Blargg original, MIT-like for aggregate) — see upstream LICENSE",
    description: "Blargg cpu_instrs, instr_timing, mem_timing, oam_bug, dmg_sound, cgb_sound etc.",
  },
  {
    name: "mooneye",
    repo: "https://github.com/Gekkio/mooneye-test-suite",
    license: "MIT",
    description: "Mooneye Test Suite acceptance/, emulator-only/, misc/",
  },
  {
    name: "samesuite",
    repo: "https://github.com/LIJI32/SameSuite",
    license: "MIT",
    description: "SameSuite APU/PPU/DMA/SGB — requires PCM feature for audio",
  },
  {
    name: "dmg-acid2",
    repo: "https://github.com/mattcurrie/dmg-acid2",
    license: "MIT",
    description: "dmg-acid2 framebuffer reference — MIT",
  },
  {
    name: "cgb-acid2",
    repo: "https://github.com/mattcurrie/cgb-acid2",
    license: "MIT",
    description: "cgb-acid2 framebuffer reference — MIT",
  },
  {
    name: "cgb-acid-hell",
    repo: "https://github.com/mattcurrie/cgb-acid-hell",
    license: "MIT",
    description: "cgb-acid-hell demanding mid-scanline writes — MIT",
  },
  {
    name: "mealybug",
    repo: "https://github.com/mattcurrie/mealybug-tearoom-tests",
    license: "MIT",
    description: "Mealybug Tearoom PPU timing — MIT",
  },
  {
    name: "gameboy-test-roms",
    repo: "https://github.com/c-sp/gameboy-test-roms",
    license: "MIT (aggregate; contains MIT/public-domain ROMs) — see https://github.com/c-sp/gameboy-test-roms",
    description: "c-sp aggregate of 10+ suites including Blargg, Mooneye, Bully, etc.",
  },
  {
    name: "wilbertpol",
    repo: "https://github.com/wilbertpol/mooneye-gb",
    license: "MIT",
    description: "Wilbert Pol timer/PPU extended Mooneye-GB ops — MIT",
  },
  {
    name: "gambatte",
    repo: "https://github.com/pokemon-speedrunning/gambatte-core",
    license: "GPL-2.0 (behavioural reference only, not linked)",
    description: "Gambatte test suite (optional)",
  },
];

const ROOT = path.resolve(import.meta.dirname ? path.dirname(new URL(import.meta.url).pathname) + "/.." : process.cwd());
const TESTS_ROMS = path.join(ROOT, "tests", "roms");
const TMP_BASE = "/tmp/pocketwright-roms";

function sha1File(filePath: string): string {
  const data = fs.readFileSync(filePath);
  return crypto.createHash("sha1").update(data).digest("hex");
}

function isGbFile(p: string): boolean {
  return /\.(gb|gbc)$/i.test(p);
}

function inferModel(rel: string, suite: string): "DMG" | "CGB" | "SGB" | "AUTO" {
  const low = rel.toLowerCase();
  if (low.endsWith(".gbc") || low.includes("cgb") || suite.includes("cgb")) return "CGB";
  if (low.includes("sgb")) return "SGB" as any;
  // dmg-acid2 is DMG, cgb-acid2 is CGB etc.
  if (suite === "dmg-acid2") return "DMG";
  if (suite.startsWith("cgb-")) return "CGB";
  return "AUTO";
}

function run(cmd: string, opts: { cwd?: string } = {}): { ok: boolean; stdout: string; stderr: string; code: number } {
  try {
    const out = execSync(cmd, { cwd: opts.cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 });
    return { ok: true, stdout: out, stderr: "", code: 0 };
  } catch (e: any) {
    return { ok: false, stdout: e.stdout?.toString() ?? "", stderr: e.stderr?.toString() ?? e.message, code: e.status ?? 1 };
  }
}

async function fetchSuite(def: SuiteDef, clean: boolean) {
  console.log(`\n== Suite: ${def.name} (${def.repo}) ==`);
  const destDir = path.join(TESTS_ROMS, def.name);
  if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });

  const tmpDir = path.join(TMP_BASE, def.name);
  if (clean && fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  let commit = "unknown";
  let cloned = false;

  // If tmp exists and has .git, try to get commit without network
  if (fs.existsSync(path.join(tmpDir, ".git"))) {
    const rev = run(`git rev-parse HEAD`, { cwd: tmpDir });
    if (rev.ok) commit = rev.stdout.trim();
    cloned = true;
    console.log(`  Using existing clone at ${tmpDir} (${commit.slice(0, 8)})`);
  }

  if (!cloned) {
    // Attempt shallow clone
    if (!fs.existsSync(TMP_BASE)) fs.mkdirSync(TMP_BASE, { recursive: true });
    console.log(`  Cloning --depth 1 ${def.repo} -> ${tmpDir} ...`);
    const result = spawnSync("git", ["clone", "--depth", "1", def.repo, tmpDir], { encoding: "utf-8", timeout: 120_000 });
    if (result.status !== 0) {
      console.warn(`  WARN: clone failed for ${def.name}: ${result.stderr?.slice(0, 500)}`);
      console.warn(`  -> Will create empty manifest; harness will report 0 ROMs for this suite.`);
      // Create empty manifest and continue
      writeManifest(destDir, def, "offline-no-clone", []);
      return { name: def.name, ok: false, reason: "clone-failed", romCount: 0 };
    }
    cloned = true;
    const rev = run(`git rev-parse HEAD`, { cwd: tmpDir });
    if (rev.ok) commit = rev.stdout.trim();
    console.log(`  Cloned @ ${commit.slice(0, 8)}`);
  } else {
    // Optionally pull latest? For reproducibility we keep existing
  }

  // Walk tmpDir for .gb/.gbc
  const roms: Array<{ rel: string; abs: string }> = [];
  function walk(dir: string) {
    const items = fs.readdirSync(dir, { withFileTypes: true });
    for (const it of items) {
      if (it.name === ".git") continue;
      const abs = path.join(dir, it.name);
      if (it.isDirectory()) walk(abs);
      else if (it.isFile() && isGbFile(it.name)) {
        const rel = path.relative(tmpDir, abs);
        if (def.filter && !def.filter(rel)) continue;
        roms.push({ rel, abs });
      }
    }
  }
  try {
    walk(tmpDir);
  } catch (e: any) {
    console.warn(`  walk error: ${e.message}`);
  }

  // Special handling: mealybug-tearoom-tests ships a zip
  if (roms.length === 0 && def.name === "mealybug") {
    const zipPath = path.join(tmpDir, "mealybug-tearoom-tests.zip");
    if (fs.existsSync(zipPath)) {
      console.log(`  Found zip ${zipPath}, attempting unzip...`);
      try {
        execSync(`unzip -o -q "${zipPath}" -d "${tmpDir}/_unzipped"`, { stdio: "ignore" });
        function walkUnzipped(dir: string) {
          const items = fs.readdirSync(dir, { withFileTypes: true });
          for (const it of items) {
            const abs = path.join(dir, it.name);
            if (it.isDirectory()) walkUnzipped(abs);
            else if (it.isFile() && isGbFile(it.name)) {
              roms.push({ rel: it.name, abs });
            }
          }
        }
        const uzDir = path.join(tmpDir, "_unzipped");
        if (fs.existsSync(uzDir)) walkUnzipped(uzDir);
        console.log(`  After unzip found ${roms.length} ROMs`);
      } catch (e: any) {
        console.warn(`  unzip failed: ${e.message}`);
      }
    }
  }

  // Special handling: c-sp/gameboy-test-roms release asset
  if (roms.length === 0 && def.name === "gameboy-test-roms") {
    const releaseAttempts = [
      "https://github.com/c-sp/gameboy-test-roms/releases/download/v7.0/gameboy-test-roms-v7.0.tar.gz",
      "https://github.com/c-sp/gameboy-test-roms/releases/download/7.0/gameboy-test-roms.zip",
      "https://github.com/c-sp/gameboy-test-roms/archive/refs/tags/v7.0.tar.gz",
    ];
    let downloaded = false;
    for (const url of releaseAttempts) {
      const destTar = path.join(tmpDir, `release.${url.endsWith(".zip") ? "zip" : "tar.gz"}`);
      if (fs.existsSync(destTar)) { downloaded = true; break; }
      console.log(`  Trying release download ${url} ...`);
      const curl = spawnSync("curl", ["-L", "--max-time", "30", "-o", destTar, url], { encoding: "utf-8", timeout: 35_000 });
      if (curl.status === 0 && fs.existsSync(destTar) && fs.statSync(destTar).size > 1000) {
        console.log(`  Downloaded ${destTar} (${fs.statSync(destTar).size} bytes)`);
        downloaded = true;
        try {
          if (destTar.endsWith(".zip")) execSync(`unzip -o -q "${destTar}" -d "${tmpDir}/_release"`, { stdio: "ignore" });
          else execSync(`tar -xzf "${destTar}" -C "${tmpDir}/_release" --strip-components=1 2>/dev/null || tar -xzf "${destTar}" -C "${tmpDir}" `, { stdio: "ignore" });
        } catch {}
        // re-walk _release
        try {
          function walkRel(dir: string) {
            const items = fs.readdirSync(dir, { withFileTypes: true });
            for (const it of items) {
              const abs = path.join(dir, it.name);
              if (it.isDirectory()) walkRel(abs);
              else if (it.isFile() && isGbFile(it.name)) roms.push({ rel: path.relative(tmpDir, abs), abs });
            }
          }
          const relDir = path.join(tmpDir, "_release");
          if (fs.existsSync(relDir)) walkRel(relDir);
          else walk(tmpDir);
        } catch {}
        break;
      } else {
        console.warn(`  download failed or empty for ${url}: ${curl.stderr?.slice(0, 200)}`);
      }
    }
    if (!downloaded) console.log(`  Release download not available offline — manifest will stay empty, fallback to shootout-reference used`);
  }

  if (roms.length === 0) {
    // For source-only repos that need rgbds/make, give helpful note
    if (["mooneye", "samesuite", "dmg-acid2", "cgb-acid2", "cgb-acid-hell", "gambatte", "wilbertpol"].includes(def.name)) {
      console.log(`  Note: ${def.name} contains source (.s/.asm) not prebuilt ROMs — requires RGBDS build. Keeping manifest empty (use shootout-reference fallback or build locally).`);
    }
  }

  console.log(`  Found ${roms.length} GB/GBC files`);

  // Copy into tests/roms/<suite>/ preserving subfolder? Flatten with relative path kept
  // Ensure dest subfolders exist
  const manifestRoms: any[] = [];
  for (const { rel, abs } of roms) {
    // Preserve subpath under suite
    const destPath = path.join(destDir, rel);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    try {
      fs.copyFileSync(abs, destPath);
    } catch (e: any) {
      console.warn(`  copy fail ${rel}: ${e.message}`);
      continue;
    }
    const sha1 = sha1File(destPath);
    const model = def.modelHint ? def.modelHint(rel) : inferModel(rel, def.name);
    manifestRoms.push({
      path: rel,
      sha1,
      model,
      license: def.license,
    });
  }

  writeManifest(destDir, def, commit, manifestRoms);
  console.log(`  Wrote ${manifestRoms.length} ROMs -> ${destDir}/manifest.json`);
  return { name: def.name, ok: true, commit, romCount: manifestRoms.length };
}

function writeManifest(destDir: string, def: SuiteDef, commit: string, roms: any[]) {
  const manifest = {
    suite: def.name,
    repo: def.repo,
    commit,
    date: new Date().toISOString(),
    license: def.license,
    description: def.description,
    roms,
    note: roms.length === 0 ? "0 ROMs — run pnpm fetch-roms to populate (network may have been unavailable, or filter excluded all). See tools/shootout-reference/testroms/ as fallback." : undefined,
  };
  fs.writeFileSync(path.join(destDir, "manifest.json"), JSON.stringify(manifest, null, 2));
}

async function main() {
  const args = process.argv.slice(2);
  const clean = args.includes("--clean");
  console.log(`Pocketwright ROM fetcher`);
  console.log(`Root: ${ROOT}`);
  console.log(`Dest: ${TESTS_ROMS}`);
  console.log(`Tmp:  ${TMP_BASE}`);
  if (clean) console.log(`Clean: true`);

  if (!fs.existsSync(TESTS_ROMS)) fs.mkdirSync(TESTS_ROMS, { recursive: true });

  // Also check existing shootout-reference cache as fallback note
  const shootoutDir = path.join(ROOT, "tools", "shootout-reference", "testroms");
  if (fs.existsSync(shootoutDir)) {
    console.log(`\nNote: shootout-reference cache exists at ${shootoutDir} — harness will use it as fallback if tests/roms/ empty.`);
  }

  const results: any[] = [];
  for (const suite of SUITES) {
    const r = await fetchSuite(suite, clean);
    results.push(r);
  }

  console.log(`\n=== Summary ===`);
  for (const r of results) {
    console.log(`${r.name.padEnd(20)} ${r.ok ? "ok" : "offline"} ${r.romCount ?? 0} roms ${r.commit ? "@"+String(r.commit).slice(0,8) : ""} ${r.reason ?? ""}`);
  }
  console.log(`\nDone. Manifests are JSON-serializable for harness + docs/third-party.md`);
  console.log(`If any suite shows 0 ROMs, re-run with network: pnpm fetch-roms`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
