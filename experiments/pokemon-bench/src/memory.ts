/** Episodic memory: observed facts vs hypotheses vs intentions.
 * Party/inventory only from observation, with staleness. */
export interface Fact { fact: string; observation: number; evidence?: string }
export class EpisodicMemory {
  objective = "";
  facts: Fact[] = [];
  hypotheses: string[] = [];
  locations: { label: string; observation: number }[] = [];
  party: { name: string; level?: number; hp?: string; observedAt: number }[] = [];
  inventory: { item: string; count?: number; observedAt: number }[] = [];
  badges: string[] = [];
  rememberFact(fact: string, observation: number, evidence?: string) {
    if (!this.facts.some(f => f.fact === fact)) this.facts.push({ fact, observation, evidence });
  }
  updateObjective(o: string) { this.objective = o; }
  recordHypothesis(h: string) { if (!this.hypotheses.includes(h)) this.hypotheses.push(h); }
  markLocation(label: string, observation: number) { this.locations.push({ label, observation }); }
  observeParty(party: { name: string; level?: number; hp?: string }[], observation: number) {
    this.party = party.map(p => ({ ...p, observedAt: observation }));
  }
  observeInventory(items: { item: string; count?: number }[], observation: number) {
    this.inventory = items.map(i => ({ ...i, observedAt: observation }));
  }
  recall(query: string): string[] {
    const q = query.toLowerCase();
    return [
      ...this.facts.filter(f => f.fact.toLowerCase().includes(q)).map(f => `fact@${f.observation}: ${f.fact}`),
      ...this.hypotheses.filter(h => h.toLowerCase().includes(q)).map(h => `hypothesis: ${h}`),
      ...this.locations.filter(l => l.label.toLowerCase().includes(q)).map(l => `location@${l.observation}: ${l.label}`),
    ];
  }
  summary(currentObservation: number): string {
    const stale = (at: number) => currentObservation - at > 50 ? " (stale)" : "";
    return [
      `Objective: ${this.objective || "unset"}`,
      `Party: ${this.party.map(p => `${p.name}${p.level ? ` Lv${p.level}` : ""}${p.hp ? ` ${p.hp}` : ""}${stale(p.observedAt)}`).join(", ") || "unknown"}`,
      `Inventory: ${this.inventory.map(i => `${i.item}${i.count ? ` x${i.count}` : ""}${stale(i.observedAt)}`).join(", ") || "unknown"}`,
      `Badges: ${this.badges.join(", ") || "none observed"}`,
      `Facts: ${this.facts.slice(-12).map(f => f.fact).join("; ") || "none"}`,
      `Hypotheses: ${this.hypotheses.slice(-6).join("; ") || "none"}`,
    ].join("\n");
  }
  toJSON() { return { objective: this.objective, facts: this.facts, hypotheses: this.hypotheses, locations: this.locations, party: this.party, inventory: this.inventory, badges: this.badges }; }
  static fromJSON(j: ReturnType<EpisodicMemory["toJSON"]>): EpisodicMemory { const m = new EpisodicMemory(); Object.assign(m, j); return m; }
}
