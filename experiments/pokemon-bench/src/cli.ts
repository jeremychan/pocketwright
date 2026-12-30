#!/usr/bin/env node
/** pokemon-bench CLI.
 * Autonomous:  pokemon-bench run --serve http://127.0.0.1:8317 --model mock --max-decisions 200
 *              pokemon-bench run --model gpt-4o-mini   (POKEMON_BENCH_API_KEY set)
 * Eval:        pokemon-bench eval pallet-exit --runs 5 --model mock
 * Serve itself is Pocketwright: node packages/cli/dist/index.js serve "$ROM" --model DMG --realtime --strict --copilot --chat
 * ROM is bring-your-own, never committed. Checkpoints dev-only. */
import { Executor, HttpServeClient, type Category } from "./executor.js";
import { MockModel, OpenAICompatibleModel, runAutonomous, type ModelAdapter } from "./model.js";
import { PlannerModel } from "./planner.js";
import { TASKS, evalTask, summarise } from "./eval.js";
function arg(name: string, fallback?: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
function makeModel(): ModelAdapter {
  const m = arg("model", "mock")!;
  return m === "mock" ? new MockModel() : m === "planner" ? new PlannerModel() : new OpenAICompatibleModel(m);
}
function makeExecutor() {
  return new Executor(new HttpServeClient(arg("serve", process.env.POCKETWRIGHT_SERVE ?? "http://127.0.0.1:8317")),
    (arg("category", "strict-vision") as Category));
}
const cmd = process.argv[2];
if (cmd === "run") {
  const ex = makeExecutor();
  const model = makeModel();
  const r = await runAutonomous(ex, model, {
    maxDecisions: Number(arg("max-decisions", "200")),
    objective: arg("objective", "Reach Viridian City Pokemon Centre"),
    successCheck: (obs) => /POK.M.N CENTER|POKEMON CENTRE/.test(obs.dialogue ?? "")
      || (model instanceof PlannerModel && model.done && model.phaseIndex >= model.phaseCount - 1),
  });
  console.log(JSON.stringify({ ...r, map: ex.inspectMap(), memory: ex.memory.summary(ex.observationId) }, null, 2));
} else if (cmd === "eval") {
  const task = TASKS.find(t => t.id === process.argv[3]);
  if (!task) { console.error(`tasks: ${TASKS.map(t => t.id).join(", ")}`); process.exit(2); }
  const runs = await evalTask(task, Number(arg("runs", "5")), makeExecutor, makeModel,
    { maxDecisions: Number(arg("max-decisions", "200")) });
  console.log(JSON.stringify({ task: task.id, checkpoint: task.checkpoint, successHint: task.successHint, runs, summary: summarise(runs) }, null, 2));
} else if (cmd === "tasks") {
  for (const t of TASKS) console.log(`${t.id}\t${t.title}\tcheckpoint=${t.checkpoint}`);
} else {
  console.log("usage: pokemon-bench run|eval <task>|tasks [--serve URL] [--model mock|planner|<name>] [--category strict-vision|vision-navigation] [--max-decisions N] [--runs N]");
}
