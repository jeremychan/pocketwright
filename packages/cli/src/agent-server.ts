/**
 * Agent observability server: an agent drives the emulator over HTTP,
 * a human watches side by side (live screen + command feed) in the
 * spectator page. Deterministic by default: frames advance only when
 * a command says so. Every command is logged with its frame number
 * (JSONL replay file) and broadcast over SSE.
 *
 *   pocketwright serve game.gb [--port 8317] [--record session.jsonl]
 *                              [--realtime]
 *
 * Agent API:
 *   POST /press   {button, frames?}  hold button, optionally step N frames then release
 *   POST /release {button}
 *   POST /step    {frames}           advance N frames (default 1)
 *   POST /load    {path}             load a ROM from a server-local path (resets session)
 *   GET  /screen.png                 current frame
 *   GET  /state                      frame, hash, title, model, pc/sp, held buttons
 *   GET  /events                     SSE: {type:"frame"|"command"|"state", ...}
 *   GET  /                           spectator page
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, appendFileSync, writeFileSync, existsSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { createHash } from "node:crypto";
import { GameBoy, type GameBoyModel } from "@pocketwright/core";

const BUTTONS = ["up", "down", "left", "right", "a", "b", "start", "select"];

// --- PNG (same minimal encoder as the CLI) ---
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
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
export function encodePng(rgba: Uint8Array, width: number, height: number): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++)
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (1 + width * 4) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function pickModel(rom: Uint8Array, override?: string): GameBoyModel {
  const m = (override ?? "").toUpperCase();
  if (m === "DMG" || m === "CGB" || m === "SGB") return m;
  if ((rom[0x143] ?? 0) & 0x80) return "CGB";
  if (rom[0x146] === 0x03 && rom[0x14b] === 0x33) return "SGB";
  return "DMG";
}

export interface AgentSession {
  gb: GameBoy;
  romPath: string;
  frame: number;
  held: Set<string>;
  recordPath?: string;
  listeners: Set<ServerResponse>;
}

export async function newSession(romPath: string, model?: string, recordPath?: string): Promise<AgentSession> {
  const rom = new Uint8Array(readFileSync(romPath));
  const gb = new GameBoy({ model: pickModel(rom, model) });
  await gb.loadRom(rom, romPath);
  const s: AgentSession = { gb, romPath, frame: 0, held: new Set(), recordPath, listeners: new Set() };
  if (recordPath) {
    writeFileSync(recordPath, JSON.stringify({
      type: "session", rom: romPath, model: gb.model,
      title: gb.cartridgeInfo().title, startedAt: new Date().toISOString(),
    }) + "\n");
  }
  return s;
}

export function frameHash(gb: GameBoy): string {
  return createHash("sha1").update(gb.framebuffer()).digest("hex").slice(0, 16);
}

function screenPng(s: AgentSession): Buffer {
  const sgb = s.gb.model === "SGB";
  return encodePng(sgb ? s.gb.framebufferSGB() : s.gb.framebuffer(), sgb ? 256 : 160, sgb ? 224 : 144);
}

function stateOf(s: AgentSession) {
  return {
    frame: s.frame, hash: frameHash(s.gb), model: s.gb.model,
    title: s.gb.cartridgeInfo().title, rom: s.romPath,
    pc: s.gb.cpu.pc, sp: s.gb.cpu.sp, held: [...s.held],
  };
}

function broadcast(s: AgentSession, event: unknown) {
  const line = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of s.listeners) res.write(line);
}

function broadcastFrame(s: AgentSession) {
  if (!s.listeners.size) return;
  broadcast(s, {
    type: "frame", frame: s.frame, hash: frameHash(s.gb),
    width: s.gb.model === "SGB" ? 256 : 160, height: s.gb.model === "SGB" ? 224 : 144,
    png: screenPng(s).toString("base64"),
  });
}

/** Apply one agent command, log it, broadcast it. Returns result state. */
export function applyCommand(s: AgentSession, cmd: Record<string, unknown>) {
  const at = s.frame;
  const action = String(cmd.action ?? "");
  if (action === "press" || action === "release") {
    const button = String(cmd.button ?? "").toLowerCase();
    if (!BUTTONS.includes(button)) throw new Error(`unknown button ${button} (${BUTTONS.join("/")})`);
    if (action === "press") { s.gb.press(button); s.held.add(button); }
    else { s.gb.release(button); s.held.delete(button); }
    const frames = Math.max(0, Math.min(36000, Number(cmd.frames ?? 0) | 0));
    if (action === "press" && frames > 0) {
      for (let i = 0; i < frames; i++) { s.gb.runFrame(); s.frame++; }
      s.gb.release(button); s.held.delete(button);
    }
  } else if (action === "step") {
    const frames = Math.max(0, Math.min(36000, Number(cmd.frames ?? 1) | 0));
    for (let i = 0; i < frames; i++) { s.gb.runFrame(); s.frame++; }
  } else {
    throw new Error(`unknown action ${action} (press/release/step)`);
  }
  const entry = { type: "command", at, ...cmd, frame: s.frame, hash: frameHash(s.gb), ts: new Date().toISOString() };
  if (s.recordPath) appendFileSync(s.recordPath, JSON.stringify(entry) + "\n");
  broadcast(s, entry);
  broadcastFrame(s);
  return stateOf(s);
}

const SPECTATOR = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pocketwright — watch an agent play</title>
<style>
  :root{color-scheme:dark} body{margin:0;font:15px/1.5 system-ui,sans-serif;background:#101418;color:#e8ecef}
  header{padding:16px 20px 0} h1{font-size:20px;margin:0} h1 span{color:#8fd18b}
  main{display:flex;gap:16px;padding:16px 20px;flex-wrap:wrap}
  #screen{width:min(92vw,560px);image-rendering:pixelated;background:#0a0d10;border:1px solid #2a343d;border-radius:8px}
  #feed{flex:1;min-width:300px;max-height:75vh;overflow:auto;background:#0a0d10;border:1px solid #2a343d;border-radius:8px;padding:10px 14px;font-family:ui-monospace,monospace;font-size:13px}
  #feed div{padding:2px 0;border-bottom:1px solid #1b232b}
  .cmd{color:#8fd18b}.meta{color:#9fb0bc}
  button{background:#1b232b;color:#e8ecef;border:1px solid #33404c;border-radius:6px;padding:7px 12px;font:inherit;cursor:pointer}
</style></head><body>
<header><h1>Pocket<span>wright</span> — agent spectator</h1>
<p class="meta" id="meta">connecting…</p></header>
<main>
  <div><img id="screen" alt="live emulator screen"><br><br>
  <button id="shot">Grab screenshot</button></div>
  <div id="feed" aria-live="polite"></div>
</main>
<script>
const feed=document.getElementById("feed"), img=document.getElementById("screen"), meta=document.getElementById("meta");
const es=new EventSource("/events");
es.onmessage=(e)=>{
  const ev=JSON.parse(e.data);
  if(ev.type==="frame"){ img.src="data:image/png;base64,"+ev.png;
    meta.textContent="frame "+ev.frame+" · hash "+ev.hash; }
  if(ev.type==="command"){
    const d=document.createElement("div");
    const what=ev.action+(ev.button?" "+ev.button:"")+(ev.frames?" ×"+ev.frames+"f":"");
    d.innerHTML='<span class="meta">'+ev.ts.slice(11,19)+' f'+ev.at+'→'+ev.frame+'</span> <span class="cmd">'+what+'</span> <span class="meta">'+ev.hash+'</span>';
    feed.prepend(d);
  }
  if(ev.type==="state") meta.textContent=ev.title+" · "+ev.model+" · frame "+ev.frame+" · hash "+ev.hash;
};
document.getElementById("shot").onclick=()=>{
  const a=document.createElement("a"); a.href="/screen.png"; a.download="pocketwright-frame.png"; a.click();
};
</script></body></html>`;

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => { data += c; if (data.length > 1_000_000) req.destroy(); });
    req.on("end", () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new Error("body must be JSON")); }
    });
    req.on("error", reject);
  });
}

function json(res: ServerResponse, code: number, obj: unknown) {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(obj));
}

export function serveAgent(session: AgentSession, port: number, realtime = false) {
  let s = session;
  let timer: ReturnType<typeof setInterval> | undefined;
  if (realtime) {
    timer = setInterval(() => { s.gb.runFrame(); s.frame++; broadcastFrame(s); }, 1000 / 59.7275);
  }
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, { "content-type": "text/html" }); return res.end(SPECTATOR);
      }
      if (req.method === "GET" && url.pathname === "/screen.png") {
        res.writeHead(200, { "content-type": "image/png" }); return res.end(screenPng(s));
      }
      if (req.method === "GET" && url.pathname === "/state") return json(res, 200, stateOf(s));
      if (req.method === "GET" && url.pathname === "/events") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        s.listeners.add(res);
        res.write(`data: ${JSON.stringify({ type: "state", ...stateOf(s) })}\n\n`);
        broadcastFrame(s);
        req.on("close", () => s.listeners.delete(res));
        return;
      }
      if (req.method === "POST" && ["/press", "/release", "/step"].includes(url.pathname)) {
        const body = await readBody(req);
        return json(res, 200, applyCommand(s, { action: url.pathname.slice(1), ...body }));
      }
      if (req.method === "POST" && url.pathname === "/load") {
        const body = await readBody(req);
        const path = String(body.path ?? "");
        if (!path || !existsSync(path)) return json(res, 400, { error: `no such ROM: ${path}` });
        const listeners = s.listeners;
        s = await newSession(path, body.model ? String(body.model) : undefined, s.recordPath);
        s.listeners = listeners;
        broadcast(s, { type: "state", ...stateOf(s) });
        broadcastFrame(s);
        return json(res, 200, stateOf(s));
      }
      return json(res, 404, { error: "not found", routes: ["GET /", "GET /screen.png", "GET /state", "GET /events", "POST /press", "POST /release", "POST /step", "POST /load"] });
    } catch (e) {
      return json(res, 400, { error: e instanceof Error ? e.message : String(e) });
    }
  });
  server.listen(port, () => {
    console.log(`pocketwright agent server: http://localhost:${port}/  (spectator)`);
    console.log(`  ROM ${s.romPath} · ${s.gb.model} · ${s.gb.cartridgeInfo().title}`);
    console.log(`  agent API: POST /press /release /step /load · GET /screen.png /state /events`);
    if (s.recordPath) console.log(`  recording commands to ${s.recordPath}`);
    if (realtime) console.log(`  realtime mode: frames advance at 59.7fps`);
  });
  server.on("close", () => { if (timer) clearInterval(timer); });
  return server;
}

/** Re-execute a JSONL command log against a fresh session; verify hashes. */
export async function replayLog(romPath: string, logPath: string) {
  const lines = readFileSync(logPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const head = lines.find((l) => l.type === "session");
  const s = await newSession(romPath, head?.model);
  let commands = 0, mismatches = 0;
  for (const entry of lines) {
    if (entry.type !== "command") continue;
    const { type, at, frame, hash, ts, ...cmd } = entry;
    if (at !== s.frame) { mismatches++; console.error(`frame drift: log at=${at} replay frame=${s.frame}`); }
    applyCommand(s, cmd);
    commands++;
    if (frameHash(s.gb) !== hash) { mismatches++; console.error(`hash mismatch after command ${commands}: log ${hash} replay ${frameHash(s.gb)}`); }
  }
  return { commands, mismatches, frame: s.frame, hash: frameHash(s.gb) };
}
