import type { Executor } from "./executor.js";
import { runAutonomous, type ModelAdapter } from "./model.js";
export interface CheckpointTask {
  id: string; title: string; objective: string;
  /** Dev checkpoint: save-state/autosave file to resume (dev only).
   * Final autonomous runs must start from power-on, no checkpoints. */
  checkpoint?: string;
  successHint: string;
}
export const TASKS: CheckpointTask[] = [
  { id: "bedroom", title: "Bedroom: find stairs", objective: "Descend stairs", checkpoint: "checkpoints/bedroom.json", successHint: "screen transition downstairs" },
  { id: "oak-encounter", title: "Outside home: trigger Oak", objective: "Walk north into grass, meet Oak", checkpoint: "checkpoints/outside-home.json", successHint: "dialogue with Oak / lab transition" },
  { id: "starter", title: "Oak lab: choose starter", objective: "Choose Squirtle, decline nickname", checkpoint: "checkpoints/lab.json", successHint: "party observed with starter, middle ball gone" },
  { id: "rival-battle", title: "Rival battle", objective: "Complete rival battle", checkpoint: "checkpoints/rival.json", successHint: "battle ends, back to overworld" },
  { id: "pallet-exit", title: "Pallet north exit to Viridian Pokemon Centre", objective: "Reach Viridian City Pokemon Centre", checkpoint: "checkpoints/pallet-north.json", successHint: "enter Pokemon Centre (transition + heal dialogue)" },
  { id: "viridian-mart", title: "Viridian: find Poke Mart, get parcel", objective: "Enter Mart, receive Oak parcel", checkpoint: "checkpoints/viridian.json", successHint: "parcel in observed inventory/dialogue" },
  { id: "parcel-return", title: "Return parcel to Oak", objective: "Deliver parcel, receive Pokedex/balls", checkpoint: "checkpoints/parcel.json", successHint: "Pokedex dialogue observed" },
  { id: "forest", title: "Viridian Forest to Pewter", objective: "Navigate forest to Pewter City", checkpoint: "checkpoints/forest.json", successHint: "Pewter transition observed" },
  { id: "brock", title: "Pewter Gym: defeat Brock", objective: "Defeat Brock, Boulder Badge", checkpoint: "checkpoints/pewter.json", successHint: "badge dialogue observed" },
];
export interface EvalRun { task: string; run: number; success: boolean; decisions: number; elapsedMs: number; costUsd: number; stopReason: string }
export async function evalTask(
  task: CheckpointTask, runs: number,
  makeExecutor: () => Executor, makeModel: () => ModelAdapter,
  opts: { maxDecisions?: number; successCheck?: NonNullable<Parameters<typeof runAutonomous>[2]>["successCheck"] } = {},
): Promise<EvalRun[]> {
  const out: EvalRun[] = [];
  for (let run = 1; run <= runs; run++) {
    const ex = makeExecutor(), model = makeModel();
    const r = await runAutonomous(ex, model, { maxDecisions: opts.maxDecisions ?? 200, objective: task.objective, successCheck: opts.successCheck });
    out.push({ task: task.id, run, success: r.stopReason === "success", decisions: r.decisions, elapsedMs: r.elapsedMs, costUsd: r.usage.costUsd, stopReason: r.stopReason });
  }
  return out;
}
export function summarise(runs: EvalRun[]) {
  const ok = runs.filter(r => r.success);
  return {
    runs: runs.length, successes: ok.length,
    successRate: runs.length ? ok.length / runs.length : 0,
    meanDecisions: runs.length ? runs.reduce((a, r) => a + r.decisions, 0) / runs.length : 0,
    meanElapsedMs: runs.length ? runs.reduce((a, r) => a + r.elapsedMs, 0) / runs.length : 0,
    totalCostUsd: runs.reduce((a, r) => a + r.costUsd, 0),
  };
}
