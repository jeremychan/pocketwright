import type { Dir } from "./map.js";
export interface LoopWarning { kind: string; message: string; severity: "warn" | "replan" }
/** Deterministic loop detection. Informs model, never secretly solves. */
export class LoopDetector {
  private blockedCounts = new Map<string, number>();
  private positions: string[] = [];
  private dialogues: string[] = [];
  private lastProgressObs = 0;
  private lastPosKey = "";
  observe(o: { observation: number; pos: [number, number]; dir?: Dir; blocked?: boolean; dialogue?: string; progress?: boolean }): LoopWarning[] {
    const warnings: LoopWarning[] = [];
    const posKey = o.pos.join(",");
    if (o.blocked && o.dir) {
      const k = `${posKey}:${o.dir}`;
      const n = (this.blockedCounts.get(k) ?? 0) + 1;
      this.blockedCounts.set(k, n);
      if (n >= 2) warnings.push({ kind: "repeated-block", severity: "warn", message: `Blocked ${o.dir} at (${posKey}) ${n} times. Tentative obstacle marked; try another direction.` });
    }
    if (posKey !== this.lastPosKey) { this.positions.push(posKey); this.lastPosKey = posKey; }
    if (this.positions.length > 60) this.positions.shift();
    const p = this.positions;
    if (p.length >= 7) {
      const [a, b] = [p[p.length - 1], p[p.length - 2]];
      let alternations = 0;
      for (let i = p.length - 1; i >= 1; i--) if (p[i] === (i % 2 === (p.length - 1) % 2 ? a : b)) alternations++; else break;
      if (a !== b && alternations >= 6) warnings.push({ kind: "oscillation", severity: "replan", message: `Oscillating between (${a}) and (${b}). Replan route.` });
    }
    if (o.dialogue) {
      this.dialogues.push(o.dialogue);
      const same = this.dialogues.filter(d => d === o.dialogue).length;
      if (same >= 3 && this.dialogues[this.dialogues.length - 1] === o.dialogue)
        warnings.push({ kind: "repeated-dialogue", severity: "warn", message: `Same dialogue seen ${same} times: "${o.dialogue.slice(0, 60)}". Likely re-triggering same NPC/object.` });
    }
    if (o.progress) this.lastProgressObs = o.observation;
    const since = o.observation - this.lastProgressObs;
    if (since === 15) warnings.push({ kind: "no-progress", severity: "warn", message: "15 actions without meaningful progress. Replan." });
    if (since === 30) warnings.push({ kind: "no-progress", severity: "replan", message: "30 actions without meaningful progress. Use expanded map and recent failures." });
    return warnings;
  }
}
