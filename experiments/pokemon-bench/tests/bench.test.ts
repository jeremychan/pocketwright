import { test } from "node:test";
import assert from "node:assert/strict";
import { blankFrame, fillRect, decodePng } from "../src/frame.js";
import { classify } from "../src/perception.js";
import { Ocr, DialogueLog } from "../src/ocr.js";
import { SpatialMemory } from "../src/map.js";
import { EpisodicMemory } from "../src/memory.js";
import { LoopDetector } from "../src/loops.js";
import { Executor, queueDepthOf, queueCapOf, isQueueFullError, type ServeClient } from "../src/executor.js";
import { MockModel, runAutonomous } from "../src/model.js";
import { TASKS, summarise } from "../src/eval.js";
import { deflateSync } from "node:zlib";

function dialogueFrame() {
  const f = blankFrame(170);
  fillRect(f, 0, 96, 160, 48, 255); fillRect(f, 0, 96, 160, 3, 0); fillRect(f, 0, 141, 160, 3, 0);
  return f;
}
test("classifier: transition/dialogue/battle/menu/overworld", () => {
  assert.equal(classify(blankFrame(255)).kind, "transition");
  assert.equal(classify(dialogueFrame()).kind, "dialogue");
  const battle = blankFrame(255);
  fillRect(battle, 8, 16, 60, 4, 0); fillRect(battle, 90, 64, 55, 4, 0);
  fillRect(battle, 110, 10, 30, 30, 120); fillRect(battle, 20, 55, 30, 30, 120);
  fillRect(battle, 0, 96, 160, 48, 255); fillRect(battle, 0, 96, 160, 3, 0);
  assert.equal(classify(battle).kind, "battle");
  const menu = blankFrame(170);
  fillRect(menu, 88, 0, 72, 96, 255); fillRect(menu, 88, 0, 3, 96, 0); fillRect(menu, 88, 0, 72, 3, 0);
  assert.equal(classify(menu).kind, "menu");
  const over = blankFrame(170);
  for (let i = 0; i < 40; i++) fillRect(over, (i * 37) % 150, (i * 53) % 130, 10, 10, i % 2 ? 90 : 210);
  assert.equal(classify(over).kind, "overworld");
});
test("OCR reads rendered dialogue, dedupes", () => {
  const ocr = new Ocr(), f = dialogueFrame();
  ocr.renderText(f, "OAK: WAIT", 8, 112);
  ocr.renderText(f, "DONT GO OUT", 8, 120);
  assert.match(ocr.readDialogue(f), /OAK: WAIT/);
  assert.match(ocr.readDialogue(f), /DONT GO OUT/);
  const log = new DialogueLog();
  assert.equal(log.observe(1, "hi"), true);
  assert.equal(log.observe(2, "hi"), false);
  assert.equal(log.observe(3, "bye"), true);
});
test("map stitching, blocked obstacle, transition, A* explored only", () => {
  const s = new SpatialMemory();
  const f = blankFrame(200);
  s.observeViewport(f);
  assert.ok(s.map.tiles.size >= 80);
  s.applyWalk("up", 3, true);
  assert.deepEqual(s.pos, [0, -3]);
  assert.equal(s.map.get(0, -4)?.kind, "obstacle");
  assert.ok(!s.validDirections().includes("up"));
  assert.match(s.inspect().ascii, /@/);
  assert.ok(s.unexploredBoundaries().length > 0);
  const path = s.navigateTo(2, -3);
  assert.ok(path && path.length >= 2);
  assert.equal(s.navigateTo(99, 99), null); // unexplored forbidden
  s.transition("up", "route-1");
  assert.equal(s.maps.length, 2);
  assert.equal(s.edges[0].dir, "up");
  const restored = SpatialMemory.fromJSON(JSON.parse(JSON.stringify(s.toJSON())));
  assert.equal(restored.maps.length, 2);
});
test("episodic memory facts vs hypotheses, stale party", () => {
  const m = new EpisodicMemory();
  m.updateObjective("Deliver parcel");
  m.rememberFact("Selected Squirtle", 103, "battle sprite");
  m.recordHypothesis("North leads to Viridian");
  m.observeParty([{ name: "SQUIRTLE", level: 5 }], 103);
  assert.match(m.summary(200), /stale/);
  assert.equal(m.recall("squirtle").length, 1);
  assert.equal(EpisodicMemory.fromJSON(m.toJSON()).objective, "Deliver parcel");
});
test("loop detector blocked/oscillation/dialogue/no-progress", () => {
  const d = new LoopDetector();
  assert.equal(d.observe({ observation: 1, pos: [0, 0], dir: "up", blocked: true }).length, 0);
  assert.ok(d.observe({ observation: 2, pos: [0, 0], dir: "up", blocked: true }).some(w => w.kind === "repeated-block"));
  const d2 = new LoopDetector();
  let warnings: ReturnType<LoopDetector["observe"]> = [];
  for (let i = 0; i < 8; i++) warnings = d2.observe({ observation: i + 1, pos: i % 2 ? [1, 0] : [0, 0] });
  assert.ok(warnings.some(w => w.kind === "oscillation"));
  const d3 = new LoopDetector();
  d3.observe({ observation: 1, pos: [0, 0], dialogue: "same", progress: true });
  d3.observe({ observation: 2, pos: [0, 0], dialogue: "same" });
  assert.ok(d3.observe({ observation: 3, pos: [0, 0], dialogue: "same" }).some(w => w.kind === "repeated-dialogue"));
  assert.ok(d3.observe({ observation: 16, pos: [0, 0] }).some(w => w.kind === "no-progress"));
});
class MockServe implements ServeClient {
  frame = blankFrame(200); queueDepth = 0; lastResult: Record<string, unknown> = {};
  async screenshot() { return this.frame; }
  async macro(steps: unknown[], opts?: { async?: boolean }) {
    const step = steps[0] as Record<string, unknown>;
    if (step.walk) this.lastResult = { tilesMoved: step.tiles ?? 1, blocked: false };
    if (opts?.async) { this.queueDepth = 0; return { queued: true }; }
    return this.lastResult;
  }
  async queue() { return { queueDepth: 0, results: [this.lastResult] }; }
  async state() { return { title: "POKEMON RED", model: "DMG" }; }
  async thought() { return { ok: true }; }
}
test("executor walk outcome, strict navigate forbidden, nav category A*", async () => {
  const ex = new Executor(new MockServe(), "strict-vision");
  const o = await ex.walk("up", 3);
  assert.equal(o.moved, 3); assert.equal(o.stopReason, "arrived");
  assert.deepEqual(o.position, [0, -3]);
  await assert.rejects(() => ex.navigateTo(1, -3), /strict-vision/);
  const nav = new Executor(new MockServe(), "vision-navigation");
  nav.spatial.observeViewport(blankFrame(200));
  const n = await nav.navigateTo(2, 0);
  assert.equal(n.stopReason, "arrived");
  assert.throws(() => new Executor(new MockServe(), "ram"), /never reads RAM/);
});
/** Live muse-vm regression: strict serve queue full (depth 2/2) made
 * macro 400 and killed runAutonomous at decision 1. Real /queue shape
 * is {cap, depth, last}; executor must wait for a slot, retry on
 * queue-full race, wait for its own result id, and never crash. */
class QueueFullServe implements ServeClient {
  frame = blankFrame(200);
  queuePolls = 0; macroAttempts = 0; submitted = false;
  async screenshot() { return this.frame; }
  async macro(steps: unknown[], opts?: { async?: boolean }) {
    this.macroAttempts++;
    if (this.macroAttempts <= 2) throw new Error('macro 400: {"error":"queue full: depth 2/2 (strict cap is current+next; wait for a result before queueing more)"}');
    this.submitted = true;
    const step = steps[0] as Record<string, unknown>;
    if (opts?.async) return { queued: true, id: 7, queueDepth: 1, queueCap: 2 };
    return { tilesMoved: step.tiles ?? 0, blocked: false };
  }
  async queue() {
    this.queuePolls++;
    if (!this.submitted && this.queuePolls <= 2) return { cap: 2, depth: 2, strict: true, running: [{}], pending: [{}], last: [] };
    if (this.submitted) return { cap: 2, depth: 0, strict: true, running: [], pending: [], last: [{ id: 7, status: "done", result: { tilesMoved: 3, blocked: false } }] };
    return { cap: 2, depth: 0, strict: true, running: [], pending: [], last: [] };
  }
  async state() { return { title: "POKEMON RED", model: "DMG", strict: true, queueDepth: 2, queueCap: 2 }; }
  async thought() { return { ok: true }; }
}
test("queue-full: waits for slot, retries, walk completes; autonomous survives", async () => {
  assert.equal(queueDepthOf({ depth: 2, cap: 2 }), 2);
  assert.equal(queueCapOf({ depth: 2, cap: 2 }), 2);
  assert.equal(queueDepthOf({ queueDepth: 1 }), 1);
  assert.ok(isQueueFullError(new Error("macro 400: queue full: depth 2/2")));
  const serve = new QueueFullServe();
  const ex = new Executor(serve, "strict-vision", { queuePollMs: 1, queueWaitMs: 5000 });
  const o = await ex.walk("up", 3);
  assert.equal(o.moved, 3);
  assert.equal(o.stopReason, "arrived");
  assert.equal(serve.macroAttempts, 3); // two queue-full rejections, then success
  assert.ok(serve.queuePolls >= 3); // waited while depth == cap
  // Autonomous loop: queue-full on first dispatches is logged/retried, not fatal.
  const serve2 = new QueueFullServe();
  const ex2 = new Executor(serve2, "strict-vision", { queuePollMs: 1, queueWaitMs: 5000 });
  const r = await runAutonomous(ex2, new MockModel(), { maxDecisions: 3, objective: "north" });
  assert.equal(r.decisions, 3);
  assert.equal(r.stopReason, "max-decisions");
});
test("autonomous mock run + eval summary", async () => {
  const ex = new Executor(new MockServe());
  const r = await runAutonomous(ex, new MockModel(), { maxDecisions: 5, objective: "north" });
  assert.equal(r.decisions, 5);
  assert.ok(TASKS.some(t => t.id === "pallet-exit"));
  const s = summarise([{ task: "x", run: 1, success: true, decisions: 10, elapsedMs: 1000, costUsd: 0, stopReason: "success" }]);
  assert.equal(s.successRate, 1);
});
test("PNG decoder round-trips RGBA", () => {
  const w = 4, h = 2, raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * (1 + w * 4) + 1 + x * 4;
    raw[p] = 255; raw[p + 1] = 0; raw[p + 2] = 0; raw[p + 3] = 255;
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type), data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  const f = decodePng(png);
  assert.equal(f.width, 4); assert.ok(f.gray[0] > 100 && f.gray[0] < 160);
});
