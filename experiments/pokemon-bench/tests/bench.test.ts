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
import { PlannerModel } from "../src/planner.js";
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
  ocr.renderText(f, "DONT GO OUT", 8, 128);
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

test("classifier: choice/title/nickname from real-frame layout", () => {
  // Yes/no choice: dialogue box + bordered light box upper-right.
  const choice = dialogueFrame();
  fillRect(choice, 104, 56, 56, 40, 255); fillRect(choice, 104, 56, 3, 40, 0);
  fillRect(choice, 104, 56, 56, 3, 0);
  assert.equal(classify(choice).kind, "choice");
  // Title: light field, dense logo band, light bottom, no dialogue.
  const title = blankFrame(255);
  for (let i = 0; i < 30; i++) fillRect(title, 16 + (i % 6) * 20, 16 + Math.floor(i / 6) * 12, 14, 8, 0);
  assert.equal(classify(title).kind, "title");
  // Nickname grid rules.
  const nick = blankFrame(255);
  fillRect(nick, 0, 34, 160, 3, 0); fillRect(nick, 0, 114, 160, 3, 0);
  for (let i = 0; i < 45; i++) fillRect(nick, 16 + (i % 9) * 16, 40 + Math.floor(i / 9) * 16, 3, 3, 0);
  assert.equal(classify(nick).kind, "nickname");
});
test("advanceDialogue stops at choice, never blind-A selects", async () => {
  const serve = new MockServe();
  const choice = dialogueFrame();
  fillRect(choice, 104, 56, 56, 40, 255); fillRect(choice, 104, 56, 3, 40, 0);
  fillRect(choice, 104, 56, 56, 3, 0);
  serve.frame = choice;
  let macros = 0;
  const orig = serve.macro.bind(serve);
  serve.macro = async (steps: unknown[], opts?: { async?: boolean }) => { macros++; return orig(steps, opts); };
  const ex = new Executor(serve);
  const o = await ex.advanceDialogue();
  assert.equal(o.stopReason, "choice");
  assert.equal(macros, 0); // no A pressed into the choice
});
test("executor step/sequence intent tools", async () => {
  const ex = new Executor(new MockServe());
  const o = await ex.step("down", 2);
  assert.equal(o.stopReason, "stepped"); assert.equal(o.moved, 2);
  const q = await ex.sequence([{ step: "left" }, { press: "a", frames: 12 }]);
  assert.equal(q.stopReason, "sequence-done");
  assert.match(q.requested, /step left/);
});
test("planner: title->options, flee wild, stray choice NO", async () => {
  const planner = new PlannerModel();
  const ex = new Executor(new MockServe());
  const titleObs = ex.observeFrame((() => { const f = blankFrame(255);
    for (let i = 0; i < 30; i++) fillRect(f, 16 + (i % 6) * 20, 16 + Math.floor(i / 6) * 12, 14, 8, 0);
    return f; })());
  const d1 = await planner.decide(titleObs, ex.toolDefinitions());
  assert.equal(d1.tool, "sequence");
  // Wild battle during navigation phase flees via RUN sequence.
  const nav = new PlannerModel();
  nav.phaseIndex = 8; // route1-a
  const battle = blankFrame(255);
  fillRect(battle, 8, 16, 60, 4, 0); fillRect(battle, 90, 64, 55, 4, 0);
  fillRect(battle, 0, 96, 160, 48, 255); fillRect(battle, 0, 96, 160, 3, 0);
  fillRect(battle, 72, 96, 2, 48, 0); // battle menu split
  fillRect(battle, 110, 10, 30, 30, 120); fillRect(battle, 20, 55, 30, 30, 120);
  const bObs = ex.observeFrame(battle);
  assert.equal(bObs.screen, "battle");
  const d2 = await nav.decide(bObs, ex.toolDefinitions());
  assert.equal(d2.tool, "sequence");
  assert.match(d2.thought ?? "", /RUN/);
});

test("sequence updates spatial pos/map, interrupts on dialogue, transition new map", async () => {
  const over = blankFrame(170);
  for (let i = 0; i < 40; i++) fillRect(over, (i * 37) % 150, (i * 53) % 130, 10, 10, i % 2 ? 90 : 210);
  const serve = new MockServe(); serve.frame = over;
  const ex = new Executor(serve);
  ex.observeFrame(over);
  const q = await ex.sequence([{ step: "left" }, { step: "left" }, { walk: "up", tiles: 2 }]);
  assert.equal(q.stopReason, "sequence-done");
  assert.deepEqual(ex.spatial.pos, [-2, -2]); // was stuck [0,0] all run (planner42)
  assert.ok(ex.spatial.map.tiles.size > 80);
  assert.match(ex.spatial.inspect().ascii, /@/);
  // Interrupt: dialogue appears mid-sequence, remaining steps dropped.
  const serve2 = new MockServe(); serve2.frame = over;
  let macros = 0;
  const orig2 = serve2.macro.bind(serve2);
  serve2.macro = async (steps: unknown[], opts?: { async?: boolean }) => {
    macros++; const r = await orig2(steps, opts); serve2.frame = dialogueFrame(); return r;
  };
  const ex2 = new Executor(serve2); ex2.observeFrame(over);
  const qi = await ex2.sequence([{ step: "down" }, { step: "down" }, { step: "down" }]);
  assert.match(qi.stopReason, /interrupted-dialogue/);
  assert.equal(macros, 1);
  // Transition: discontinuous overworld frame after movement = new map.
  const other = blankFrame(90);
  for (let i = 0; i < 40; i++) fillRect(other, (i * 29) % 150, (i * 41) % 130, 12, 12, i % 2 ? 230 : 30);
  const serve3 = new MockServe(); serve3.frame = over;
  const orig3 = serve3.macro.bind(serve3);
  serve3.macro = async (steps: unknown[], opts?: { async?: boolean }) => {
    const r = await orig3(steps, opts); serve3.frame = other; return r;
  };
  const ex3 = new Executor(serve3); ex3.observeFrame(over);
  await ex3.sequence([{ step: "down" }]);
  assert.equal(ex3.spatial.maps.length, 2);
  assert.equal(ex3.spatial.edges[0].dir, "down");
});
test("planner budget abort + runAutonomous done-loop guard", async () => {
  const ex = new Executor(new MockServe());
  const planner = new PlannerModel();
  planner.attempts = 6; // title budget
  const obs = ex.observeFrame(blankFrame(255));
  const d = await planner.decide(obs, ex.toolDefinitions());
  assert.equal(d.tool, "done");
  assert.match(String(d.args.reason), /planner-stuck:title/);
  assert.equal(planner.metrics().title.outcome, "budget-stuck");
  // Identical decision/screen/hash loops abort instead of burning budget.
  const loopModel = { name: "loop", async decide() {
    return { tool: "advanceDialogue", args: {}, thought: "planner: done" };
  } };
  const r = await runAutonomous(new Executor(new MockServe()), loopModel, { maxDecisions: 50 });
  assert.equal(r.stopReason, "done-loop");
  assert.ok(r.decisions <= 6);
});
