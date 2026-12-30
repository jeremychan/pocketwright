#!/usr/bin/env node
/**
 * pocketwright CLI — headless ROM runner for testing and screenshots.
 *
 *   pocketwright info <rom>
 *   pocketwright run <rom> [--frames N] [--model DMG|CGB|SGB]
 *                          [--screenshot out.png] [--press start@60,a@120]
 *                          [--save-ram file.sav] [--load-ram file.sav]
 *   pocketwright test <rom> [--frames N] [--model ...]
 *   pocketwright bench <rom> [--frames N]
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { createHash } from "node:crypto";
import { GameBoy, type GameBoyModel } from "@pocketwright/core";
import { newSession, serveAgent, replayLog, loadAutosave } from "./agent-server.js";

function fail(msg: string): never {
  console.error(`pocketwright: ${msg}`);
  process.exit(2);
}

function parseArgs(argv: string[]) {
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq >= 0) flags.set(a.slice(2, eq), a.slice(eq + 1));
      else if (["realtime", "copilot", "no-copilot", "chat", "resume", "strict"].includes(a.slice(2))) flags.set(a.slice(2), "true");
      else flags.set(a.slice(2), argv[++i] ?? "true");
    }
  }
  return flags;
}

function pickModel(flags: Map<string, string>, rom: Uint8Array): GameBoyModel {
  const m = (flags.get("model") ?? "").toUpperCase();
  if (m === "DMG" || m === "CGB" || m === "SGB") return m;
  if (m) fail(`unknown model ${m} (DMG, CGB or SGB)`);
  if ((rom[0x143] ?? 0) & 0x80) return "CGB";
  if (rom[0x146] === 0x03 && rom[0x14b] === 0x33) return "SGB";
  return "DMG";
}

async function load(flags: Map<string, string>, path: string) {
  if (!existsSync(path)) fail(`no such ROM: ${path}`);
  const rom = new Uint8Array(readFileSync(path));
  const gb = new GameBoy({ model: pickModel(flags, rom) });
  await gb.loadRom(rom, path);
  const loadRam = flags.get("load-ram");
  if (loadRam && existsSync(loadRam)) gb.importSaveRam(new Uint8Array(readFileSync(loadRam)));
  return gb;
}

function runFrames(gb: GameBoy, frames: number, flags: Map<string, string>) {
  const presses = new Map<number, string[]>();
  for (const part of (flags.get("press") ?? "").split(",").filter(Boolean)) {
    const [button, frame] = part.split("@");
    const f = Number(frame ?? 0);
    presses.set(f, [...(presses.get(f) ?? []), button]);
  }
  for (let f = 0; f < frames; f++) {
    for (const b of presses.get(f) ?? []) gb.press(b);
    gb.runFrame();
    for (const b of presses.get(f) ?? []) gb.release(b);
  }
}

// Minimal PNG encoder (RGBA) — avoids an image dependency.
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(rgba: Uint8Array, width: number, height: number): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (1 + width * 4) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const HELP = `pocketwright — headless Game Boy runner (263/264 GBEmulatorShootout)

Usage:
  pocketwright info <rom>                      cartridge header facts
  pocketwright run <rom> [options]             run headless, print frame hash
  pocketwright test <rom> [options]            run, report serial test verdict
  pocketwright bench <rom> [--frames N]        frames/sec
  pocketwright serve [rom] [--port 8317]       agent server + spectator page
                                               (rom optional if exactly one
                                                .gb/.gbc in current directory)
                             [--record session.jsonl] [--realtime]
                            [--room code] [--copilot] [--chat] [--pace 1|max] [--strict]
                            [--stun stun:host:port,...]
  pocketwright replay <rom> <session.jsonl>    re-execute a recorded session,
                                               verify frame hashes

Options:
  --model DMG|CGB|SGB    default: from cartridge header
  --frames N             frames to run (run/test default 600, bench 3600)
  --screenshot out.png   write final frame as PNG (SGB: full border frame)
  --press start@60,a@90  press buttons at given frames
  --load-ram file.sav    restore battery RAM before running
  --save-ram file.sav    write battery RAM after running
  --port N               serve port (default 8317)
  --record file.jsonl    serve: log every agent command for replay
  --realtime             serve: advance at 59.7fps instead of on command
  --room code            serve: drop-in room code for spectator link
  --copilot              serve: allow spectator joypad inputs (human intervention; off by default)
  --chat                 serve: allow spectators to chat to the agent (hint channel; off by default)
  --pace N|max           serve: cap macro/step execution at Nx realtime
                         (1 = watchable game speed; default max = turbo)
  --strict               serve: strict run category — forces --pace 1,
                         one intent primitive per /macro call (press,
                         walk, hold/repeat-until); multi-step macros
                         and --pace >1 rejected. Copilot/chat still
                         allowed but counted; clean run omits both
  --stun urls            serve: comma-separated STUN urls for WebRTC
                         spectators behind NAT (TURN not bundled)
  --autosave file        serve: periodically save whole-machine state
                         + run stats to file (atomic write)
  --autosave-interval s  serve: autosave period, seconds (default 30)
  --resume               serve: with --autosave, restore state/stats
                         from the autosave file if it exists
`;

async function main() {
  const [cmd, maybeRom, ...rest0] = process.argv.slice(2);
  // serve with no ROM: use the only .gb/.gbc/.sgb in the current
  // directory, so `pocketwright serve --realtime` just works where
  // the ROM lives. Ambiguity is an error listing candidates.
  let romPath = maybeRom;
  let rest = rest0;
  if (cmd === "serve" && (!maybeRom || maybeRom.startsWith("--"))) {
    rest = maybeRom ? [maybeRom, ...rest0] : rest0;
    const roms = readdirSync(process.cwd()).filter((f) => /\.(gb|gbc|sgb)$/i.test(f)).sort();
    if (roms.length === 1) romPath = roms[0];
    else if (roms.length === 0) fail("no ROM given and no .gb/.gbc file in current directory");
    else fail(`multiple ROMs in current directory, name one:\n  ${roms.join("\n  ")}`);
  }
  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") {
    console.log(HELP);
    return;
  }
  if (!romPath) fail(`usage: pocketwright ${cmd} <rom>`);
  const flags = parseArgs(rest);
  if (cmd === "serve") {
    if (!existsSync(romPath)) fail(`no such ROM: ${romPath}`);
    const session = await newSession(romPath, flags.get("model"), flags.get("record"));
    const autosave = flags.get("autosave");
    if (flags.has("resume")) {
      if (!autosave) fail("--resume needs --autosave <file>");
      if (existsSync(autosave)) {
        const r = loadAutosave(session, autosave);
        console.log(`resumed autosave ${autosave}: frame ${r.frame}, saved ${r.savedAt}`);
      } else {
        console.log(`no autosave at ${autosave} yet; starting fresh`);
      }
    }
    const pace = (() => {
      const v = flags.get("pace");
      if (v === undefined) return undefined;
      if (v === "max") return Infinity;
      const n = Number(v);
      if (!Number.isFinite(n) || n <= 0 || n > 100) fail(`--pace must be a number 0-100 or max, got ${v}`);
      return n;
    })();
    if (flags.has("strict") && pace !== undefined && pace !== 1)
      fail(`--strict forces realtime pace 1; --pace ${flags.get("pace")} is assisted category (drop --strict or use --pace 1)`);
    serveAgent(session, Number(flags.get("port") ?? 8317), {
      realtime: flags.has("realtime"),
      copilot: flags.has("copilot") && !flags.has("no-copilot"),
      chat: flags.has("chat"),
      strict: flags.has("strict"),
      pace,
      room: flags.get("room"),
      stun: flags.get("stun")?.split(",").map((u) => u.trim()).filter(Boolean),
      autosave,
      autosaveIntervalMs: flags.get("autosave-interval")
        ? Number(flags.get("autosave-interval")) * 1000 : undefined,
    });
    return;
  }
  if (cmd === "replay") {
    const logPath = rest.find((a) => !a.startsWith("--"));
    if (!logPath) fail("usage: pocketwright replay <rom> <session.jsonl>");
    const r = await replayLog(romPath, logPath);
    console.log(`replayed ${r.commands} commands to frame ${r.frame}, final hash ${r.hash}, mismatches ${r.mismatches}`);
    if (r.mismatches) process.exit(1);
    return;
  }
  const gb = await load(flags, romPath);

  if (cmd === "info") {
    console.log(JSON.stringify({ model: gb.model, ...gb.cartridgeInfo() }, null, 2));
    return;
  }
  if (cmd === "bench") {
    const frames = Number(flags.get("frames") ?? 3600);
    const t0 = performance.now();
    runFrames(gb, frames, flags);
    const secs = (performance.now() - t0) / 1000;
    console.log(`${frames} frames in ${secs.toFixed(2)}s = ${(frames / secs).toFixed(0)} fps (${(frames / secs / 59.7275).toFixed(1)}x realtime)`);
    return;
  }
  if (cmd === "run" || cmd === "test") {
    const frames = Number(flags.get("frames") ?? 600);
    runFrames(gb, frames, flags);
    const shot = flags.get("screenshot");
    if (shot) {
      const sgb = gb.model === "SGB";
      writeFileSync(shot, encodePng(sgb ? gb.framebufferSGB() : gb.framebuffer(), sgb ? 256 : 160, sgb ? 224 : 144));
      console.log(`screenshot: ${shot}`);
    }
    const saveRam = flags.get("save-ram");
    if (saveRam) {
      const ram = gb.exportSaveRam();
      writeFileSync(saveRam, ram);
      console.log(`save RAM: ${saveRam} (${ram.length} bytes)`);
    }
    const hash = createHash("sha1").update(gb.framebuffer()).digest("hex").slice(0, 16);
    console.log(`model=${gb.model} frames=${frames} framebuffer-sha1=${hash}`);
    const serial = gb.serialOutput().trim();
    if (serial) console.log(`serial:\n${serial}`);
    if (cmd === "test") {
      if (/passed/i.test(serial) && !/failed/i.test(serial)) { console.log("PASS"); return; }
      console.log(/failed/i.test(serial) ? "FAIL" : "no serial verdict (Blargg-style ROMs report over serial; try --screenshot)");
      process.exit(1);
    }
    return;
  }
  fail(`unknown command ${cmd}\n${HELP}`);
}

main().catch((e) => fail(e?.message ?? String(e)));
