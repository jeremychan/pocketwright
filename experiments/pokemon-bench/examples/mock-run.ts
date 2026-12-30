// Dry-run without ROM/model: mock serve + mock model (CI-safe).
import { Executor, MockModel, runAutonomous, blankFrame } from "../src/index.js";
const frame = blankFrame(200);
const client = {
  screenshot: async () => frame,
  macro: async (steps: unknown[]) => ({ tilesMoved: (steps[0] as { tiles?: number }).tiles ?? 1, blocked: false }),
  queue: async () => ({ queueDepth: 0, results: [{ tilesMoved: 3, blocked: false }] }),
  state: async () => ({ title: "MOCK" }), thought: async () => ({}),
};
const ex = new Executor(client);
console.log(await runAutonomous(ex, new MockModel(), { maxDecisions: 5, objective: "demo" }));
console.log(ex.inspectMap().ascii);
