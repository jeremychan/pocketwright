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
export interface Observation {
  id: number; screen: ScreenKind; confidence: number; hash: string;
  dialogue?: string; validDirections: Dir[]; pos: [number, number];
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
  constructor(public client: ServeClient, public category: Category = "strict-vision") {
    if (category === "ram") throw new Error("ram category is evaluator/baseline only; pokemon-bench agent never reads RAM");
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
    if (p.kind === "dialogue" || p.kind === "battle" || p.kind === "menu") {
      dialogue = this.ocr.readDialogue(frame) || undefined;
      if (dialogue) this.dialogueLog.observe(this.observationId, dialogue);
    }
    if (p.kind === "overworld") this.spatial.observeViewport(frame);
    const warnings = this.loops.observe({ observation: this.observationId, pos: this.spatial.pos, dialogue, progress });
    return {
      id: this.observationId, screen: p.kind, confidence: p.confidence, hash: frameHash(frame),
      dialogue, validDirections: this.spatial.validDirections(), pos: [...this.spatial.pos],
      mapAscii: this.spatial.inspect().ascii, memorySummary: this.memory.summary(this.observationId), warnings,
    };
  }
  private async outcome(requested: string, moved: number, stopReason: string, repeatedFailure = false): Promise<ActionOutcome> {
    const observation = await this.observe(moved > 0);
    return { requested, moved, stopReason, position: [...this.spatial.pos], screen: observation.screen, repeatedFailure, observation };
  }
  async press(button: string): Promise<ActionOutcome> {
    await this.client.macro([{ press: button, frames: 12 }]);
    return this.outcome(`press ${button}`, 0, "pressed");
  }
  async walk(dir: Dir, tiles: number): Promise<ActionOutcome> {
    // Async submit + perception polling = pipelining/interrupt surface.
    await this.client.macro([{ walk: dir, tiles }], { async: true });
    let interrupted = "";
    for (let i = 0; i < 200; i++) {
      const q = await this.client.queue();
      const frame = await this.client.screenshot();
      const kind = classify(frame).kind;
      if (kind === "battle" || kind === "dialogue") { interrupted = kind === "battle" ? "battle_started" : "dialogue_started"; }
      if (Number(q.queueDepth ?? 0) === 0) {
        const results = (q.results as Record<string, unknown>[] | undefined) ?? (q.last as Record<string, unknown>[] | undefined) ?? [];
        const last = results[results.length - 1] ?? {};
        const moved = Number(last.tilesMoved ?? (last.result as Record<string, unknown> | undefined)?.tilesMoved ?? 0);
        const blocked = Boolean(last.blocked ?? (last.result as Record<string, unknown> | undefined)?.blocked);
        this.spatial.applyWalk(dir, moved, blocked);
        const warnings = this.loops.observe({ observation: this.observationId + 1, pos: this.spatial.pos, dir, blocked });
        return this.outcome(`walk ${dir} ${tiles}`, moved,
          interrupted || (blocked ? "blocked" : moved >= tiles ? "arrived" : "stopped"),
          warnings.some(w => w.kind === "repeated-block"));
      }
      await new Promise(r => setTimeout(r, 120));
    }
    return this.outcome(`walk ${dir} ${tiles}`, 0, "timeout");
  }
  async walkUntil(dir: Dir, condition: "screen-changes" | "blocked", maxTiles = 15): Promise<ActionOutcome> {
    const step = condition === "blocked"
      ? { walk: dir, untilBlocked: true, maxTiles }
      : { walk: dir, until: { hashChanges: true }, maxTiles };
    const r = await this.client.macro([step]);
    const moved = Number(r.tilesMoved ?? 0), blocked = Boolean(r.blocked);
    if (condition === "screen-changes" && r.conditionMet) this.spatial.transition(dir);
    else this.spatial.applyWalk(dir, moved, blocked);
    return this.outcome(`walk ${dir} until ${condition}`, moved,
      r.conditionMet ? (condition === "screen-changes" ? "transition" : "blocked") : blocked ? "blocked" : "max-tiles");
  }
  async advanceDialogue(maxPresses = 12): Promise<ActionOutcome> {
    let presses = 0;
    for (; presses < maxPresses; presses++) {
      const obs = await this.observe();
      if (obs.screen !== "dialogue" && obs.screen !== "battle") break;
      await this.client.macro([{ press: "a", frames: 10 }]);
      await new Promise(r => setTimeout(r, 250));
    }
    return this.outcome("advanceDialogue", 0, presses >= maxPresses ? "max-presses" : "dialogue-ended");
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
      { name: "press", description: "Press one button", parameters: { button: "a|b|start|select|up|down|left|right" } },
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
      case "press": return this.press(String(args.button));
      case "walk": return this.walk(args.direction as Dir, Number(args.tiles ?? 1));
      case "walkUntil": return this.walkUntil(args.direction as Dir, args.condition as "screen-changes" | "blocked", Number(args.maxTiles ?? 15));
      case "advanceDialogue": return this.advanceDialogue();
      case "waitUntilStable": return this.waitUntilStable();
      case "inspectMap": return this.inspectMap();
      case "remember": return this.remember(args.kind as "fact", String(args.text), args.evidence as string | undefined);
      case "navigateTo": return this.navigateTo(Number(args.x), Number(args.y));
      default: throw new Error(`unknown tool ${name}`);
    }
  }
}
