import type { ActionOutcome, Executor, Observation } from "./executor.js";
export interface ModelDecision { tool: string; args: Record<string, unknown>; thought?: string; phase?: string }
export interface ModelAdapter {
  name: string;
  decide(obs: Observation, tools: ReturnType<Executor["toolDefinitions"]>, lastOutcome?: ActionOutcome): Promise<ModelDecision>;
  usage?: { inputTokens: number; outputTokens: number; costUsd: number };
  metrics?: () => Record<string, unknown>;
}
/** Deterministic mock for CI/dry-run: scripted decisions, then advance/walk north. */
export class MockModel implements ModelAdapter {
  name = "mock";
  usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  constructor(private script: ModelDecision[] = []) {}
  async decide(obs: Observation): Promise<ModelDecision> {
    if (this.script.length) return this.script.shift()!;
    if (obs.screen === "dialogue" || obs.screen === "battle") return { tool: "advanceDialogue", args: {}, thought: "mock: advance text" };
    return { tool: "walk", args: { direction: "up", tiles: 3 }, thought: "mock: walk north" };
  }
}
/** OpenAI-compatible chat completions adapter. Model returns JSON
 * {"tool": "...", "args": {...}, "thought": "..."}. Screenshot is sent
 * as text observation by default; set POKEMON_BENCH_VISION=1 plus a
 * screenshot provider to attach images in a deployment wrapper. */
export class OpenAICompatibleModel implements ModelAdapter {
  usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  constructor(
    public name = process.env.POKEMON_BENCH_MODEL ?? "gpt-4o-mini",
    private base = process.env.POKEMON_BENCH_BASE_URL ?? "https://api.openai.com/v1",
    private apiKey = process.env.POKEMON_BENCH_API_KEY ?? process.env.OPENAI_API_KEY ?? "",
  ) {}
  async decide(obs: Observation, tools: ReturnType<Executor["toolDefinitions"]>): Promise<ModelDecision> {
    if (!this.apiKey) throw new Error("set POKEMON_BENCH_API_KEY (or OPENAI_API_KEY), or use --model mock");
    const prompt = [
      "You play Pokemon Red from pixels only. No RAM. Choose ONE tool call as JSON only.",
      `Tools: ${JSON.stringify(tools)}`,
      `Observation: screen=${obs.screen} pos=${obs.pos} valid=${obs.validDirections.join(",")}`,
      obs.dialogue ? `Dialogue OCR: ${obs.dialogue}` : "",
      `Explored map (@=you #=obstacle .=free ?=unknown):\n${obs.mapAscii}`,
      obs.memorySummary,
      obs.warnings.length ? `Warnings: ${obs.warnings.map(w => w.message).join(" ")}` : "",
      'Reply {"tool":"walk","args":{"direction":"up","tiles":3},"thought":"why"}',
    ].join("\n");
    const r = await fetch(`${this.base}/chat/completions`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({ model: this.name, messages: [{ role: "user", content: prompt }], temperature: 0 }),
    });
    if (!r.ok) throw new Error(`model ${r.status}: ${await r.text()}`);
    const j = await r.json() as { choices: { message: { content: string } }[]; usage?: { prompt_tokens: number; completion_tokens: number } };
    if (j.usage) { this.usage.inputTokens += j.usage.prompt_tokens; this.usage.outputTokens += j.usage.completion_tokens; }
    const text = j.choices[0].message.content.replace(/```json|```/g, "").trim();
    return JSON.parse(text) as ModelDecision;
  }
}
export interface RunResult {
  decisions: number; elapsedMs: number; stopReason: string; blocked: number;
  usage: { inputTokens: number; outputTokens: number; costUsd: number };
  phaseMetrics?: Record<string, unknown>;
  log: { observation: number; screen: string; dialogue?: string; menuText?: string[];
    tool: string; args: Record<string, unknown>; thought?: string; phase?: string;
    pos?: [number, number]; mapId?: string;
    outcome?: string; moved?: number; error?: string }[];
}
/** Autonomous loop: observe -> decide -> dispatch, pipelined by executor.
 * successCheck is evaluator-side (may inspect observation/memory only here;
 * external evaluator may score save/RAM separately, agent never sees it). */
export async function runAutonomous(
  executor: Executor, model: ModelAdapter,
  opts: { maxDecisions?: number; objective?: string; successCheck?: (obs: Observation, ex: Executor) => boolean } = {},
): Promise<RunResult> {
  const start = Date.now(), max = opts.maxDecisions ?? 200;
  if (opts.objective) executor.memory.updateObjective(opts.objective);
  const log: RunResult["log"] = [];
  let stopReason = "max-decisions", blocked = 0;
  let lastOutcome: ActionOutcome | undefined;
  let lastKey = "", repeatCount = 0;
  for (let i = 0; i < max; i++) {
    const obs = await executor.observe();
    if (opts.successCheck?.(obs, executor)) { stopReason = "success"; break; }
    const decision = await model.decide(obs, executor.toolDefinitions(), lastOutcome);
    if (decision.thought) { try { await executor.client.thought(decision.thought); } catch { /* spectator optional */ } }
    const entry: RunResult["log"][number] = { observation: obs.id, screen: obs.screen, dialogue: obs.dialogue, menuText: obs.menuText, tool: decision.tool, args: decision.args, thought: decision.thought, phase: decision.phase, pos: obs.pos, mapId: obs.mapId };
    log.push(entry);
    // Terminal decision: planner done/stuck aborts the run instead
    // of dispatching advanceDialogue on overworld forever.
    if (decision.tool === "done") { stopReason = String(decision.args.reason ?? "done"); break; }
    // Done-loop guard: identical decision on identical screen/hash
    // five times running is a loop, abort and report it.
    const key = `${decision.tool}|${decision.thought ?? ""}|${obs.screen}|${obs.hash}`;
    repeatCount = key === lastKey ? repeatCount + 1 : 0; lastKey = key;
    if (repeatCount >= 4) { stopReason = "done-loop"; break; }
    try {
      const out = await executor.dispatch(decision.tool, decision.args) as ActionOutcome | undefined;
      if (out && typeof out.stopReason === "string") {
        lastOutcome = out;
        entry.outcome = out.stopReason; entry.moved = out.moved;
        if (/blocked/.test(out.stopReason)) blocked++;
      }
    } catch (e) {
      // Transient serve errors (queue full above all) must not kill a
      // long autonomous run. Executor already waits/retries queue-full;
      // this is the belt: log, brief pause, re-observe and continue.
      // maxDecisions bounds a permanently failing dispatch.
      entry.error = e instanceof Error ? e.message : String(e);
      await new Promise(r => setTimeout(r, 250));
    }
  }
  return { decisions: log.length, elapsedMs: Date.now() - start, stopReason, blocked, usage: model.usage ?? { inputTokens: 0, outputTokens: 0, costUsd: 0 }, phaseMetrics: model.metrics?.(), log };
}
