/**
 * Agent observability server: an agent drives the emulator over HTTP,
 * a human watches side by side (live screen + command feed) in the
 * spectator page. Deterministic by default: frames advance only when
 * a command says so. Every command is logged with its frame number
 * (JSONL replay file) and broadcast over SSE.
 *
 *   pocketwright serve game.gb [--port 8317] [--record session.jsonl]
 *                              [--realtime] [--autosave state.json [--resume]]
 *
 * Agent API:
 *   POST /press   {button, frames?}  hold button, optionally step N frames then release
 *   POST /release {button}
 *   POST /step    {frames}           advance N frames (default 1)
 *   POST /load    {path}             load a ROM from a server-local path (resets session)
 *   POST /macro   {steps, screenshot?}  game-agnostic macro primitives
 *                                    (press/step/repeat-until/hold-until/walk)
 *   POST /run/reset-stats            zero run clock + decision counters
 *   GET  /screen.png?scale=&region=  current frame, scaled/cropped
 *   GET  /screen.json?changedSince=  cheap {hash, frame, changed} poll
 *   GET  /state                      frame, hash, title, model, pc/sp, held buttons
 *   GET  /events                     SSE: command feed + state (human/agent tagged)
 *   WS   /stream?room=<id>           binary RLE frame stream; peers may
 *                                    send {type:"input",button,action}
 *                                    co-pilot inputs if enabled
 *   POST /webrtc/offer               {room, sdp} bundled-ICE offer ->
 *                                    {type:"answer", sdp}; datachannel
 *                                    carries the same binary frames and
 *                                    co-pilot inputs as WS /stream
 *   GET  /?room=<id>                 spectator page (shareable drop-in link)
 *
 * Transport note: spectators connect over a WebRTC datachannel first
 * (werift, pure TS; verified peer-to-peer on a UDP-capable host) and
 * fall back to WebSocket binary frames. Both carry identical PWFR
 * frames and co-pilot input messages through the transport-agnostic
 * peer layer. A real video track would need a VP8/H264 encoder, which
 * has no maintained pure/wasm option for Node, so frames ride the
 * datachannel. Behind NAT, pass --stun; TURN is not bundled.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, appendFileSync, writeFileSync, existsSync, renameSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { createHash, randomBytes } from "node:crypto";
import type { Socket } from "node:net";
import { GameBoy, type GameBoyModel } from "@pocketwright/core";
import { toGray, estimateShift, sceneChangeFraction } from "./scroll.js";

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

export interface StreamPeer {
  id: string;
  send(data: Buffer): void;
  buffered(): number;
  close(): void;
}

export interface ChatMessage {
  id: number; type: "chat"; source: "human"; name: string; text: string;
  frame: number; hash: string; ts: string; run: ReturnType<typeof runStats>;
}

export interface QueuedCommand {
  id: number;
  cmd: Record<string, unknown>;
  status: "pending" | "running" | "done" | "error";
  queuedAtFrame: number;
  result?: Record<string, unknown>;
  error?: string;
  screenshot?: ScreenOptions | true;
  resolve: (r: Record<string, unknown>) => void;
  reject: (e: Error) => void;
}

export interface AgentSession {
  gb: GameBoy;
  romPath: string;
  frame: number;
  held: Set<string>;
  recordPath?: string;
  listeners: Set<ServerResponse>;
  peers: Set<StreamPeer>;
  room: string;
  copilot: boolean;
  chatEnabled: boolean;
  chatInbox: ChatMessage[];      // last 200 human messages, agent polls
  nextChatId: number;            // monotonic, survives inbox trimming
  chatRate: Map<string, number[]>; // per-IP timestamps, 10/min
  lastStreamHash: string;
  // Run management: wall-clock + decision economy for timed runs.
  statsStartMs: number;
  statsFrame0: number;
  decisions: number;      // agent press/macro calls
  interventions: number;  // human co-pilot presses
  chatMessages: number;   // human chat messages (assistance, not interventions)
  autosavePath?: string;
  commandRunning: boolean; // async command in flight: realtime pauses
  pace: number;            // macro speed cap, x realtime; Infinity = max
  strict: boolean;         // strict run category: pace 1, one intent primitive per macro
  queue: QueuedCommand[];  // intent pipeline: pending/running + recent results
  nextQueueId: number;
  queueRunning: boolean;
  lastAutosaveFrame: number;
}

export async function newSession(romPath: string, model?: string, recordPath?: string): Promise<AgentSession> {
  const rom = new Uint8Array(readFileSync(romPath));
  const gb = new GameBoy({ model: pickModel(rom, model) });
  await gb.loadRom(rom, romPath);
  const s: AgentSession = {
    gb, romPath, frame: 0, held: new Set(), recordPath, listeners: new Set(),
    peers: new Set(), room: randomBytes(3).toString("hex"), copilot: false,
    chatEnabled: false, chatInbox: [], nextChatId: 1, chatRate: new Map(), lastStreamHash: "",
    statsStartMs: Date.now(), statsFrame0: 0, decisions: 0, interventions: 0, chatMessages: 0,
    lastAutosaveFrame: -1, commandRunning: false, pace: Infinity, strict: false,
    queue: [], nextQueueId: 1, queueRunning: false,
  };
  if (recordPath) {
    // Append to an existing log (resume continues the same session
    // record); only a fresh path starts a new file.
    const write = existsSync(recordPath) ? appendFileSync : writeFileSync;
    write(recordPath, JSON.stringify({
      type: "session", rom: romPath, model: gb.model,
      title: gb.cartridgeInfo().title, startedAt: new Date().toISOString(),
    }) + "\n");
  }
  return s;
}

export function frameHash(gb: GameBoy): string {
  return createHash("sha1").update(gb.framebuffer()).digest("hex").slice(0, 16);
}

export interface ScreenOptions { scale?: number; region?: { x: number; y: number; w: number; h: number } }

function displayFrame(s: AgentSession): { fb: Uint8Array; w: number; h: number } {
  const sgb = s.gb.model === "SGB";
  return { fb: sgb ? s.gb.framebufferSGB() : s.gb.framebuffer(), w: sgb ? 256 : 160, h: sgb ? 224 : 144 };
}

function cropScale(fb: Uint8Array, w: number, h: number, opts: ScreenOptions): { rgba: Uint8Array; w: number; h: number } {
  let x = 0, y = 0, cw = w, ch = h;
  if (opts.region) {
    ({ x, y, w: cw, h: ch } = opts.region);
    if (![x, y, cw, ch].every((n) => Number.isInteger(n)) || x < 0 || y < 0 || cw <= 0 || ch <= 0 || x + cw > w || y + ch > h)
      throw new Error(`region ${x},${y},${cw},${ch} outside ${w}x${h} frame`);
  }
  const scale = opts.scale ?? 1;
  if (!Number.isInteger(scale) || scale < 1 || scale > 4) throw new Error("scale must be an integer 1-4");
  const ow = cw * scale, oh = ch * scale;
  const out = new Uint8Array(ow * oh * 4);
  for (let row = 0; row < ch; row++)
    for (let col = 0; col < cw; col++) {
      const src = ((y + row) * w + (x + col)) * 4;
      for (let dy = 0; dy < scale; dy++) {
        let dst = ((row * scale + dy) * ow + col * scale) * 4;
        for (let dx = 0; dx < scale; dx++, dst += 4) out.set(fb.subarray(src, src + 4), dst);
      }
    }
  return { rgba: out, w: ow, h: oh };
}

function screenPng(s: AgentSession, opts: ScreenOptions = {}): Buffer {
  const { fb, w, h } = displayFrame(s);
  const img = cropScale(fb, w, h, opts);
  return encodePng(img.rgba, img.w, img.h);
}

function regionHash(s: AgentSession, r: { x: number; y: number; w: number; h: number }): string {
  const { fb, w, h } = displayFrame(s);
  const img = cropScale(fb, w, h, { region: r }); // validates bounds
  return createHash("sha1").update(img.rgba).digest("hex").slice(0, 16);
}

export function runStats(s: AgentSession) {
  const elapsedMs = Date.now() - s.statsStartMs;
  const frames = s.frame - s.statsFrame0;
  return {
    elapsedMs, decisions: s.decisions, interventions: s.interventions,
    chatMessages: s.chatMessages,
    frames: s.frame,
    fps: elapsedMs > 0 ? Math.round((frames / (elapsedMs / 1000)) * 10) / 10 : 0,
  };
}

function stateOf(s: AgentSession) {
  return {
    frame: s.frame, hash: frameHash(s.gb), model: s.gb.model,
    title: s.gb.cartridgeInfo().title, rom: s.romPath,
    pc: s.gb.cpu.pc, sp: s.gb.cpu.sp, held: [...s.held],
    room: s.room, peers: s.peers.size, copilot: s.copilot,
    chatEnabled: s.chatEnabled, chatLastId: s.nextChatId - 1,
    pace: Number.isFinite(s.pace) ? s.pace : "max", strict: s.strict,
    queueDepth: queueDepth(s), queueCap: queueCap(s),
    run: runStats(s),
  };
}

// --- Binary frame stream ---
// Header 14 bytes: "PWFR" | frame u32le | width u16le | height u16le |
// encoding u8 (0=raw RGBA, 2=palette+RLE indices, 3=palette+raw indices) |
// RGBA pixel. GB frames are mostly flat colour, so this is typically
// 1-5 KB vs 92 KB raw RGBA at 160x144, and decodes trivially to canvas.
export function encodeStreamFrame(s: AgentSession): Buffer {
  const sgb = s.gb.model === "SGB";
  const w = sgb ? 256 : 160, h = sgb ? 224 : 144;
  // Snapshot: never encode the live mutable framebuffer. Encoding
  // is synchronous today, but the copy guarantees a torn frame can
  // never reach spectators if encoding/streaming becomes async.
  const fb = (sgb ? s.gb.framebufferSGB() : s.gb.framebuffer()).slice();
  const px = w * h;
  const head = Buffer.alloc(14);
  head.write("PWFR", 0, "ascii");
  head.writeUInt32LE(s.frame >>> 0, 4);
  head.writeUInt16LE(w, 8); head.writeUInt16LE(h, 10);
  // Palette-index the frame: GB frames use few colours, so indices
  // (1 byte/px) + RLE over indices beats RGBA RLE almost always.
  const palette = new Map<number, number>();
  const indices = new Uint8Array(px);
  for (let i = 0; i < px; i++) {
    const o = i * 4;
    const key = ((fb[o] << 24) | (fb[o + 1] << 16) | (fb[o + 2] << 8) | fb[o + 3]) >>> 0;
    let idx = palette.get(key);
    if (idx === undefined) { idx = palette.size; palette.set(key, idx); }
    indices[i] = idx;
  }
  if (palette.size <= 256) {
    const pal = Buffer.alloc(2 + palette.size * 4);
    pal.writeUInt16LE(palette.size, 0);
    let n = 0;
    for (const key of palette.keys()) {
      pal[2 + n * 4] = key >>> 24; pal[3 + n * 4] = key >>> 16;
      pal[4 + n * 4] = key >>> 8; pal[5 + n * 4] = key;
      n++;
    }
    const runs: number[] = [];
    let i = 0;
    while (i < px) {
      let run = 1;
      while (i + run < px && run < 0xffff && indices[i + run] === indices[i]) run++;
      runs.push(run & 0xff, run >> 8, indices[i]);
      i += run;
    }
    const rle = Buffer.from(runs);
    // encoding 2: palette + RLE indices; 3: palette + raw indices
    if (rle.length < indices.length) {
      head[12] = 2;
      return Buffer.concat([head, pal, rle]);
    }
    head[12] = 3;
    return Buffer.concat([head, pal, Buffer.from(indices)]);
  }
  head[12] = 0; // >256 colours (rare): raw RGBA
  return Buffer.concat([head, Buffer.from(fb)]);
}

function streamFrame(s: AgentSession, force = false) {
  if (!s.peers.size) return;
  if (!force) {
    // Cheap dedupe for realtime idle frames; forced frames (macro
    // intermediates, command results) always stream so spectators
    // see movement even when consecutive frames hash alike.
    const hash = String(fastHash(s));
    if (hash === s.lastStreamHash) return;
    s.lastStreamHash = hash;
  }
  const data = encodeStreamFrame(s);
  for (const peer of s.peers) {
    if (peer.buffered() > 512 * 1024) continue; // slow peer: drop, never block
    try { peer.send(data); } catch { s.peers.delete(peer); }
  }
}

function broadcast(s: AgentSession, event: unknown) {
  const line = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of s.listeners) res.write(line);
}

function broadcastFrame(s: AgentSession) { streamFrame(s, true); }


// --- Macro engine: game-agnostic primitives only ---
// The server knows buttons, frames and screen hashes; what they mean
// in a game is the agent's business. Conditions are evaluated per
// frame against the framebuffer hash (or a region hash), so a macro
// like "repeat press a until the screen is stable" advances dialogue
// in any game without knowing what dialogue is.
type MacroCondition =
  | { stableFrames: number }
  | { hashChanges: true }
  | { hashEquals: string }
  | { regionChanges: { x: number; y: number; w: number; h: number } }
  | { framesElapsed: number };

const MACRO_MAX_FRAMES = 360000;
const DIRECTIONS = ["up", "down", "left", "right"];
/** Directional hold/walk: screen hash unchanged this many frames
 *  (checked on rendered frames, every RENDER_EVERY) = blocked.
 *  36 frames is ~0.6s: longer than a tile step or a turn-in-place,
 *  short enough to stop burning hundreds of frames into a wall. */
const STALL_FRAMES = 36;
/** Walk: no background scroll for this many frames = blocked even
 *  if the screen animates (water, NPCs). Covers turn-in-place. */
const NO_SCROLL_FRAMES = 72;

function checkButton(b: unknown): string {
  const button = String(b ?? "").toLowerCase();
  if (!BUTTONS.includes(button)) throw new Error(`unknown button ${button} (${BUTTONS.join("/")})`);
  return button;
}
function checkFrames(n: unknown, dflt: number, max = 36000): number {
  const v = n === undefined ? dflt : Number(n);
  if (!Number.isFinite(v) || v < 0 || v > max) throw new Error(`frames must be 0-${max}`);
  return Math.floor(v);
}
function validateCondition(c: unknown): MacroCondition {
  if (!c || typeof c !== "object") throw new Error("until condition required");
  const keys = Object.keys(c as object);
  if (keys.length !== 1) throw new Error(`until takes exactly one condition, got ${keys.join(",")}`);
  const cond = c as Record<string, unknown>;
  switch (keys[0]) {
    case "stableFrames": return { stableFrames: Math.max(1, checkFrames(cond.stableFrames, 30)) };
    case "hashChanges": return { hashChanges: true };
    case "hashEquals": return { hashEquals: String(cond.hashEquals) };
    case "framesElapsed": return { framesElapsed: checkFrames(cond.framesElapsed, 0, MACRO_MAX_FRAMES) };
    case "regionChanges": {
      const r = cond.regionChanges as Record<string, unknown>;
      const region = { x: Number(r?.x), y: Number(r?.y), w: Number(r?.w), h: Number(r?.h) };
      if (![region.x, region.y, region.w, region.h].every(Number.isInteger))
        throw new Error("regionChanges needs integer x,y,w,h");
      return { regionChanges: region };
    }
    default: throw new Error(`unknown until condition ${keys[0]} (stableFrames/hashChanges/hashEquals/regionChanges/framesElapsed)`);
  }
}

/** Cheap internal hash for condition checks (FNV-1a over the red
 *  channel). Recorded/replay hashes stay SHA-1 via frameHash. */
function fastHash(s: AgentSession): number {
  const fb = s.gb.framebuffer();
  let h = 0x811c9dc5;
  for (let i = 0; i < fb.length; i += 4) { h ^= fb[i]; h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** Condition checker. Checked on rendered frames only: every
 *  RENDER_EVERY frames during conditional steps (hashEquals checks
 *  every frame, since an exact frame could be skipped past).
 *  stableFrames measures frames since the hash last changed. */
function makeChecker(s: AgentSession, cond: MacroCondition) {
  const baseHash = fastHash(s);
  const baseRegion = "regionChanges" in cond ? regionHash(s, cond.regionChanges) : "";
  let prevHash = baseHash, lastChangeFrame = 0;
  return {
    check(framesInStep: number): boolean {
      if ("framesElapsed" in cond) return framesInStep >= cond.framesElapsed;
      if ("hashEquals" in cond) return frameHash(s.gb) === cond.hashEquals;
      const hash = fastHash(s);
      if (hash !== prevHash) { prevHash = hash; lastChangeFrame = framesInStep; }
      if ("stableFrames" in cond) return framesInStep > 0 && framesInStep - lastChangeFrame >= cond.stableFrames;
      if ("hashChanges" in cond) return hash !== baseHash;
      if ("regionChanges" in cond) return regionHash(s, cond.regionChanges) !== baseRegion;
      return false;
    },
  };
}

export interface MacroStepResult {
  type: string; frames: number; iterations?: number;
  conditionMet?: boolean; timedOut?: boolean;
  /** hold/walk ended early: screen stopped changing (collision). */
  blocked?: boolean;
  /** walk: whole tiles of background scroll achieved. */
  tilesMoved?: number;
  /** walk: total background scroll, px (16px = 1 tile), measured
   *  through the settle so it reflects the final tile position. */
  scrollPx?: number;
  /** walk: scrollPx - tiles*16 (0 = landed exactly aligned). */
  overshootPx?: number;
}

/** Validate the whole macro before executing any of it. */
function validateMacro(steps: unknown): Record<string, unknown>[] {
  if (!Array.isArray(steps) || !steps.length) throw new Error("macro needs a non-empty steps array");
  if (steps.length > 1000) throw new Error("macro steps capped at 1000");
  for (const step of steps) {
    if (!step || typeof step !== "object") throw new Error("macro step must be an object");
    const st = step as Record<string, unknown>;
    const kinds = ["press", "step", "repeat", "hold", "walk"].filter((k) => k in st);
    if (kinds.length !== 1) throw new Error(`macro step needs exactly one of press/step/repeat/hold/walk, got ${Object.keys(st).join(",")}`);
    if ("press" in st) { checkButton(st.press); checkFrames(st.frames, 12); }
    if ("step" in st) checkFrames(st.step, 1, MACRO_MAX_FRAMES);
    if ("hold" in st) {
      checkButton(st.hold); validateCondition(st.until);
      checkFrames(st.maxFrames, 3600, MACRO_MAX_FRAMES);
      checkFrames(st.stallFrames, 0, 3600);
    }
    if ("walk" in st) {
      const dir = checkButton(st.walk);
      if (!DIRECTIONS.includes(dir)) throw new Error(`walk needs a direction (up/down/left/right), got ${dir}`);
      const tiles = st.tiles === undefined ? 1 : Number(st.tiles);
      if (!Number.isInteger(tiles) || tiles < 1 || tiles > 128) throw new Error("walk tiles must be 1-128");
      if (st.until !== undefined) validateCondition(st.until);
      if (st.maxTiles !== undefined) {
        const mt = Number(st.maxTiles);
        if (!Number.isInteger(mt) || mt < 1 || mt > 128) throw new Error("walk maxTiles must be 1-128");
      }
      checkFrames(st.maxFrames, 0, MACRO_MAX_FRAMES);
    }
    if ("repeat" in st) {
      const r = st.repeat as Record<string, unknown>;
      if (!r || typeof r !== "object") throw new Error("repeat needs {press, frames, gapFrames}");
      checkButton(r.press); checkFrames(r.frames, 6); checkFrames(r.gapFrames, 30);
      validateCondition(st.until);
      const max = st.maxIterations === undefined ? 100 : Number(st.maxIterations);
      if (!Number.isInteger(max) || max < 1 || max > 10000) throw new Error("maxIterations must be 1-10000");
    }
  }
  return steps as Record<string, unknown>[];
}

/** Strict intent sequence: a short route of intent primitives
 *  (walk/press/hold-until-visible/repeat-until-visible) executed
 *  sequentially with feedback; a blocked/timed-out step stops the
 *  rest. Blind frame-count steps (step, hold framesElapsed) are
 *  assisted-only: a human plans "down 1, right 2, up 1, A" while
 *  watching, and the bump interrupts the plan. */
function validateStrictSteps(rawSteps: unknown): void {
  if (!Array.isArray(rawSteps)) return; // validateMacro reports shape
  for (const step of rawSteps) {
    const st = step as Record<string, unknown>;
    if ("step" in st)
      throw new Error("strict mode: blind frame-count step is assisted category (use walk/press/hold-until/repeat-until intent primitives)");
    if ("hold" in st && st.until && typeof st.until === "object" && "framesElapsed" in (st.until as object))
      throw new Error("strict mode: hold framesElapsed is blind frame-counting, assisted category (hold until a visible condition)");
    if ("repeat" in st && st.until && typeof st.until === "object" && "framesElapsed" in (st.until as object))
      throw new Error("strict mode: repeat framesElapsed is blind frame-counting, assisted category (repeat until a visible condition)");
  }
}

// Turbo stepping: intermediate frames skip scanline rendering
// (framebuffer stale). Every RENDER_EVERY-th frame renders so
// spectators see movement and condition checks have a fresh frame;
// the final frame of a command always renders. Deterministic: sync
// (replay) and async (live) drivers share this generator, so frame
// counts and hashes match exactly.
//
// BUT the renderer is NOT side-effect free: it carries window state
// (window_y, winLineCounter, wx_triggered, window_tile_x,
// window_pixels_drawn) across scanlines/frames. Skipping frames
// corrupts that state and the next rendered frame draws the
// dialogue window offset/clipped (reproduced: 4/10 Mealybug window
// ROMs hash-differ under skip-5-of-6 vs render-all, even after the
// LY153 window_y reset). Correctness first: skip-render only when
// pace > 1 (turbo/assisted). At pace 1 (strict/realtime) every
// frame renders; render-all is ~80fps on a Mac, above the 59.7fps
// realtime budget, so nothing is lost.
const RENDER_EVERY = 6;
function renderEvery(s: AgentSession): number {
  return s.pace <= 1 ? 1 : RENDER_EVERY;
}

function* advanceFrames(s: AgentSession, frames: number): Generator<boolean> {
  for (let i = 0; i < frames; i++) {
    const every = renderEvery(s);
    const render = i % every === every - 1 || i === frames - 1;
    s.gb.setSkipRender(!render);
    s.gb.runFrame(); s.frame++;
    yield render;
  }
  s.gb.setSkipRender(false);
}

function* executeMacroGen(s: AgentSession, rawSteps: unknown): Generator<boolean, ReturnType<typeof macroResultOf>> {
  // Strict category: one intent primitive per decision (press,
  // walk N tiles, hold/repeat until a visible condition). Blind
  // multi-step routes are assisted-category scripting.
  if (s.strict) validateStrictSteps(rawSteps);
  const steps = validateMacro(rawSteps);
  const startFrame = s.frame;
  const results: MacroStepResult[] = [];
  let iterations = 0, conditionMet = true, timedOut = false, blockedStep: number | undefined;
  const budget = () => s.frame - startFrame < MACRO_MAX_FRAMES;
  // One frame; render decides skipRender for that frame.
  const advance = function* (render: boolean): Generator<boolean> {
    if (s.pace <= 1) render = true; // strict/realtime: never skip (window state)
    s.gb.setSkipRender(!render);
    s.gb.runFrame(); s.frame++;
    yield render;
  };

  for (let stepIdx = 0; stepIdx < steps.length; stepIdx++) {
    const st = steps[stepIdx];
    const stepStart = s.frame;
    if ("press" in st) {
      const button = checkButton(st.press);
      const frames = checkFrames(st.frames, 12);
      s.gb.press(button); s.held.add(button);
      yield* advanceFrames(s, Math.min(frames, Math.max(0, MACRO_MAX_FRAMES - (s.frame - startFrame))));
      s.gb.release(button); s.held.delete(button);
      // Gap frames after release: back-to-back press steps otherwise
      // merge into one held input (game polls once per frame and
      // never sees the release), so menu sequences double-move.
      yield* advanceFrames(s, Math.min(3, Math.max(0, MACRO_MAX_FRAMES - (s.frame - startFrame))));
      results.push({ type: "press", frames: s.frame - stepStart });
    } else if ("step" in st) {
      const frames = checkFrames(st.step, 1, MACRO_MAX_FRAMES);
      yield* advanceFrames(s, Math.min(frames, Math.max(0, MACRO_MAX_FRAMES - (s.frame - startFrame))));
      results.push({ type: "step", frames: s.frame - stepStart });
    } else if ("hold" in st) {
      const button = checkButton(st.hold);
      const maxFrames = checkFrames(st.maxFrames, 3600, MACRO_MAX_FRAMES);
      const cond = validateCondition(st.until);
      const checker = makeChecker(s, cond);
      const everyFrame = "hashEquals" in cond;
      // Stall detection: a directional hold into a wall leaves the
      // screen hash unchanged; end early and report blocked instead
      // of burning maxFrames. Default on for directions only, so
      // dialogue/animation holds keep their exact semantics;
      // stallFrames overrides (0 disables).
      const stallFrames = st.stallFrames !== undefined
        ? checkFrames(st.stallFrames, 0, 3600)
        : DIRECTIONS.includes(button) ? STALL_FRAMES : 0;
      let stallHash = fastHash(s), lastChange = 0, blocked = false;
      let met = checker.check(0);
      s.gb.press(button); s.held.add(button);
      while (!met && !blocked && s.frame - stepStart < maxFrames && budget()) {
        const next = s.frame - stepStart + 1;
        const checkNow = everyFrame || next % renderEvery(s) === 0 || next === maxFrames;
        yield* advance(checkNow);
        if (checkNow) {
          met = checker.check(s.frame - stepStart);
          if (!met && stallFrames > 0) {
            const hash = fastHash(s);
            if (hash !== stallHash) { stallHash = hash; lastChange = s.frame - stepStart; }
            else if (s.frame - stepStart - lastChange >= stallFrames) blocked = true;
          }
        }
      }
      s.gb.release(button); s.held.delete(button);
      results.push({ type: "hold", frames: s.frame - stepStart, conditionMet: met, timedOut: !met && !blocked, blocked });
      if (!met) { conditionMet = false; timedOut = !blocked; blockedStep = stepIdx; break; }
    } else if ("walk" in st) {
      // Walk N tiles: hold the direction, count background scroll
      // (16px = 1 tile) via generic shift estimation between
      // rendered frames. Deterministic in the frames, so replay
      // reproduces the same stopping point. Blocked (collision)
      // ends early with tilesMoved < tiles.
      const dir = checkButton(st.walk);
      // Conditional walk: {walk, until:{hashChanges|regionChanges|
      // stableFrames}, maxTiles} walks until the screen changes
      // scene (map transition), {walk, untilBlocked:true, maxTiles}
      // walks until collision. E.g. leave a building: walk left 2,
      // then walk down until screen changes.
      const untilBlocked = st.untilBlocked === true;
      const until = st.until !== undefined ? validateCondition(st.until) : undefined;
      const conditional = untilBlocked || until !== undefined;
      const tiles = conditional
        ? (st.maxTiles === undefined ? 32 : Number(st.maxTiles))
        : (st.tiles === undefined ? 1 : Number(st.tiles));
      const maxFrames = st.maxFrames !== undefined
        ? checkFrames(st.maxFrames, 0, MACRO_MAX_FRAMES)
        : tiles * 64 + 120;
      const axis = dir === "left" || dir === "right" ? "x" : "y";
      // Walking right/up scrolls the background left/down.
      const sign = (dir === "right" || dir === "down" ? -1 : 1) as 1 | -1;
      const { fb, w, h } = displayFrame(s);
      let prevGray = toGray(fb, w, h);
      let scrollPx = 0, blocked = false;
      let stallHash = fastHash(s), lastHashChange = 0, lastScroll = 0;
      // Precision: render+measure every frame (1px/frame at
      // Pokemon tile speed = 16 frames/tile), release 2px shy of
      // the tile boundary, then measure scroll through the settle
      // until it stops, so scrollPx/overshootPx reflect the final
      // aligned position, not the release point. Turn-in-place
      // frames produce no scroll and simply don't count.
      const targetPx = tiles * 16 - 2;
      let sceneChanged = false;
      const measure = () => {
        const cur = displayFrame(s);
        const gray = toGray(cur.fb, cur.w, cur.h);
        const est = estimateShift(prevGray, gray, w, h, axis, sign);
        if (until && ("hashChanges" in until || "regionChanges" in until)) {
          // Discontinuity after accounting for scroll: normal
          // walking aligns, a new scene does not.
          const sc = sceneChangeFraction(prevGray, gray, w, h, axis, sign);
          if (sc.fraction > 0.35) sceneChanged = true;
        }
        prevGray = gray;
        return Math.abs(est.shift);
      };
      s.gb.press(dir); s.held.add(dir);
      while (scrollPx < targetPx && !blocked && !sceneChanged
        && s.frame - stepStart < maxFrames && budget()) {
        yield* advance(true);
        const at = s.frame - stepStart;
        const moved = measure();
        if (moved !== 0) { scrollPx += moved; lastScroll = at; }
        if (until && "stableFrames" in until
          && at - lastHashChange >= until.stableFrames && at > until.stableFrames)
          sceneChanged = true; // screen settled: condition met
        const hash = fastHash(s);
        if (hash !== stallHash) { stallHash = hash; lastHashChange = at; }
        if (at - lastHashChange >= STALL_FRAMES) blocked = true;
        else if (at - lastScroll >= NO_SCROLL_FRAMES) blocked = true;
      }
      s.gb.release(dir); s.held.delete(dir);
      const met = conditional
        ? (untilBlocked ? blocked : sceneChanged)
        : scrollPx >= targetPx;
      if (met && !conditional) {
        // Settle: character completes the current tile after
        // release. Measure until scroll stops (max 20 frames) so
        // the reported position is the landed one.
        let still = 0;
        for (let i = 0; i < 20 && still < 4 && budget(); i++) {
          yield* advance(true);
          const moved = measure();
          if (moved !== 0) { scrollPx += moved; still = 0; } else still++;
        }
      }
      const tilesMoved = Math.min(tiles, Math.round(scrollPx / 16));
      results.push({
        type: "walk", frames: s.frame - stepStart,
        conditionMet: met, timedOut: !met && !blocked, blocked: untilBlocked ? false : blocked,
        tilesMoved, scrollPx, overshootPx: conditional ? 0 : scrollPx - tiles * 16,
      });
      if (!met) { conditionMet = false; timedOut = !blocked; blockedStep = stepIdx; break; }
    } else { // repeat
      const r = st.repeat as Record<string, unknown>;
      const button = checkButton(r.press);
      const pressFrames = checkFrames(r.frames, 6);
      const gapFrames = checkFrames(r.gapFrames, 30);
      const maxIterations = st.maxIterations === undefined ? 100 : Number(st.maxIterations);
      const cond = validateCondition(st.until);
      const checker = makeChecker(s, cond);
      const everyFrame = "hashEquals" in cond;
      let met = checker.check(0), iters = 0;
      const advanceChecked = function* (finalFrame: boolean): Generator<boolean> {
        const next = s.frame - stepStart + 1;
        const checkNow = everyFrame || next % renderEvery(s) === 0;
        yield* advance(checkNow || finalFrame);
        if (checkNow) met = checker.check(s.frame - stepStart);
      };
      while (!met && iters < maxIterations && budget()) {
        iters++;
        s.gb.press(button); s.held.add(button);
        for (let i = 0; i < pressFrames && !met && budget(); i++)
          yield* advanceChecked(false);
        s.gb.release(button); s.held.delete(button);
        for (let i = 0; i < gapFrames && !met && budget(); i++)
          yield* advanceChecked(iters === maxIterations && i === gapFrames - 1);
      }
      iterations += iters;
      results.push({ type: "repeat", frames: s.frame - stepStart, iterations: iters, conditionMet: met, timedOut: !met });
      if (!met) { conditionMet = false; timedOut = true; blockedStep = stepIdx; break; }
    }
  }
  s.gb.setSkipRender(false);
  return macroResultOf(s, startFrame, iterations, conditionMet, timedOut, results, blockedStep);
}

function macroResultOf(s: AgentSession, startFrame: number, iterations: number,
  conditionMet: boolean, timedOut: boolean, results: MacroStepResult[], blockedStep?: number) {
  return {
    framesAdvanced: s.frame - startFrame, iterations,
    finalHash: frameHash(s.gb), conditionMet, timedOut,
    blocked: results.some((r) => r.blocked),
    ...(blockedStep !== undefined ? { blockedStep } : {}),
    tilesMoved: results.reduce((n, r) => n + (r.tilesMoved ?? 0), 0),
    results,
  };
}


// --- Human-readable command labels for the spectator Commands feed ---
// Spectators should see intent, not API shape: "walk ↓ 3 tiles",
// "press A", "repeat A until stable", with the outcome annotated.
const BUTTON_GLYPH: Record<string, string> = {
  up: "↑ (up)", down: "↓ (down)", left: "← (left)", right: "→ (right)",
  a: "A", b: "B", start: "Start", select: "Select",
};
function buttonLabel(b: unknown): string {
  const name = String(b ?? "").toLowerCase();
  return BUTTON_GLYPH[name] ?? name;
}
function conditionLabel(c: unknown): string {
  if (!c || typeof c !== "object") return "";
  const cond = c as Record<string, unknown>;
  if ("stableFrames" in cond) return "stable";
  if ("hashChanges" in cond) return "screen changes";
  if ("hashEquals" in cond) return "target frame";
  if ("regionChanges" in cond) return "region changes";
  if ("framesElapsed" in cond) return `${cond.framesElapsed} frames`;
  return "";
}
export function stepLabel(st: Record<string, unknown>): string {
  if ("press" in st) return `press ${buttonLabel(st.press)}`;
  if ("step" in st) return `step ${st.step} frames`;
  if ("hold" in st) return `hold ${buttonLabel(st.hold)} until ${conditionLabel(st.until)}`;
  if ("repeat" in st) {
    const r = st.repeat as Record<string, unknown>;
    return `repeat ${buttonLabel(r?.press)} until ${conditionLabel(st.until)}`;
  }
  if ("walk" in st) {
    const dir = buttonLabel(st.walk).split(" ")[0];
    if (st.untilBlocked === true)
      return `walk ${dir} until blocked (max ${st.maxTiles ?? st.tiles ?? 10})`;
    if (st.until !== undefined)
      return `walk ${dir} until ${conditionLabel(st.until)} (max ${st.maxTiles ?? st.tiles ?? 10})`;
    const tiles = Number(st.tiles ?? 1);
    return `walk ${dir} ${tiles} tile${tiles === 1 ? "" : "s"}`;
  }
  return "command";
}
export function commandLabel(cmd: Record<string, unknown>,
  result?: ReturnType<typeof macroResultOf>): string {
  const action = String(cmd.action ?? "");
  let label: string;
  if (action === "macro" && Array.isArray(cmd.steps))
    label = (cmd.steps as Record<string, unknown>[]).map(stepLabel).join(" → ");
  else if (action === "press" || action === "release")
    label = `${action} ${buttonLabel(cmd.button)}`;
  else if (action === "step") label = `step ${cmd.frames ?? 1} frames`;
  else label = action || "command";
  if (result) {
    const notes: string[] = [];
    if (result.tilesMoved) notes.push(`moved ${result.tilesMoved} tile${result.tilesMoved === 1 ? "" : "s"}`);
    if (result.blockedStep !== undefined) notes.push(`blocked at step ${result.blockedStep + 1}`);
    else if (result.blocked) notes.push("blocked");
    else if (result.conditionMet && (cmd.steps as unknown[])?.length) notes.push("condition met");
    if (result.timedOut) notes.push("timed out");
    if (notes.length) label += ` · ${notes.join(", ")}`;
  }
  return label;
}

export function executeMacro(s: AgentSession, rawSteps: unknown) {
  const gen = executeMacroGen(s, rawSteps);
  let r = gen.next();
  while (!r.done) r = gen.next();
  return r.value;
}

/** Apply one agent command, log it, broadcast it. Generator form:
 *  yields after each frame (rendered or skipped) so the live driver
 *  can stream intermediate frames and yield to the event loop;
 *  the sync driver (replay, human inputs) runs it straight through.
 *  Frame/input semantics are identical either way. */
function* applyCommandGen(s: AgentSession, cmd: Record<string, unknown>,
  source: "agent" | "human"): Generator<boolean, Record<string, unknown>> {
  const at = s.frame;
  let macroResult: ReturnType<typeof executeMacro> | undefined;
  const action = String(cmd.action ?? "");
  if (action === "press" || action === "release") {
    const button = String(cmd.button ?? "").toLowerCase();
    if (!BUTTONS.includes(button)) throw new Error(`unknown button ${button} (${BUTTONS.join("/")})`);
    if (action === "press") { s.gb.press(button); s.held.add(button); }
    else { s.gb.release(button); s.held.delete(button); }
    const frames = Math.max(0, Math.min(36000, Number(cmd.frames ?? 0) | 0));
    if (action === "press" && frames > 0) {
      yield* advanceFrames(s, frames);
      s.gb.release(button); s.held.delete(button);
    }
  } else if (action === "step") {
    const frames = Math.max(0, Math.min(36000, Number(cmd.frames ?? 1) | 0));
    yield* advanceFrames(s, frames);
  } else if (action === "macro") {
    macroResult = yield* executeMacroGen(s, cmd.steps);
  } else {
    throw new Error(`unknown action ${action} (press/release/step/macro)`);
  }
  if (source === "agent" && (action === "press" || action === "macro")) s.decisions++;
  if (source === "human" && action === "press") s.interventions++;
  const { screenshot: _shot, ...recorded } = cmd;
  const entry = { type: "command", source, at, ...recorded,
    label: commandLabel(cmd, macroResult),
    ...(macroResult ? { result: { tilesMoved: macroResult.tilesMoved, blocked: macroResult.blocked,
      ...(macroResult.blockedStep !== undefined ? { blockedStep: macroResult.blockedStep } : {}),
      conditionMet: macroResult.conditionMet, timedOut: macroResult.timedOut } } : {}),
    frame: s.frame, hash: frameHash(s.gb), ts: new Date().toISOString(), run: runStats(s) };
  if (s.recordPath) appendFileSync(s.recordPath, JSON.stringify(entry) + "\n");
  broadcast(s, entry);
  broadcastFrame(s);
  return macroResult ? { ...stateOf(s), ...macroResult } : stateOf(s);
}

export function applyCommand(s: AgentSession, cmd: Record<string, unknown>, source: "agent" | "human" = "agent") {
  const gen = applyCommandGen(s, cmd, source);
  let r = gen.next();
  while (!r.done) r = gen.next();
  return r.value;
}

/** Live driver: stream rendered intermediate frames and yield to the
 *  event loop every ~8ms so spectators see movement during long
 *  macros instead of a snapshot at the end, and realtime/chat/SSE
 *  stay responsive. Realtime ticking pauses while a command runs
 *  (commandRunning) so frames/inputs stay deterministic for replay. */
export async function applyCommandAsync(s: AgentSession, cmd: Record<string, unknown>,
  source: "agent" | "human" = "agent") {
  const gen = applyCommandGen(s, cmd, source);
  s.commandRunning = true;
  try {
    let r = gen.next();
    let lastYield = Date.now();
    // Pacing is wall-clock only: --pace 1 caps execution at realtime
    // 59.7fps so spectators watch movement at game speed, --pace 2
    // double, default max runs turbo. Frames/inputs (and therefore
    // replay) are identical at any pace.
    const paceStart = Date.now();
    let framesDone = 0;
    while (!r.done) {
      if (r.value) streamFrame(s, true); // rendered frame: push to spectators
      framesDone++;
      if (Number.isFinite(s.pace)) {
        const targetMs = framesDone / (59.7275 * s.pace) * 1000;
        const wait = targetMs - (Date.now() - paceStart);
        if (wait > 1) await new Promise((resolve) => setTimeout(resolve, wait));
        lastYield = Date.now();
      } else if (Date.now() - lastYield >= 8) {
        await new Promise((resolve) => setImmediate(resolve));
        lastYield = Date.now();
      }
      r = gen.next();
    }
    return r.value;
  } finally {
    s.commandRunning = false;
    s.gb.setSkipRender(false);
  }
}

/** Intent pipelining: a human thinks while walking. The agent may
 *  submit the next intent primitive while the current one executes;
 *  the server runs the queue sequentially at pace, so decision
 *  latency overlaps execution instead of adding to it. Depth is
 *  capped to keep the feedback loop honest: strict allows current +
 *  next (2), assisted 8. Deeper queues would be blind scripting.
 *  Commands are recorded when executed, in queue order, so replay
 *  is deterministic. Screenshot endpoints always read the current
 *  framebuffer, mid-execution included. */
export function queueCap(s: AgentSession): number { return s.strict ? 2 : 8; }
export function queueDepth(s: AgentSession): number {
  return s.queue.filter((q) => q.status === "pending" || q.status === "running").length;
}
export function enqueueCommand(s: AgentSession, cmd: Record<string, unknown>,
  screenshot?: ScreenOptions | true): QueuedCommand {
  // Validate now, not at execution: a queued command the agent
  // believes in must not fail silently minutes later.
  if (cmd.action === "macro") {
    if (s.strict) validateStrictSteps(cmd.steps);
    validateMacro(cmd.steps);
  }
  const cap = queueCap(s);
  if (queueDepth(s) >= cap)
    throw new Error(`queue full: depth ${queueDepth(s)}/${cap}${s.strict ? " (strict cap is current+next; wait for a result before queueing more)" : ""}`);
  let resolve!: (r: Record<string, unknown>) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<Record<string, unknown>>((res, rej) => { resolve = res; reject = rej; });
  promise.catch(() => { /* async callers poll /queue instead */ });
  const entry: QueuedCommand = {
    id: s.nextQueueId++, cmd, status: "pending", queuedAtFrame: s.frame,
    screenshot, resolve, reject,
  };
  (entry as unknown as { promise: Promise<Record<string, unknown>> }).promise = promise;
  s.queue.push(entry);
  void processQueue(s);
  return entry;
}
async function processQueue(s: AgentSession) {
  if (s.queueRunning) return;
  s.queueRunning = true;
  try {
    for (;;) {
      const entry = s.queue.find((q) => q.status === "pending");
      if (!entry) break;
      entry.status = "running";
      try {
        const result = await applyCommandAsync(s, entry.cmd) as Record<string, unknown>;
        if (entry.screenshot) {
          const opts: ScreenOptions = typeof entry.screenshot === "object" ? entry.screenshot : {};
          result.screenshot = screenPng(s, opts).toString("base64");
        }
        entry.status = "done"; entry.result = result;
        entry.resolve(result);
      } catch (e) {
        entry.status = "error";
        entry.error = e instanceof Error ? e.message : String(e);
        entry.reject(e instanceof Error ? e : new Error(entry.error));
      }
      // Keep recent results for /queue polling, drop the rest.
      const done = s.queue.filter((q) => q.status === "done" || q.status === "error");
      if (done.length > 20) s.queue = s.queue.filter((q) => !done.slice(0, done.length - 20).includes(q));
    }
  } finally {
    s.queueRunning = false;
  }
}
export function queueStatus(s: AgentSession) {
  const pub = (q: QueuedCommand) => ({
    id: q.id, status: q.status, action: q.cmd.action,
    steps: q.cmd.steps, queuedAtFrame: q.queuedAtFrame,
    ...(q.result ? { result: q.result } : {}),
    ...(q.error ? { error: q.error } : {}),
  });
  return {
    cap: queueCap(s), depth: queueDepth(s), strict: s.strict,
    running: s.queue.filter((q) => q.status === "running").map(pub),
    pending: s.queue.filter((q) => q.status === "pending").map(pub),
    last: s.queue.filter((q) => q.status === "done" || q.status === "error").slice(-5).map(pub),
  };
}

/** Agent narration: reasoning for spectators, Twitch-host style.
 *  Broadcast to the feed and recorded in the JSONL log (replay skips
 *  thoughts; they carry no frames). Not a decision, not an intervention. */
export function postThought(s: AgentSession, text: string) {
  const clean = String(text ?? "").trim().slice(0, 2000);
  if (!clean) throw new Error("thought text required");
  const entry = { type: "thought", source: "agent", text: clean, frame: s.frame, hash: frameHash(s.gb), ts: new Date().toISOString(), run: runStats(s) };
  if (s.recordPath) appendFileSync(s.recordPath, JSON.stringify(entry) + "\n");
  broadcast(s, entry);
  return entry;
}

export class ChatError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** Human-to-agent chat: a hint channel from spectators to the agent.
 *  Off by default (--chat), like co-pilot intervention. Broadcast to
 *  the feed, recorded in the JSONL log (replay skips chat; it carries
 *  no frames), and kept in an inbox the agent polls between decisions.
 *  Counted as chatMessages: assistance to publish for record runs,
 *  neither a decision nor a joypad intervention. Room code is the
 *  only gate; no identity or moderation, trusted networks only. */
export function postChat(s: AgentSession, body: Record<string, unknown>, ip: string): ChatMessage {
  if (!s.chatEnabled) throw new ChatError("chat is disabled (enable with --chat)", 403);
  const text = String(body.text ?? "").trim();
  if (!text) throw new ChatError("chat text required", 400);
  if (text.length > 500) throw new ChatError("chat text over 500 characters", 400);
  const now = Date.now();
  const hits = (s.chatRate.get(ip) ?? []).filter((t) => now - t < 60000);
  if (hits.length >= 10) throw new ChatError("chat rate limit: 10 messages per minute", 429);
  hits.push(now); s.chatRate.set(ip, hits);
  const name = String(body.name ?? "").trim().slice(0, 32) || "spectator";
  s.chatMessages++;
  const entry: ChatMessage = {
    id: s.nextChatId++, type: "chat", source: "human", name, text,
    frame: s.frame, hash: frameHash(s.gb), ts: new Date().toISOString(), run: runStats(s),
  };
  s.chatInbox.push(entry);
  if (s.chatInbox.length > 200) s.chatInbox.splice(0, s.chatInbox.length - 200);
  if (s.recordPath) appendFileSync(s.recordPath, JSON.stringify(entry) + "\n");
  broadcast(s, entry);
  return entry;
}

/** Autosave: whole-machine save state + run stats, written atomically.
 *  Resume restores frame and counters so a timed run survives a restart. */
export function writeAutosave(s: AgentSession, path: string) {
  const payload = {
    type: "pocketwright-autosave", version: 1,
    rom: s.romPath, model: s.gb.model, title: s.gb.cartridgeInfo().title,
    frame: s.frame, savedAt: new Date().toISOString(),
    stats: { decisions: s.decisions, interventions: s.interventions, chatMessages: s.chatMessages, elapsedMs: Date.now() - s.statsStartMs },
    state: s.gb.saveState(),
  };
  writeFileSync(path + ".tmp", JSON.stringify(payload));
  renameSync(path + ".tmp", path);
  s.lastAutosaveFrame = s.frame;
}

export function loadAutosave(s: AgentSession, path: string): { frame: number; savedAt: string } {
  const payload = JSON.parse(readFileSync(path, "utf8"));
  if (payload.type !== "pocketwright-autosave") throw new Error(`not a pocketwright autosave: ${path}`);
  if (payload.model !== s.gb.model || payload.title !== s.gb.cartridgeInfo().title)
    throw new Error(`autosave is for ${payload.title} (${payload.model}), session is ${s.gb.cartridgeInfo().title} (${s.gb.model})`);
  s.gb.loadState(payload.state);
  s.frame = Number(payload.frame ?? 0);
  s.held.clear();
  s.decisions = Number(payload.stats?.decisions ?? 0);
  s.interventions = Number(payload.stats?.interventions ?? 0);
  s.chatMessages = Number(payload.stats?.chatMessages ?? 0);
  // Keep the run clock continuous across the restart.
  s.statsStartMs = Date.now() - Number(payload.stats?.elapsedMs ?? 0);
  s.statsFrame0 = s.frame;
  s.lastAutosaveFrame = s.frame;
  s.lastStreamHash = "";
  return { frame: s.frame, savedAt: String(payload.savedAt ?? "") };
}

const SPECTATOR = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pocketwright — watch an agent play</title>
<style>
  :root{color-scheme:dark} body{margin:0;font:15px/1.5 system-ui,sans-serif;background:#101418;color:#e8ecef}
  header{padding:16px 20px 0} h1{font-size:20px;margin:0} h1 span{color:#8fd18b}
  main{display:flex;gap:16px;padding:16px 20px;flex-wrap:wrap}
  #screen{width:min(92vw,560px);aspect-ratio:160/144;image-rendering:pixelated;background:#0a0d10;border:1px solid #2a343d;border-radius:8px}
  .side{flex:1;min-width:300px;display:flex;flex-direction:column;gap:16px}
  .box{background:#0a0d10;border:1px solid #2a343d;border-radius:8px;padding:10px 14px;overflow:auto}
  .box h2{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#9fb0bc;margin:0 0 8px}
  #chat{flex:1;min-height:180px;max-height:42vh;font-size:14px;display:flex;flex-direction:column}
  #chatlog{flex:1;overflow:auto}
  #chatlog div{padding:4px 0;border-bottom:1px solid #1b232b}
  #chatform{display:flex;gap:8px;margin-top:10px}
  #chatinput{flex:1;background:#101418;color:#e8ecef;border:1px solid #33404c;border-radius:6px;padding:7px 10px;font:inherit}
  #chatinput:disabled,#chatsend:disabled{opacity:.45;cursor:not-allowed}
  #chathint{font-size:12px;margin:6px 0 0}
  #feed{flex:1;min-height:140px;max-height:32vh;font-family:ui-monospace,monospace;font-size:13px}
  #feed div{padding:2px 0;border-bottom:1px solid #1b232b}
  .cmd{color:#8fd18b}.human{color:#e8c87a}.meta{color:#9fb0bc}.thought{color:#d6deeb;font-style:italic;font-family:inherit}.chat-human{color:#e8ecef}.chat-human b{color:#e8c87a}
  button{background:#1b232b;color:#e8ecef;border:1px solid #33404c;border-radius:6px;padding:7px 12px;font:inherit;cursor:pointer}
  .pad button{min-width:48px;touch-action:none;user-select:none}
</style></head><body>
<header><h1>Pocket<span>wright</span> — agent spectator</h1>
<p class="meta" id="meta">connecting…</p>
<p class="meta" id="runstats"></p></header>
<main>
  <div><canvas id="screen" width="160" height="144"></canvas><br><br>
  <div class="pad" id="pad">
    <button data-btn="left">◀</button><button data-btn="up">▲</button>
    <button data-btn="down">▼</button><button data-btn="right">▶</button>
    <button data-btn="b">B</button><button data-btn="a">A</button>
    <button data-btn="select">Select</button><button data-btn="start">Start</button>
  </div><br>
  <button id="shot">Grab screenshot</button>
  <button id="share">Copy drop-in link</button></div>
  <div class="side">
    <div class="box" id="chat"><h2>Agent chat</h2>
      <div id="chatlog" aria-live="polite"></div>
      <form id="chatform">
        <input id="chatinput" maxlength="500" placeholder="Chat to the agent…" disabled>
        <button id="chatsend" type="submit" disabled>Send</button>
      </form>
      <p class="meta" id="chathint">Chat is off. Start serve with --chat to let spectators message the agent.</p>
    </div>
    <div class="box" id="feed" aria-live="polite"><h2>Commands</h2></div>
  </div>
</main>
<script>
const feed=document.getElementById("feed"), chatlog=document.getElementById("chatlog"), canvas=document.getElementById("screen"),
      ctx=canvas.getContext("2d"), meta=document.getElementById("meta"), runstats=document.getElementById("runstats");
const room=new URLSearchParams(location.search).get("room")||"";
let frames=0, fps=0, lastFpsT=performance.now(), curFrame=0, title="";
let ws=null, dc=null, transport="connecting", pace="max", strict=false;
function onFrame(data){
  const buf=new Uint8Array(data);
  if(String.fromCharCode(...buf.subarray(0,4))!=="PWFR")return;
  const dv=new DataView(data);
  curFrame=dv.getUint32(4,true);
  const w=dv.getUint16(8,true), h=dv.getUint16(10,true);
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;canvas.style.aspectRatio=w+"/"+h;}
  const img=ctx.createImageData(w,h), out=img.data;
  if(buf[12]===0){out.set(buf.subarray(14,14+w*h*4));}
  else{
    const palCount=buf[14]|(buf[15]<<8), palOff=16, dataOff=palOff+palCount*4;
    let px=0;
    const put=(idx)=>{const o=px*4,q=palOff+idx*4;
      out[o]=buf[q];out[o+1]=buf[q+1];out[o+2]=buf[q+2];out[o+3]=buf[q+3];px++;};
    if(buf[12]===3){for(let i=0;i<w*h;i++)put(buf[dataOff+i]);}
    else{let p=dataOff;while(p<buf.length){
      const run=buf[p]|(buf[p+1]<<8), idx=buf[p+2]; p+=3;
      for(let i=0;i<run&&px<w*h;i++)put(idx);
    }}
  }
  ctx.putImageData(img,0,0);
  frames++;
  const now=performance.now();
  if(now-lastFpsT>=1000){fps=frames;frames=0;lastFpsT=now;}
  meta.textContent=title+" · frame "+curFrame+" · "+transport+" "+fps+" fps · pace "+(pace==="max"?"max":pace+"x")+(strict?" · strict":"")+" · room "+room;
}
function startWs(){
  if(ws)return;
  transport="websocket";
  ws=new WebSocket("ws://"+location.host+"/stream"+(room?"?room="+encodeURIComponent(room):""));
  ws.binaryType="arraybuffer";
  ws.onmessage=(e)=>onFrame(e.data);
  ws.onclose=()=>{meta.textContent="stream closed";};
}
async function startWebRtc(){
  // WebRTC datachannel first (drop-in over the internet with --stun),
  // WebSocket fallback if UDP/NAT blocks it. Bundled ICE both sides:
  // wait for gathering to finish, one POST, no trickle endpoint.
  try{
    const pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});
    const chan=pc.createDataChannel("pocketwright");
    chan.binaryType="arraybuffer";
    const opened=new Promise((res,rej)=>{
      chan.onopen=()=>res(true);
      setTimeout(()=>rej(new Error("webrtc timeout")),4000);
    });
    chan.onmessage=(e)=>onFrame(e.data);
    chan.onclose=()=>{if(frames===0&&!ws){console.warn("webrtc closed before frames, falling back to websocket");dc=null;startWs();}else meta.textContent="stream closed";};
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise((res)=>{
      if(pc.iceGatheringState==="complete")return res();
      pc.onicegatheringstatechange=()=>{if(pc.iceGatheringState==="complete")res();};
      setTimeout(res,3000);
    });
    const r=await fetch("/webrtc/offer",{method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({room,sdp:pc.localDescription.sdp})});
    if(!r.ok)throw new Error("signaling "+r.status);
    const answer=await r.json();
    await pc.setRemoteDescription(answer);
    await opened;
    dc=chan; transport="webrtc";
    setTimeout(()=>{if(frames===0){console.warn("webrtc open but no frames, falling back to websocket");dc=null;startWs();}},2500);
  }catch(e){ console.warn("webrtc unavailable, falling back to websocket",e); startWs(); }
}
// Localhost: WebSocket is strictly better (no ICE, no UDP). WebRTC is
// for drop-in spectators on other machines. ?transport=webrtc forces it.
const forceRtc=new URLSearchParams(location.search).get("transport")==="webrtc";
if(forceRtc||!["localhost","127.0.0.1","::1"].includes(location.hostname))startWebRtc();else startWs();
const es=new EventSource("/events");
es.onmessage=(e)=>{
  const ev=JSON.parse(e.data);
  if(ev.type==="command"){
    const d=document.createElement("div");
    const what=ev.label||(ev.action==="macro"?"macro ×"+((ev.steps||[]).length)+" steps"
      :ev.action+(ev.button?" "+ev.button:""));
    const who=ev.source==="human"?"human":"agent";
    const m1=document.createElement("span"); m1.className="meta";
    m1.textContent=ev.ts.slice(11,19)+" f"+ev.at+"→"+ev.frame+" ";
    const m2=document.createElement("span"); m2.className=who==="human"?"human":"cmd";
    m2.textContent=who+": "+what+" ";
    const m3=document.createElement("span"); m3.className="meta"; m3.textContent=ev.hash;
    d.append(m1,m2,m3);
    feed.querySelector("h2").after(d);
    showRun(ev.run);
  }
  if(ev.type==="thought"){
    const d=document.createElement("div"); d.className="thought";
    const t=document.createElement("span"); t.className="meta"; t.textContent=ev.ts.slice(11,19)+" f"+ev.frame+" ";
    const b=document.createElement("span"); b.textContent="💭 "+ev.text;
    d.append(t,b); chatlog.prepend(d); showRun(ev.run);
  }
  if(ev.type==="chat"){
    const d=document.createElement("div"); d.className="chat-human";
    const t=document.createElement("span"); t.className="meta"; t.textContent=ev.ts.slice(11,19)+" f"+ev.frame+" ";
    const n=document.createElement("b"); n.textContent=ev.name+": ";
    const b=document.createElement("span"); b.textContent=ev.text;
    d.append(t,n,b); chatlog.prepend(d); showRun(ev.run);
  }
  if(ev.type==="state"){title=ev.title+" · "+ev.model; pace=ev.pace??"max"; strict=!!ev.strict; setChatEnabled(!!ev.chatEnabled);
    if(!room&&ev.room)history.replaceState(null,"","?room="+ev.room);}
};
function sendInput(button,action){
  const msg=JSON.stringify({type:"input",button,action});
  if(dc&&dc.readyState==="open")dc.send(msg);
  else if(ws&&ws.readyState===1)ws.send(msg);
}
for(const el of document.querySelectorAll("[data-btn]")){
  const b=el.dataset.btn;
  el.addEventListener("pointerdown",(e)=>{e.preventDefault();sendInput(b,"press");});
  for(const t of ["pointerup","pointerleave","pointercancel"])
    el.addEventListener(t,()=>sendInput(b,"release"));
}
const KEYMAP={ArrowUp:"up",ArrowDown:"down",ArrowLeft:"left",ArrowRight:"right",KeyZ:"b",KeyX:"a",Enter:"start",ShiftLeft:"select",ShiftRight:"select"};
addEventListener("keydown",(e)=>{if(e.target&&(e.target.tagName==="INPUT"||e.target.tagName==="TEXTAREA"))return;const b=KEYMAP[e.code];if(b&&!e.repeat){e.preventDefault();sendInput(b,"press");}});
addEventListener("keyup",(e)=>{if(e.target&&(e.target.tagName==="INPUT"||e.target.tagName==="TEXTAREA"))return;const b=KEYMAP[e.code];if(b){e.preventDefault();sendInput(b,"release");}});
function showRun(run){
  if(!run)return;
  const t=Math.floor(run.elapsedMs/1000);
  const clock=String(Math.floor(t/60)).padStart(2,"0")+":"+String(t%60).padStart(2,"0");
  runstats.textContent="run "+clock+" · "+run.decisions+" agent decisions · "
    +run.interventions+" human interventions · "+(run.chatMessages||0)+" chat messages · frame "+run.frames+" · "+run.fps+" fps";
}
const chatinput=document.getElementById("chatinput"), chatsend=document.getElementById("chatsend"), chathint=document.getElementById("chathint");
function setChatEnabled(on){
  chatinput.disabled=!on; chatsend.disabled=!on;
  chathint.textContent=on?"Messages go to the agent and are recorded in the session log.":"Chat is off. Start serve with --chat to let spectators message the agent.";
}
document.getElementById("chatform").addEventListener("submit",async(e)=>{
  e.preventDefault();
  const text=chatinput.value.trim(); if(!text)return;
  try{
    const r=await fetch("/chat",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({text})});
    if(!r.ok){const err=await r.json().catch(()=>({})); chathint.textContent=err.error||("chat failed: "+r.status); return;}
    chatinput.value="";
  }catch(err){chathint.textContent="chat failed: "+err;}
});
setInterval(async()=>{try{const st=await (await fetch("/state")).json();showRun(st.run);pace=st.pace??"max";strict=!!st.strict;setChatEnabled(!!st.chatEnabled);}catch(e){}},1000);
document.getElementById("shot").onclick=()=>{
  const a=document.createElement("a");a.href="/screen.png";a.download="pocketwright-frame.png";a.click();
};
document.getElementById("share").onclick=async()=>{
  await navigator.clipboard.writeText(location.href);
  meta.textContent="drop-in link copied: "+location.href;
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


// --- WebSocket (RFC6455, server side, stdlib only) ---
function wsAcceptKey(key: string): string {
  return createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
}
function wsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let head: Buffer;
  if (len < 126) { head = Buffer.alloc(2); head[1] = len; }
  else if (len < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  head[0] = 0x80 | opcode;
  return Buffer.concat([head, payload]);
}
/** Parse masked client frames; returns leftover buffer. */
function wsParse(buf: Buffer, onText: (t: string) => void, onClose: () => void, send: (b: Buffer) => void): Buffer {
  for (;;) {
    if (buf.length < 2) return buf;
    const opcode = buf[0] & 0x0f;
    const masked = (buf[1] & 0x80) !== 0;
    let len = buf[1] & 0x7f, off = 2;
    if (len === 126) { if (buf.length < off + 2) return buf; len = buf.readUInt16BE(off); off += 2; }
    else if (len === 127) { if (buf.length < off + 8) return buf; len = Number(buf.readBigUInt64BE(off)); off += 8; }
    const maskOff = off;
    if (masked) off += 4;
    if (buf.length < off + len) return buf;
    const payload = Buffer.from(buf.subarray(off, off + len));
    if (masked) for (let i = 0; i < len; i++) payload[i] ^= buf[maskOff + (i & 3)];
    buf = buf.subarray(off + len);
    if (opcode === 0x8) { onClose(); return Buffer.alloc(0); }
    if (opcode === 0x9) { send(wsFrame(0xa, payload)); continue; }
    if (opcode === 0x1) onText(payload.toString("utf8"));
  }
}


/** WebRTC signaling: bundled-ICE offer -> answer. The datachannel
 *  becomes a StreamPeer carrying the same PWFR frames + co-pilot
 *  inputs as WS /stream. werift is loaded lazily so a missing/broken
 *  install degrades to WebSocket-only instead of killing serve. */
async function handleWebRtcOffer(s: AgentSession, body: Record<string, unknown>, stun: string[]) {
  const { RTCPeerConnection } = await import("werift");
  const pc = new RTCPeerConnection({
    iceServers: stun.map((urls) => ({ urls })),
  });
  let peer: StreamPeer | undefined;
  pc.ondatachannel = ({ channel }) => {
    peer = {
      id: randomBytes(3).toString("hex"),
      send: (data) => { if (channel.readyState === "open") channel.send(data); },
      buffered: () => channel.bufferedAmount,
      close: () => { try { channel.close(); } catch { /* already closed */ } },
    };
    // Add peer immediately: werift may deliver ondatachannel with the
    // channel already open (browser interop), so waiting for onopen can
    // mean no frames ever and a black spectator. Sends before open are
    // dropped by the readyState guard; realtime/commands stream anyway.
    s.peers.add(peer);
    console.log(`  spectator connected (webrtc, room ${s.room}, peers ${s.peers.size})`);
    channel.onopen = () => { streamFrame(s, true); };
    channel.onmessage = (e: { data: unknown }) => {
      try {
        const msg = JSON.parse(String(e.data));
        if (msg.type === "input" && s.copilot &&
            (msg.action === "press" || msg.action === "release")) {
          applyCommand(s, { action: msg.action, button: String(msg.button ?? "") }, "human");
        }
      } catch { /* ignore malformed peer messages */ }
    };
    channel.onclose = () => { if (peer) s.peers.delete(peer); };
  };
  pc.onconnectionstatechange = () => {
    if (["failed", "closed", "disconnected"].includes(pc.connectionState) && peer)
      s.peers.delete(peer);
  };
  await pc.setRemoteDescription({ type: "offer", sdp: String(body.sdp ?? "") });
  await pc.setLocalDescription(await pc.createAnswer());
  await new Promise<void>((resolve) => {
    if (pc.iceGatheringState === "complete") return resolve();
    pc.onicegatheringstatechange = () => {
      if (pc.iceGatheringState === "complete") resolve();
    };
    setTimeout(resolve, 3000);
  });
  return { type: "answer", sdp: pc.localDescription?.sdp ?? "" };
}

export interface ServeOptions { realtime?: boolean; copilot?: boolean; chat?: boolean; room?: string; stun?: string[]; autosave?: string; autosaveIntervalMs?: number; pace?: number; strict?: boolean }
export function serveAgent(session: AgentSession, port: number, opts: ServeOptions | boolean = false) {
  const o: ServeOptions = typeof opts === "boolean" ? { realtime: opts } : opts;
  const realtime = !!o.realtime;
  if (o.copilot !== undefined) session.copilot = o.copilot;
  if (o.chat !== undefined) session.chatEnabled = o.chat;
  if (o.strict) {
    if (o.pace !== undefined && o.pace !== 1)
      throw new Error(`--strict forces realtime pace 1; --pace ${Number.isFinite(o.pace) ? o.pace : "max"} is assisted category (drop --strict or use --pace 1)`);
    session.strict = true;
    session.pace = 1;
  } else if (o.pace !== undefined) session.pace = o.pace;
  if (session.recordPath)
    appendFileSync(session.recordPath, JSON.stringify({
      type: "run-config", strict: session.strict,
      pace: Number.isFinite(session.pace) ? session.pace : "max",
      copilot: session.copilot, chat: session.chatEnabled,
      ts: new Date().toISOString(),
    }) + "\n");
  if (o.room) session.room = o.room;
  let s = session;
  let timer: ReturnType<typeof setInterval> | undefined;
  if (realtime) {
    timer = setInterval(() => { if (s.commandRunning) return; s.gb.runFrame(); s.frame++; streamFrame(s); }, 1000 / 59.7275);
  }
  let autosaveTimer: ReturnType<typeof setInterval> | undefined;
  if (o.autosave) {
    s.autosavePath = o.autosave;
    autosaveTimer = setInterval(() => {
      if (!s.commandRunning && s.frame !== s.lastAutosaveFrame) {
        try { writeAutosave(s, o.autosave!); } catch (e) { console.error(`autosave failed: ${e instanceof Error ? e.message : e}`); }
      }
    }, o.autosaveIntervalMs ?? 30000);
  }
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, { "content-type": "text/html" }); return res.end(SPECTATOR);
      }
      if (req.method === "GET" && url.pathname === "/screen.png") {
        const regionParam = url.searchParams.get("region");
        const region = regionParam
          ? (() => { const [x, y, w, h] = regionParam.split(",").map(Number); return { x, y, w, h }; })()
          : undefined;
        const scale = url.searchParams.get("scale") ? Number(url.searchParams.get("scale")) : undefined;
        const png = screenPng(s, { scale, region }); // validates before headers
        res.writeHead(200, { "content-type": "image/png" });
        return res.end(png);
      }
      if (req.method === "GET" && url.pathname === "/screen.json") {
        const hash = frameHash(s.gb);
        const since = url.searchParams.get("changedSince") ?? url.searchParams.get("since");
        return json(res, 200, { hash, frame: s.frame, changedSince: since, changed: since === null ? true : hash !== since });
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
      if (req.method === "POST" && url.pathname === "/webrtc/offer") {
        const body = await readBody(req);
        if (body.room && String(body.room) !== s.room)
          return json(res, 404, { error: "unknown room" });
        try {
          return json(res, 200, await handleWebRtcOffer(s, body, o.stun ?? []));
        } catch (e) {
          return json(res, 501, { error: `webrtc unavailable: ${e instanceof Error ? e.message : String(e)}` });
        }
      }
      if (req.method === "POST" && ["/press", "/release", "/step"].includes(url.pathname)) {
        const body = await readBody(req);
        const entry = enqueueCommand(s, { action: url.pathname.slice(1), ...body });
        return json(res, 200, await (entry as unknown as { promise: Promise<Record<string, unknown>> }).promise);
      }
      if (req.method === "POST" && url.pathname === "/macro") {
        const body = await readBody(req);
        const shot = body.screenshot
          ? (typeof body.screenshot === "object" ? body.screenshot as ScreenOptions : true)
          : undefined;
        const entry = enqueueCommand(s, { action: "macro", steps: body.steps }, shot);
        if (url.searchParams.get("async") === "1" || body.async === true)
          return json(res, 202, { queued: true, id: entry.id, queueDepth: queueDepth(s), queueCap: queueCap(s) });
        return json(res, 200, await (entry as unknown as { promise: Promise<Record<string, unknown>> }).promise);
      }
      if (req.method === "GET" && url.pathname === "/queue") {
        return json(res, 200, queueStatus(s));
      }
      if (req.method === "POST" && url.pathname === "/thought") {
        const body = await readBody(req);
        return json(res, 200, postThought(s, String(body.text ?? "")));
      }
      if (req.method === "POST" && url.pathname === "/chat") {
        const body = await readBody(req);
        try {
          return json(res, 200, postChat(s, body, req.socket.remoteAddress ?? "unknown"));
        } catch (e) {
          if (e instanceof ChatError) return json(res, e.status, { error: e.message });
          throw e;
        }
      }
      if (req.method === "GET" && url.pathname === "/chat") {
        const since = Math.max(0, Number(url.searchParams.get("since") ?? 0) | 0);
        return json(res, 200, {
          enabled: s.chatEnabled, lastId: s.nextChatId - 1,
          messages: s.chatInbox.filter((m) => m.id > since),
        });
      }
      if (req.method === "POST" && url.pathname === "/run/reset-stats") {
        s.decisions = 0; s.interventions = 0; s.chatMessages = 0;
        s.statsStartMs = Date.now(); s.statsFrame0 = s.frame;
        broadcast(s, { type: "state", ...stateOf(s) });
        return json(res, 200, stateOf(s));
      }
      if (req.method === "POST" && url.pathname === "/load") {
        if (s.strict) return json(res, 400, { error: "strict mode: /load disabled (no save-state reloads in a strict run)" });
        if (queueDepth(s) > 0) return json(res, 409, { error: "queue busy: wait for queued commands before /load" });
        const body = await readBody(req);
        const path = String(body.path ?? "");
        if (!path || !existsSync(path)) return json(res, 400, { error: `no such ROM: ${path}` });
        const { listeners, peers, room, copilot, chatEnabled, chatInbox, nextChatId, chatRate, chatMessages, autosavePath, pace, strict } = s;
        s = await newSession(path, body.model ? String(body.model) : undefined, s.recordPath);
        s.listeners = listeners; s.peers = peers; s.room = room; s.copilot = copilot;
        s.chatEnabled = chatEnabled; s.chatInbox = chatInbox; s.nextChatId = nextChatId;
        s.chatRate = chatRate; s.chatMessages = chatMessages;
        s.autosavePath = autosavePath; s.pace = pace; s.strict = strict;
        broadcast(s, { type: "state", ...stateOf(s) });
        broadcastFrame(s);
        return json(res, 200, stateOf(s));
      }
      return json(res, 404, { error: "not found", routes: ["GET /", "GET /screen.png", "GET /screen.json", "GET /state", "GET /events", "GET /chat?since=", "WS /stream?room=", "POST /webrtc/offer", "POST /press", "POST /release", "POST /step", "POST /macro", "POST /macro?async=1", "GET /queue", "POST /thought", "POST /chat", "POST /run/reset-stats", "POST /load"] });
    } catch (e) {
      return json(res, 400, { error: e instanceof Error ? e.message : String(e) });
    }
  });
  // Link-cable / signaling rendezvous: two peers join /link?room=<code>,
  // messages are relayed verbatim to the other peer. Serial bytes
  // ({type:"serial",byte}) for link-over-internet today; WebRTC
  // offer/answer ({type:"signal",...}) can ride the same relay later.
  const linkRooms = new Map<string, Set<Socket>>();
  server.on("upgrade", (req, socket: Socket) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const key = req.headers["sec-websocket-key"];
    if (typeof key !== "string") { socket.destroy(); return; }
    if (url.pathname === "/link") {
      const room = url.searchParams.get("room") ?? "";
      if (!room) { socket.write("HTTP/1.1 400 Bad Request\r\n\r\n"); socket.destroy(); return; }
      const peers = linkRooms.get(room) ?? new Set<Socket>();
      if (peers.size >= 2) { socket.write("HTTP/1.1 409 Conflict\r\n\r\n"); socket.destroy(); return; }
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${wsAcceptKey(key)}\r\n\r\n`);
      peers.add(socket); linkRooms.set(room, peers);
      const notify = () => {
        for (const p of peers)
          p.write(wsFrame(0x1, Buffer.from(JSON.stringify({ type: "link", peers: peers.size }))));
      };
      notify();
      let buf: Buffer = Buffer.alloc(0);
      socket.on("data", (chunk: Buffer) => {
        buf = wsParse(Buffer.concat([buf, chunk]), (text) => {
          for (const p of peers)
            if (p !== socket) p.write(wsFrame(0x1, Buffer.from(text)));
        }, () => socket.destroy(), (b) => socket.write(b));
      });
      const leave = () => { peers.delete(socket); if (!peers.size) linkRooms.delete(room); else notify(); };
      socket.on("close", leave);
      socket.on("error", leave);
      return;
    }
    if (url.pathname !== "/stream") { socket.destroy(); return; }
    const room = url.searchParams.get("room");
    if (room && room !== s.room) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n"); socket.destroy(); return;
    }
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${wsAcceptKey(key)}\r\n\r\n`);
    const peer: StreamPeer = {
      id: randomBytes(3).toString("hex"),
      send: (data) => { socket.write(wsFrame(0x2, data)); },
      buffered: () => socket.writableLength,
      close: () => socket.destroy(),
    };
    s.peers.add(peer);
    console.log(`  spectator connected (websocket, room ${s.room}, peers ${s.peers.size})`);
    streamFrame(s, true);
    let buf: Buffer = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      buf = wsParse(Buffer.concat([buf, chunk]), (text) => {
        try {
          const msg = JSON.parse(text);
          if (msg.type === "input" && s.copilot &&
              (msg.action === "press" || msg.action === "release")) {
            applyCommand(s, { action: msg.action, button: String(msg.button ?? "") }, "human");
          }
        } catch { /* ignore malformed peer messages */ }
      }, () => { s.peers.delete(peer); socket.destroy(); },
      (b) => socket.write(b));
    });
    socket.on("close", () => { s.peers.delete(peer); console.log(`  spectator disconnected (peers ${s.peers.size})`); });
    socket.on("error", () => s.peers.delete(peer));
  });
  server.listen(port, () => {
    console.log(`pocketwright agent server: http://localhost:${port}/  (spectator)`);
    console.log(`  ROM ${s.romPath} · ${s.gb.model} · ${s.gb.cartridgeInfo().title}`);
    console.log(`  drop-in link: http://localhost:${port}/?room=${s.room}`);
    console.log(`  agent API: POST /press /release /step /macro(?async=1) /thought /chat /load /webrtc/offer · GET /screen.png /screen.json /state /queue /events /chat · WS /stream?room=${s.room}`);
    console.log(`  spectator chat: ${s.chatEnabled ? "allowed (hint channel; counted as assistance)" : "disabled (enable with --chat)"}`);
    console.log(`  co-pilot inputs: ${s.copilot ? "allowed (localhost/trusted network only)" : "disabled (enable with --copilot)"}`);
    if (s.recordPath) console.log(`  recording commands to ${s.recordPath}`);
    if (o.autosave) console.log(`  autosave: ${o.autosave} every ${Math.round((o.autosaveIntervalMs ?? 30000) / 1000)}s`);
    if (realtime) console.log(`  realtime mode: frames advance at 59.7fps`);
    console.log(`  pace: ${Number.isFinite(s.pace) ? `${s.pace}x realtime (watchable)` : "max (turbo macro stepping)"}`);
    if (s.strict) console.log(`  strict run category: realtime pace 1, intent primitives/sequences per /macro call${s.copilot || s.chatEnabled ? " (copilot/chat on: assistance counted)" : " (clean: no copilot/chat)"}`);
  });
  server.on("close", () => {
    if (timer) clearInterval(timer);
    if (autosaveTimer) clearInterval(autosaveTimer);
    if (o.autosave && s.frame !== s.lastAutosaveFrame) {
      try { writeAutosave(s, o.autosave); } catch { /* best effort on shutdown */ }
    }
  });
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
    const { type, at, frame, hash, ts, source, run, label: _label, result: _result, ...cmd } = entry;
    // Realtime sessions log commands at wall-clock frame offsets;
    // step the gap so replay lands on the same frame as the original.
    if (typeof at === "number" && at > s.frame) {
      for (let i = s.frame; i < at; i++) s.gb.runFrame();
      s.frame = at;
    } else if (at !== s.frame) {
      mismatches++; console.error(`frame drift: log at=${at} replay frame=${s.frame}`);
    }
    applyCommand(s, cmd);
    commands++;
    if (frameHash(s.gb) !== hash) { mismatches++; console.error(`hash mismatch after command ${commands}: log ${hash} replay ${frameHash(s.gb)}`); }
  }
  return { commands, mismatches, frame: s.frame, hash: frameHash(s.gb) };
}
