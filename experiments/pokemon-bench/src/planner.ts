import type { ActionOutcome, Observation } from "./executor.js";
import type { ModelAdapter, ModelDecision } from "./model.js";

/** Scripted planner policy (category: scripted-planner).
 * No API key, no RAM, no predefined map/collision. It is a phase
 * state machine over harness observations (screen kind, OCR dialogue/
 * menu text, action outcomes) issuing intent tools: press, step
 * (timed tile indoors), walk (scroll-counted outdoors), sequence,
 * advanceDialogue. Waypoint sequences are semantic intents learned
 * from explored play, each feedback-checked: battle/dialogue
 * interrupts are handled and the waypoint retried; blocked outcomes
 * retry with a detour, then move on after bounded attempts.
 * This is a checkpoint policy for harness development, NOT a
 * strict-vision model claim. Label it scripted-planner in reports. */

type Step = Record<string, unknown>;
const press = (button: string, frames = 12): Step => ({ press: button, frames });
const step = (dir: string, n = 1): Step[] => Array.from({ length: n }, () => ({ step: dir }));
const walk = (dir: string, tiles: number): Step => ({ walk: dir, tiles });
const seq = (steps: Step[], thought: string): ModelDecision =>
  ({ tool: "sequence", args: { steps }, thought });
const adv = (thought: string, maxPresses = 24): ModelDecision =>
  ({ tool: "advanceDialogue", args: { maxPresses }, thought });
/** Dialogue sometimes classifies choice (white sprite box). In a
 * dialogue phase, A advances; down+A would select a menu item. */
const advObs = (obs: Observation, thought: string): ModelDecision =>
  obs.screen === "choice"
    ? { tool: "press", args: { button: "a" }, thought }
    : adv(thought);

interface Phase {
  name: string;
  /** Issue this phase's intent. */
  act: (p: PlannerModel, obs: Observation) => ModelDecision;
  /** True when observation shows phase complete. */
  done: (p: PlannerModel, obs: Observation) => boolean;
  /** Screens this phase legitimately handles itself. */
  handles?: string[];
  /** Decision budget for this checkpoint, interrupts included.
   * Gated phases abort (stuck) on budget; waypoint chunks march on
   * to the next chunk and record budget-exceeded in metrics. */
  budget: number;
  gated?: boolean;
}
export interface PhaseMetrics {
  decisions: number; tools: Record<string, number>; screens: Record<string, number>;
  startObs: number; endObs?: number; outcome?: string; budget: number;
}

export class PlannerModel implements ModelAdapter {
  name = "scripted-planner";
  usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  phaseIndex = 0;
  attempts = 0;
  done = false;
  rivalTailWhipDone = false;
  labStage = 0;
  labExitAttempts = 0;
  stuck = "";
  private battleStage = 0;
  private phaseMetrics = new Map<string, PhaseMetrics>();
  get phaseCount() { return this.phases.length; }
  metrics(): Record<string, PhaseMetrics> { return Object.fromEntries(this.phaseMetrics); }
  private metricFor(phase: Phase, obs: Observation): PhaseMetrics {
    let m = this.phaseMetrics.get(phase.name);
    if (!m) { m = { decisions: 0, tools: {}, screens: {}, startObs: obs.id, budget: phase.budget }; this.phaseMetrics.set(phase.name, m); }
    return m;
  }

  private phases: Phase[] = [
    { name: "title", budget: 6, gated: true, handles: ["title", "transition", "overworld", "nickname"],
      // Wait through copyright, press START only: START+A selects
      // NEW GAME directly and skips options (live planner2 failure).
      act: () => seq([press("select", 60), press("start", 12)], "planner: title -> menu"),
      done: (_p, o) => o.screen === "menu" || o.screen === "dialogue" || o.screen === "choice"
        || o.menuText.some(t => /NEW GAME|OPTION/.test(t)) },
    { name: "options+new-game", budget: 16, gated: true, handles: ["menu", "nickname"],
      // One press per decision with observation between: macro
      // sequences cycle menu/options (cursor/A timing). Substeps:
      // down OPTION, A, left FAST, down, right OFF, down, right SET,
      // down CANCEL, A, up NEW GAME, A.
      act: (p) => {
        const buttons = ["down", "a", "left", "down", "right", "down", "right", "down", "a", "up", "a"];
        const b = buttons[Math.min(p.attempts - 1, buttons.length - 1)];
        return seq([press(b, 12), press("select", 30)],
          `planner: options substep ${p.attempts} ${b}`);
      },
      done: (_p, o) => o.screen === "dialogue" || o.screen === "choice" },
    { name: "intro-names-bedroom", budget: 90, gated: true, handles: ["dialogue", "choice", "menu", "transition"],
      // One phase: dialogue/choice transitions are easy to miss
      // between observations. Menu OCR drives name choices
      // (RED then BLUE, each one down from NEW NAME); otherwise A.
      act: (p, o) => {
        const menu = o.menuText.join(" ");
        if (/NEW NAME/.test(menu) && /RED|BLUE/.test(menu)) {
          return seq([press("down", 12), press("select", 30), press("a", 12), press("select", 30)],
            "planner: choose preset name");
        }
        if (o.screen === "transition" || o.screen === "title" || o.screen === "overworld") {
          return seq([press("select", 45)], "planner: intro wait transition");
        }
        if (o.screen === "choice" || o.screen === "menu") {
          return seq([press("a", 12), press("select", 45)], "planner: intro A");
        }
        return advObs(o, "planner: intro dialogue");
      },
      done: (_p, o) => /SNES/.test(o.dialogue ?? "")
        || (o.screen === "overworld" && (o.features.blackRight ?? 0) > 0.15), },
    { name: "bedroom-exit", budget: 12, gated: true, handles: ["overworld", "dialogue", "choice", "menu"],
      // Indoor overworld with black bands classifies menu/choice
      // and SNES dialogue OCR is unreliable: close dialogue by
      // attempt count first, then move.
      act: (p, o) => p.attempts <= 3
        ? seq([press("a", 12), press("select", 45)], "planner: close SNES dialogue A")
        : p.attempts === 4
        ? seq([...step("down", 2), ...step("right", 2), ...step("up", 2),
            ...step("right", 2), ...step("up", 6), press("select", 60)], "planner: bedroom to stairs NE")
        : seq([...step("down", 1), ...step("up", 2), press("select", 60)], "planner: bedroom stairs retry"),
      done: (p, o) => p.attempts >= 4 && o.screen === "overworld" },
    { name: "downstairs-exit", budget: 10, gated: true,
      act: (p) => p.attempts <= 1
        ? seq([...step("down", 5), ...step("left", 4), ...step("down", 2)],
            "planner: downstairs to door SW")
        : seq([press("left", 32), press("down", 48)],
            "planner: downstairs door retry"),
      done: (p, o) => p.attempts >= 2 && o.mapId !== "map-0" },
    { name: "pallet-north", budget: 4, gated: true,
      act: () => seq([...step("down", 2), ...step("right", 4), walk("up", 6),
        ...step("right", 2), ...step("up", 2)], "planner: Pallet north grass gap"),
      done: (_p, o) => o.screen === "dialogue" || o.screen === "choice" },
    { name: "oak-lab-rival", budget: 220, gated: true, handles: ["dialogue", "choice", "menu", "battle", "overworld", "nickname"],
      // One phase: lab dialogue/starter/rival transitions are easy
      // to miss between observations; sub-phases marched on and
      // faked progress (planner13/19). Stage flags + OCR drive it.
      act: (p, o) => {
        const menu = o.menuText.join(" ");
        if (/CANCEL/.test(menu)) return seq([press("b", 12), press("select", 45)], "planner: battle menu cancel");
        if (o.screen === "battle") { p.labStage = 4; return p.rivalBattle(o); }
        if (o.screen === "nickname") {
          return { tool: "press", args: { button: "start" }, thought: "planner: finish nickname" } as ModelDecision;
        }
        if (/YES/.test(menu) && /NO/.test(menu)) {
          if (p.labStage < 2) { p.labStage = 2; return seq([press("a", 12), press("select", 45)], "planner: YES Squirtle"); }
          return seq([press("down", 12), press("select", 30), press("a", 12), press("select", 45)], "planner: nickname NO");
        }
        if (o.screen === "dialogue" || o.screen === "choice" || o.screen === "menu") {
          return seq([press("a", 12), press("select", 45)], "planner: lab dialogue A");
        }
        // Overworld in lab.
        if (p.labStage === 0) {
          p.labStage = 1;
          return seq([press("select", 60), ...step("down", 1), ...step("right", 2), press("up", 12), press("a")],
            "planner: middle ball Squirtle");
        }
        if (p.labStage === 1) {
          // Pokedex info did not trigger: retry facing middle ball.
          return seq([...step("down", 2), ...step("right", 3), press("up", 12), press("a")],
            "planner: retry Squirtle ball detour");
        }
        if (p.labStage === 2) {
          p.labStage = 3;
          return seq([...step("down", 3), ...step("left", 3), ...step("down", 4)],
            "planner: leave lab, rival picks");
        }
        if (p.labStage === 3) {
          return seq([...step("left", 3), ...step("down", 4)], "planner: leave lab, rival battle trigger");
        }
        p.labExitAttempts++;
        return p.labExitAttempts % 3 === 1
          ? seq([...step("right", 2), ...step("down", 3)], "planner: exit lab door mat")
          : p.labExitAttempts % 3 === 2
          ? seq([...step("down", 6)], "planner: exit lab to Pallet")
          : seq([...step("left", 2), ...step("down", 3)], "planner: exit lab west retry");
      },
      done: (p, o) => p.labStage >= 4 && o.screen !== "battle" && o.screen !== "menu"
        && (o.features.blackRight ?? 1) < 0.35 && (o.features.blackBottom ?? 1) < 0.35, },
    { name: "pallet-to-route1", budget: 12, gated: false,
      act: () => seq([...step("right", 5), ...step("down", 3), ...step("left", 7), ...step("down", 2),
        ...step("left", 4), ...step("up", 2), ...step("right", 2), ...step("up", 2),
        ...step("left", 4), ...step("up", 10), ...step("right", 2), ...step("up", 4)],
        "planner: Pallet north to Route 1 grass"),
      done: () => false },
    { name: "route1-a", budget: 12, gated: false,
      act: () => seq([walk("up", 12)], "planner: Route1 north to ledge"),
      done: () => false },
    { name: "route1-b", budget: 12, gated: false,
      act: () => seq([walk("left", 5), walk("up", 8)], "planner: west around ledge"),
      done: () => false },
    { name: "route1-c", budget: 12, gated: false,
      act: () => seq([...step("left", 1), ...step("up", 4), walk("right", 8), walk("up", 6)],
        "planner: north of ledge, east to tree row"),
      done: () => false },
    { name: "route1-d", budget: 12, gated: false,
      act: () => seq([walk("left", 10), ...step("right", 1), ...step("up", 8)],
        "planner: west ledge gap, north"),
      done: () => false },
    { name: "route1-e", budget: 12, gated: false,
      act: () => seq([walk("right", 9), walk("right", 3), walk("up", 14)],
        "planner: east grass to Viridian south"),
      done: () => false },
    { name: "viridian-south", budget: 12, gated: false,
      act: () => seq([walk("left", 7), walk("up", 12)], "planner: Viridian south to POKE building"),
      done: () => false },
    { name: "centre-door", budget: 12, gated: true,
      act: (p) => p.attempts === 1
        ? seq([...step("left", 1), ...step("up", 3), ...step("right", 4), ...step("up", 2),
            ...step("down", 3), ...step("right", 3), ...step("up", 2), ...step("left", 1), ...step("up", 2)],
            "planner: ledge gap to Centre door")
        : seq([...step("down", 6), ...step("left", 2), ...step("down", 3), ...step("right", 2),
            ...step("down", 2), ...step("left", 14), ...step("up", 4), ...step("down", 8),
            ...step("right", 8), ...step("up", 2)], "planner: Mart exit west to Centre"),
      done: (p, o) => p.attempts >= 2 && o.screen === "overworld" && (o.features.blackBottom ?? 0) > 0.4 },
    { name: "centre-nurse", budget: 8, gated: true,
      act: () => seq([...step("up", 6), ...step("left", 1), press("up", 12), press("a")],
        "planner: nurse counter"),
      done: (_p, o) => o.screen === "dialogue" || o.screen === "choice" },
    { name: "centre-heal", budget: 30, gated: true, handles: ["dialogue", "choice"],
      act: (p, o) => o.screen === "choice"
        ? ({ tool: "press", args: { button: "a" }, thought: "planner: heal YES" } as ModelDecision)
        : o.screen === "overworld" && p.attempts === 2
        ? seq([...step("down", 6), ...step("left", 2), ...step("down", 3), ...step("right", 2),
            ...step("down", 2), ...step("left", 14), ...step("up", 4), ...step("down", 8),
            ...step("right", 8), ...step("up", 2)], "planner: Mart exit west to Centre")
        : o.screen === "overworld"
        ? seq([...step("up", 6), ...step("left", 1), press("up", 12), press("a")],
            "planner: nurse counter retry")
        : adv("planner: heal dialogue"),
      done: (p, o) => {
        if (/CENTER|CENTRE|HEAL|RESTORE|LOOKING GREAT/.test(o.dialogue ?? "")) p.done = true;
        return p.done;
      } },
  ];

  private rivalBattle(obs: Observation): ModelDecision {
    if (/CANCEL/.test(obs.menuText.join(" "))) {
      return seq([press("b", 12), press("select", 45)], "planner: battle menu cancel");
    }
    if (obs.screen === "dialogue") return adv("planner: rival dialogue", 12);
    if ((obs.features.battleMenu ?? 0) <= 0.5) {
      return seq([press("a", 12), press("select", 45)], "planner: battle text A");
    }
    if (!this.rivalTailWhipDone) {
      this.rivalTailWhipDone = true;
      return seq([press("up", 12), press("left", 12), press("a"), press("down", 12), press("a")], "planner: Tail Whip vs Bulbasaur");
    }
    return seq([press("up", 12), press("left", 12), press("a"), press("a")], "planner: Tackle");
  }

  /** Wild battle: flee. Stage 0 advance to menu, 1 RUN, 2 advance out. */
  private flee(obs: Observation): ModelDecision {
    if (obs.screen !== "battle") { this.battleStage = 0; return seq([press("select", 30)], "planner: battle exit wait"); }
    if ((obs.features.battleMenu ?? 0) <= 0.5) return adv("planner: wild appeared text", 8);
    this.battleStage = 0;
    return seq([press("down", 12), press("right", 12), press("a")], "planner: RUN from wild");
  }

  async decide(obs: Observation, _tools: unknown, lastOutcome?: ActionOutcome): Promise<ModelDecision> {
    void lastOutcome;
    for (;;) {
      const phase = this.phases[this.phaseIndex];
      if (!phase) {
        this.done = true;
        return { tool: "done", args: { reason: "planner-done" }, thought: "planner: done" };
      }
      if (this.attempts > 0 && phase.done(this, obs)) {
        const m = this.metricFor(phase, obs); m.outcome = "done"; m.endObs = obs.id;
        this.phaseIndex++; this.attempts = 0; continue;
      }
      break;
    }
    const phase = this.phases[this.phaseIndex];
    const m = this.metricFor(phase, obs);
    // Decision budget per checkpoint, interrupts included. Gated
    // phases abort instead of looping (planner42: phases exhausted,
    // then ~175 advanceDialogue "done" loops on overworld).
    // Waypoint chunks march on, recorded in metrics.
    if (this.attempts >= phase.budget) {
      m.outcome = phase.gated ? "budget-stuck" : "budget-exceeded"; m.endObs = obs.id;
      if (phase.gated) {
        this.stuck = phase.name;
        return { tool: "done", args: { reason: `planner-stuck:${phase.name}` },
          thought: `planner: STUCK at ${phase.name} (budget ${phase.budget})`, phase: phase.name };
      }
      this.phaseIndex++; this.attempts = 0;
      return this.decide(obs, _tools, lastOutcome);
    }
    this.attempts++;
    m.decisions++; m.screens[obs.screen] = (m.screens[obs.screen] ?? 0) + 1;
    const handles = phase.handles ?? ["overworld"];
    let decision: ModelDecision;
    if (obs.screen === "menu" && !handles.includes("menu")) {
      decision = seq([press("b", 12), press("select", 45)], `planner: close menu (${phase.name})`);
    } else if (obs.screen === "battle" && !handles.includes("battle")) decision = this.flee(obs);
    else if ((obs.screen === "dialogue" || obs.screen === "choice") && !handles.includes(obs.screen)) {
      decision = obs.screen === "choice" && /YES/.test(obs.menuText.join(" "))
        ? seq([press("down", 12), press("a")], `planner: stray choice NO (${phase.name})`)
        : obs.screen === "choice"
        ? seq([press("a", 12), press("select", 45)], `planner: stray dialogue A (${phase.name})`)
        : adv(`planner: stray dialogue (${phase.name})`, 12);
    } else if (obs.screen === "nickname" && phase.name === "nickname-no") {
      decision = { tool: "press", args: { button: "start" }, thought: "planner: finish nickname" };
    } else {
      decision = phase.act(this, obs);
    }
    m.tools[decision.tool] = (m.tools[decision.tool] ?? 0) + 1;
    decision.phase = phase.name;
    decision.thought = `${decision.thought ?? phase.name} [${phase.name} attempt ${this.attempts}/${phase.budget} pos=${obs.pos.join(",")} map=${obs.mapId}]`;
    return decision;
  }
}
