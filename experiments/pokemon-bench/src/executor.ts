import { decodePng, frameHash, type Frame } from "./frame.js";
import { classify, type Perception, type ScreenKind } from "./perception.js";
import { Ocr, DialogueLog } from "./ocr.js";
import { SpatialMemory, type Dir } from "./map.js";
import { EpisodicMemory } from "./memory.js";
import { LoopDetector, type LoopWarning } from "./loops.js";

export type Category = "strict-vision" | "vision-navigation" | "assisted" | "ram";
export interface ServeClient {
  screenshot(): Promise<Frame>;
  macro(steps: unknown[], opts?: { async?: boolean }): Promise<Record<string, unknown>>;
  queue(): Promise<Record<string, unknown>>;
  state(): Promise<Record<string, unknown>>;
  thought(text: string): Promise<unknown>;
}
export class HttpServeClient implements ServeClient {
  constructor(public base = process.env.POCKETWRIGHT_SERVE ?? "http://127.0.0.1:8317") {}
  async screenshot() {
    const r = await fetch(`${this.base}/screen.png`);
    if (!r.ok) throw new Error(`screen.png ${r.status}`);
    return decodePng(Buffer.from(await r.arrayBuffer()));
  }
  async macro(steps: unknown[], opts?: { async?: boolean }) {
    const r = await fetch(`${this.base}/macro${opts?.async ? "?async=1" : ""}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ steps }),
    });
    const j = await r.json() as Record<string, unknown>;
    if (!r.ok) throw new Error(`macro ${r.status}: ${JSON.stringify(j)}`);
    return j;
  }
  async queue() { return await (await fetch(`${this.base}/queue`)).json() as Record<string, unknown>; }
  async state() { return await (await fetch(`${this.base}/state`)).json() as Record<string, unknown>; }
  async thought(text: string) {
    return await (await fetch(`${this.base}/thought`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) })).json();
  }
}
/** Serve /queue shape: {cap, depth, running, pending, last}. Older
 * mocks used {queueCap, queueDepth, results}; accept both. Reading
 * only queueDepth was the live bug: walk saw depth 0 instantly,
 * returned before executing, and follow-up macros filled the strict
 * cap (current+next) until serve rejected with 400 queue full. */
export function queueDepthOf(q: Record<string, unknown>): number {
  if (typeof q.depth === "number") return q.depth;
  if (typeof q.queueDepth === "number") return q.queueDepth;
  const running = Array.isArray(q.running) ? q.running.length : 0;
  const pending = Array.isArray(q.pending) ? q.pending.length : 0;
  return running + pending;
}
export function queueCapOf(q: Record<string, unknown>): number {
  if (typeof q.cap === "number") return q.cap;
  if (typeof q.queueCap === "number") return q.queueCap;
  return Number.POSITIVE_INFINITY;
}
export function isQueueFullError(e: unknown): boolean {
  return /queue full/i.test(e instanceof Error ? e.message : String(e));
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/** Fraction of sampled pixels that changed a lot between frames. */
export function frameDiffFraction(a: Frame, b: Frame): number {
  let diff = 0, n = 0;
  for (let y = 0; y < Math.min(a.height, b.height); y += 4)
    for (let x = 0; x < Math.min(a.width, b.width); x += 4) {
      n++; if (Math.abs(a.gray[y * a.width + x] - b.gray[y * b.width + x]) > 60) diff++;
    }
  return n ? diff / n : 0;
}
const DIRS: Dir[] = ["up", "down", "left", "right"];
export interface Observation {
  id: number; screen: ScreenKind; confidence: number; hash: string;
  dialogue?: string; menuText: string[]; features: Record<string, number>;
  validDirections: Dir[]; pos: [number, number];
  mapId: string; boundaries: number; failed: { dir: Dir; at: [number, number]; count: number }[];
  mapAscii: string; memorySummary: string; warnings: LoopWarning[];
}
export interface ActionOutcome {
  requested: string; moved: number; stopReason: string;
  position: [number, number]; screen: ScreenKind; repeatedFailure: boolean;
  observation: Observation;
}
/** Executor: tools for model, outcomes with stop reasons, interrupt on
 * battle/dialogue/transition during queued movement (poll perception
 * while async macro runs; discard remaining queue intent by not
 * submitting further steps and reporting interruption). */
export class Executor {
  observationId = 0;
  spatial = new SpatialMemory();
  memory = new EpisodicMemory();
  loops = new LoopDetector();
  ocr = new Ocr();
  dialogueLog = new DialogueLog();
  lastFrame?: Frame;
  lastPerception?: Perception;
  private prevOverworldFrame?: Frame;
  private lastMoveDir?: Dir;
  private movedSinceObserve = false;
  constructor(
    public client: ServeClient,
    public category: Category = "strict-vision",
    public opts: { queuePollMs?: number; queueWaitMs?: number } = {},
  ) {
    if (category === "ram") throw new Error("ram category is evaluator/baseline only; pokemon-bench agent never reads RAM");
  }
  /** Submit a macro respecting the serve queue cap. Polls /queue and
   * waits for a slot before submitting; on a queue-full rejection
   * (race: slot taken between poll and POST) backs off and retries.
   * Transient queue-full must never crash the autonomous loop. */
  async submitMacro(steps: unknown[], opts?: { async?: boolean }): Promise<Record<string, unknown>> {
    const pollMs = this.opts.queuePollMs ?? 120;
    const deadline = Date.now() + (this.opts.queueWaitMs ?? 120_000);
    let backoff = pollMs;
    for (;;) {
      try {
        const q = await this.client.queue();
        if (queueDepthOf(q) < queueCapOf(q)) return await this.client.macro(steps, opts);
      } catch (e) {
        if (!isQueueFullError(e)) throw e;
      }
      if (Date.now() >= deadline) throw new Error("queue full: no slot freed before queueWaitMs deadline");
      await sleep(backoff);
      backoff = Math.min(backoff * 2, 1000);
    }
  }
  async observe(progress = false): Promise<Observation> {
    const frame = await this.client.screenshot();
    return this.observeFrame(frame, progress);
  }
  observeFrame(frame: Frame, progress = false): Observation {
    this.observationId++;
    const p = classify(frame);
    this.lastFrame = frame; this.lastPerception = p;
    let dialogue: string | undefined;
    if (p.kind === "dialogue" || p.kind === "battle" || p.kind === "menu" || p.kind === "choice") {
      dialogue = this.ocr.readDialogue(frame) || undefined;
      if (dialogue) this.dialogueLog.observe(this.observationId, dialogue);
    }
    const menuText = (p.kind === "menu" || p.kind === "choice" || p.kind === "battle")
      ? this.ocr.readMenus(frame) : [];
    if (p.kind === "overworld") {
      // Scene transition (door/stairs): overworld frame discontinuous
      // with previous overworld frame after movement => new local map.
      // Continuous scrolling (Pallet->Route1) diffs far less.
      if (this.prevOverworldFrame && this.movedSinceObserve && this.lastMoveDir
        && frameDiffFraction(this.prevOverworldFrame, frame) > 0.62) {
        this.spatial.transition(this.lastMoveDir);
      }
      this.spatial.observeViewport(frame);
      this.prevOverworldFrame = frame;
    } else if (p.kind === "battle" || p.kind === "menu" || p.kind === "title" || p.kind === "nickname") {
      this.prevOverworldFrame = undefined; // battle/menu return is not a map transition
    }
    this.movedSinceObserve = false;
    const warnings = this.loops.observe({ observation: this.observationId, pos: this.spatial.pos, dialogue, progress });
    return {
      id: this.observationId, screen: p.kind, confidence: p.confidence, hash: frameHash(frame),
      dialogue, menuText, features: p.features, validDirections: this.spatial.validDirections(), pos: [...this.spatial.pos],
      mapId: this.spatial.map.id, boundaries: this.spatial.unexploredBoundaries().length,
      failed: this.spatial.failed.map(f => ({ ...f, at: [...f.at] as [number, number] })),
      mapAscii: this.spatial.inspect().ascii, memorySummary: this.memory.summary(this.observationId), warnings,
    };
  }
  private async outcome(requested: string, moved: number, stopReason: string, repeatedFailure = false): Promise<ActionOutcome> {
    const observation = await this.observe(moved > 0);
    return { requested, moved, stopReason, position: [...this.spatial.pos], screen: observation.screen, repeatedFailure, observation };
  }
  private outcomeWithObs(requested: string, moved: number, stopReason: string, observation: Observation): ActionOutcome {
    return { requested, moved, stopReason, position: [...this.spatial.pos], screen: observation.screen, repeatedFailure: false, observation };
  }
  private noteMove(dir: Dir) { this.lastMoveDir = dir; this.movedSinceObserve = true; }
  async press(button: string, frames = 12): Promise<ActionOutcome> {
    await this.submitMacro([{ press: button, frames }]);
    let moved = 0;
    if (DIRS.includes(button as Dir) && frames >= 16) {
      this.spatial.applyStep(button as Dir); this.noteMove(button as Dir); moved = 1;
    }
    return this.outcome(`press ${button}`, moved, "pressed");
  }
  /** One-tile step via timed directional press (16 frames = 1 tile
   * in Gen-1). Reliable indoors/small maps where scroll-counted
   * walk overshoots because background does not scroll. */
  async step(dir: Dir, tiles = 1): Promise<ActionOutcome> {
    const steps = Array.from({ length: tiles }, () => ({ press: dir, frames: 16 }));
    await this.submitMacro(steps);
    for (let i = 0; i < tiles; i++) this.spatial.applyStep(dir);
    this.noteMove(dir);
    return this.outcome(`step ${dir} ${tiles}`, tiles, "stepped");
  }
  /** Intent sequence in one decision: [{press,frames}|{walk,tiles}|
   * {step}]. Executed step-by-step with perception between intents
   * (still ONE planner decision): spatial position/map update per
   * step, scene transitions start a new local map, and a battle/
   * dialogue/choice interrupt stops the remaining intents instead
   * of marching blind. Previously the whole sequence was one macro
   * and spatial memory never moved (pos stuck [0,0] all run). */
  async sequence(steps: Record<string, unknown>[]): Promise<ActionOutcome> {
    const label = steps.map(st => st.walk ? `walk ${st.walk} ${st.tiles ?? ""}`.trim()
      : st.step ? `step ${st.step}` : `press ${st.press}`).join(" -> ");
    const startScreen = this.lastPerception?.kind ?? "overworld";
    let moved = 0;
    let obs: Observation | undefined;
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      if (typeof st.walk === "string") {
        const dir = st.walk as Dir;
        const r = await this.submitMacro([{ walk: dir, tiles: Number(st.tiles ?? 1),
          ...(st.until ? { until: st.until } : {}),
          ...(st.untilBlocked ? { untilBlocked: true, maxTiles: st.maxTiles } : {}) }]);
        const tilesMoved = Number(r.tilesMoved ?? 0), blocked = Boolean(r.blocked);
        this.spatial.applyWalk(dir, tilesMoved, blocked);
        this.noteMove(dir); moved += tilesMoved;
        obs = await this.observe(tilesMoved > 0);
        if (blocked) return this.outcomeWithObs(label, moved, `blocked-step-${i}`, obs);
      } else if (typeof st.step === "string") {
        const dir = st.step as Dir;
        await this.submitMacro([{ press: dir, frames: 16 }]);
        // Steps during dialogue/menu don't move the player; only
        // count assumed movement from an overworld start.
        if (!["battle", "title", "nickname"].includes(startScreen)) { this.spatial.applyStep(dir); this.noteMove(dir); moved++; }
        obs = await this.observe(true);
      } else {
        const button = String(st.press), frames = Number(st.frames ?? 12);
        await this.submitMacro([{ press: button, frames }]);
        if (!["battle", "title", "nickname"].includes(startScreen) && DIRS.includes(button as Dir) && frames >= 16) {
          this.spatial.applyStep(button as Dir); this.noteMove(button as Dir); moved++;
        }
        obs = await this.observe();
      }
      // Interrupt: navigation intent hit battle/dialogue/nickname,
      // or a real YES/NO choice. Indoor overworld with black bands
      // classifies menu/choice and must not interrupt movement.
      if (startScreen === "overworld" && i < steps.length - 1 && obs
        && (["battle", "dialogue", "nickname"].includes(obs.screen)
          || (obs.screen === "choice" && /YES/.test(obs.menuText.join(" "))))) {
        return this.outcomeWithObs(label, moved, `interrupted-${obs.screen}-step-${i}`, obs);
      }
    }
    return this.outcomeWithObs(label, moved, "sequence-done", obs ?? await this.observe());
  }
  async walk(dir: Dir, tiles: number): Promise<ActionOutcome> {
    // Async submit + perception polling = pipelining/interrupt surface.
    // submitMacro waits for a queue slot; then wait for THIS command's
    // result (by id when serve provides one), not merely depth 0, so a
    // pipelined next intent cannot be mistaken for ours or vice versa.
    const submitted = await this.submitMacro([{ walk: dir, tiles }], { async: true });
    const id = typeof submitted.id === "number" ? submitted.id : undefined;
    let interrupted = "";
    const deadline = Date.now() + (this.opts.queueWaitMs ?? 120_000);
    for (;;) {
      const q = await this.client.queue();
      const frame = await this.client.screenshot();
      const kind = classify(frame).kind;
      if (kind === "battle" || kind === "dialogue" || kind === "choice") { interrupted = kind === "battle" ? "battle_started" : "dialogue_started"; }
      const results = (q.last as Record<string, unknown>[] | undefined) ?? (q.results as Record<string, unknown>[] | undefined) ?? [];
      const entry = id !== undefined ? results.find(r => r.id === id) : undefined;
      const done = entry !== undefined
        || (id === undefined && queueDepthOf(q) === 0)
        // Result aged out of serve's last-5 window: a later id finished.
        || (id !== undefined && queueDepthOf(q) === 0 && results.some(r => typeof r.id === "number" && r.id > id));
      if (done) {
        const last = entry ?? results[results.length - 1] ?? {};
        if (last.status === "error" || last.error) {
          return this.outcome(`walk ${dir} ${tiles}`, 0, `error: ${String(last.error ?? "queued command failed")}`);
        }
        const result = (last.result as Record<string, unknown> | undefined) ?? last;
        const moved = Number(result.tilesMoved ?? 0);
        const blocked = Boolean(result.blocked);
        this.spatial.applyWalk(dir, moved, blocked); this.noteMove(dir);
        const warnings = this.loops.observe({ observation: this.observationId + 1, pos: this.spatial.pos, dir, blocked });
        return this.outcome(`walk ${dir} ${tiles}`, moved,
          interrupted || (blocked ? "blocked" : moved >= tiles ? "arrived" : "stopped"),
          warnings.some(w => w.kind === "repeated-block"));
      }
      if (Date.now() >= deadline) return this.outcome(`walk ${dir} ${tiles}`, 0, "timeout");
      await sleep(this.opts.queuePollMs ?? 120);
    }
  }
  async walkUntil(dir: Dir, condition: "screen-changes" | "blocked", maxTiles = 15): Promise<ActionOutcome> {
    const step = condition === "blocked"
      ? { walk: dir, untilBlocked: true, maxTiles }
      : { walk: dir, until: { hashChanges: true }, maxTiles };
    const r = await this.submitMacro([step]);
    const moved = Number(r.tilesMoved ?? 0), blocked = Boolean(r.blocked);
    if (condition === "screen-changes" && r.conditionMet) this.spatial.transition(dir);
    else this.spatial.applyWalk(dir, moved, blocked);
    this.noteMove(dir);
    return this.outcome(`walk ${dir} until ${condition}`, moved,
      r.conditionMet ? (condition === "screen-changes" ? "transition" : "blocked") : blocked ? "blocked" : "max-tiles");
  }
  /** Press A through dialogue text only. Stops at choice/menu/
   * nickname/title and at battle menu (FIGHT/RUN visible): blind
   * A there selects NEW NAME / YES / nickname letters — the live
   * failure that named the rival AAAAAAA. Caller decides choices. */
  async advanceDialogue(maxPresses = 24): Promise<ActionOutcome> {
    let presses = 0, stop = "dialogue-ended", transitionPolls = 0;
    for (; presses < maxPresses; presses++) {
      const obs = await this.observe();
      // Transition frames between dialogue pages: wait, don't burn
      // a decision returning dialogue-ended (planner44 intro: 65
      // transition screens, 69 advanceDialogue decisions).
      if (obs.screen === "transition" && transitionPolls < 12) {
        transitionPolls++; presses--; await sleep(200); continue;
      }
      if (obs.screen === "choice" || obs.screen === "nickname") { stop = "choice"; break; }
      // Menu with choice words stops; info pages (Pokedex) classified
      // menu advance with A.
      if (obs.screen === "menu" && obs.menuText.some(t => /YES|NEW NAME|FIGHT|RUN|NEW GAME/.test(t))) { stop = "choice"; break; }
      if (obs.screen === "battle" && (obs.features.battleMenu ?? 0) > 0.5) { stop = "battle-menu"; break; }
      if (obs.screen !== "dialogue" && obs.screen !== "battle" && obs.screen !== "menu") break;
      await this.submitMacro([{ press: "a", frames: 10 }]);
      await new Promise(r => setTimeout(r, 80));
    }
    if (presses >= maxPresses) stop = "max-presses";
    return this.outcome("advanceDialogue", 0, stop);
  }
  async waitUntilStable(maxPolls = 40): Promise<ActionOutcome> {
    let last = "", stable = 0;
    for (let i = 0; i < maxPolls; i++) {
      const f = await this.client.screenshot(), h = frameHash(f);
      stable = h === last ? stable + 1 : 0; last = h;
      if (stable >= 3) break;
      await new Promise(r => setTimeout(r, 200));
    }
    return this.outcome("waitUntilStable", 0, stable >= 3 ? "stable" : "timeout");
  }
  inspectMap() { return this.spatial.inspect(); }
  remember(kind: "fact" | "hypothesis" | "objective" | "location", text: string, evidence?: string) {
    if (kind === "fact") this.memory.rememberFact(text, this.observationId, evidence);
    else if (kind === "hypothesis") this.memory.recordHypothesis(text);
    else if (kind === "objective") this.memory.updateObjective(text);
    else this.memory.markLocation(text, this.observationId);
    return { ok: true, memorySummary: this.memory.summary(this.observationId) };
  }
  /** vision+navigation only: A* over explored tiles. Strict forbids. */
  async navigateTo(x: number, y: number): Promise<ActionOutcome> {
    if (this.category === "strict-vision") throw new Error("navigateTo forbidden in strict-vision; use walk intents (vision-navigation category enables A* over explored tiles)");
    const dirs = this.spatial.navigateTo(x, y);
    if (!dirs) return this.outcome(`navigateTo ${x},${y}`, 0, "unexplored-or-unreachable");
    let moved = 0;
    for (const d of dirs) {
      const o = await this.walk(d, 1); moved += o.moved;
      if (o.stopReason !== "arrived") return { ...o, requested: `navigateTo ${x},${y}`, moved };
    }
    return this.outcome(`navigateTo ${x},${y}`, moved, "arrived");
  }
  toolDefinitions() {
    return [
      { name: "press", description: "Press one button", parameters: { button: "a|b|start|select|up|down|left|right", frames: "number?" } },
      { name: "step", description: "Step N tiles via timed press (indoors)", parameters: { direction: "up|down|left|right", tiles: "number" } },
      { name: "sequence", description: "Intent sequence press/step/walk in one decision", parameters: { steps: "array" } },
      { name: "walk", description: "Walk up to N tiles in a direction", parameters: { direction: "up|down|left|right", tiles: "number" } },
      { name: "walkUntil", description: "Walk until screen changes or blocked", parameters: { direction: "up|down|left|right", condition: "screen-changes|blocked", maxTiles: "number" } },
      { name: "advanceDialogue", description: "Press A until dialogue/battle text ends or choice", parameters: {} },
      { name: "waitUntilStable", description: "Wait for animation/transition to settle", parameters: {} },
      { name: "inspectMap", description: "Explored map ASCII, position, boundaries, failures", parameters: {} },
      { name: "remember", description: "Record fact/hypothesis/objective/location with evidence", parameters: { kind: "fact|hypothesis|objective|location", text: "string" } },
      ...(this.category === "vision-navigation" ? [{ name: "navigateTo", description: "A* over explored tiles only", parameters: { x: "number", y: "number" } }] : []),
    ];
  }
  async dispatch(name: string, args: Record<string, unknown>): Promise<unknown> {
    switch (name) {
      case "press": return this.press(String(args.button), Number(args.frames ?? 12));
      case "step": return this.step(args.direction as Dir, Number(args.tiles ?? 1));
      case "sequence": return this.sequence(args.steps as Record<string, unknown>[]);
      case "walk": return this.walk(args.direction as Dir, Number(args.tiles ?? 1));
      case "walkUntil": return this.walkUntil(args.direction as Dir, args.condition as "screen-changes" | "blocked", Number(args.maxTiles ?? 15));
      case "advanceDialogue": return this.advanceDialogue(Number(args.maxPresses ?? 24));
      case "waitUntilStable": return this.waitUntilStable();
      case "inspectMap": return this.inspectMap();
      case "remember": return this.remember(args.kind as "fact", String(args.text), args.evidence as string | undefined);
      case "navigateTo": return this.navigateTo(Number(args.x), Number(args.y));
      default: throw new Error(`unknown tool ${name}`);
    }
  }
}
