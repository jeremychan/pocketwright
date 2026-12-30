import type { Frame } from "./frame.js";
export type Dir = "up" | "down" | "left" | "right";
export const DELTA: Record<Dir, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
export type TileKind = "free" | "obstacle" | "grass" | "door" | "unknown";
export interface Tile { kind: TileKind; confidence: number; signature: string; visits: number }
const key = (x: number, y: number) => `${x},${y}`;
/** Explored bitmap, built only from observed viewports + walk outcomes.
 * Coordinates are local/relative per map segment; transitions start a new
 * segment linked in the location graph. No predefined maps/collision. */
export class LocalMap {
  tiles = new Map<string, Tile>();
  constructor(public id: string, public label = id) {}
  get(x: number, y: number) { return this.tiles.get(key(x, y)); }
  set(x: number, y: number, kind: TileKind, confidence: number, signature = "") {
    const prev = this.get(x, y);
    // Observed free beats tentative obstacle; obstacle only from blocked walk.
    if (prev?.kind === "free" && kind === "obstacle" && confidence < 0.9) return;
    this.tiles.set(key(x, y), { kind, confidence: Math.max(confidence, prev?.confidence ?? 0), signature: signature || prev?.signature || "", visits: prev?.visits ?? 0 });
  }
}
export class SpatialMemory {
  maps: LocalMap[] = [new LocalMap("map-0")];
  edges: { from: string; to: string; dir: Dir; at: [number, number] }[] = [];
  pos: [number, number] = [0, 0];
  trail: [number, number][] = [[0, 0]];
  failed: { dir: Dir; at: [number, number]; count: number }[] = [];
  confidence = 1;
  get map() { return this.maps[this.maps.length - 1]; }
  /** Stitch a 10x9-tile viewport centred on player (tile = 16px).
   * Visible tiles marked free with signature; centre = player tile. */
  observeViewport(f: Frame) {
    for (let ty = 0; ty < 9; ty++) for (let tx = 0; tx < 10; tx++) {
      let sum = 0, darkPx = 0;
      for (let y = ty * 16; y < ty * 16 + 16; y += 2) for (let x = tx * 16; x < tx * 16 + 16; x += 2) {
        const v = f.gray[y * f.width + x]; sum += v; if (v < 90) darkPx++;
      }
      const mean = Math.round(sum / 64);
      // Signature: mean + quadrant darkness pattern, so stitching
      // can tell tree/grass/wall tiles apart (mean alone collides).
      let sig = `m${mean}:`;
      for (let qy = 0; qy < 2; qy++) for (let qx = 0; qx < 2; qx++) {
        let d = 0;
        for (let y = ty * 16 + qy * 8; y < ty * 16 + qy * 8 + 8; y += 2)
          for (let x = tx * 16 + qx * 8; x < tx * 16 + qx * 8 + 8; x += 2)
            if (f.gray[y * f.width + x] < 90) d++;
        sig += d.toString(36);
      }
      const wx = this.pos[0] + tx - 4, wy = this.pos[1] + ty - 4;
      // Very dark dense tile likely tree/wall: tentative obstacle, low conf.
      if (darkPx > 52) this.map.set(wx, wy, "obstacle", 0.45, sig);
      else this.map.set(wx, wy, "free", 0.6, sig);
    }
    const here = this.map.get(...this.pos);
    if (here) { here.kind = "free"; here.confidence = 1; here.visits++; }
  }
  /** Apply walk outcome. moved tiles in dir; blocked marks obstacle ahead. */
  applyWalk(dir: Dir, moved: number, blocked: boolean) {
    const [dx, dy] = DELTA[dir];
    for (let i = 0; i < moved; i++) {
      this.pos = [this.pos[0] + dx, this.pos[1] + dy];
      this.trail.push([...this.pos]);
      this.map.set(...this.pos, "free", 0.95);
      const t = this.map.get(...this.pos); if (t) t.visits++;
    }
    if (blocked) {
      const ahead: [number, number] = [this.pos[0] + dx, this.pos[1] + dy];
      this.map.set(...ahead, "obstacle", 0.95);
      const ex = this.failed.find(e => e.dir === dir && e.at[0] === this.pos[0] && e.at[1] === this.pos[1]);
      if (ex) ex.count++; else this.failed.push({ dir, at: [...this.pos], count: 1 });
    }
    if (this.trail.length > 500) this.trail = this.trail.slice(-500);
  }
  /** Timed-press step indoors: movement assumed (no scroll feedback
   * on small maps), so position advances but confidence decays.
   * Blocked steps drift; walk outcomes and transitions re-anchor. */
  applyStep(dir: Dir) {
    const [dx, dy] = DELTA[dir];
    this.pos = [this.pos[0] + dx, this.pos[1] + dy];
    this.trail.push([...this.pos]);
    this.map.set(...this.pos, "free", 0.7);
    const t = this.map.get(...this.pos); if (t) t.visits++;
    this.confidence = Math.max(0.3, this.confidence * 0.98);
    if (this.trail.length > 500) this.trail = this.trail.slice(-500);
  }
  /** Scene transition: new local map, graph edge, position resets. */
  transition(dir: Dir, label?: string) {
    const from = this.map.id;
    const id = `map-${this.maps.length}`;
    this.maps.push(new LocalMap(id, label ?? id));
    this.edges.push({ from, to: id, dir, at: [...this.pos] });
    this.pos = [0, 0]; this.trail.push([0, 0]); this.confidence = 0.8;
    this.map.set(0, 0, "free", 1);
  }
  unexploredBoundaries(): [number, number][] {
    const out: [number, number][] = [];
    for (const [k, t] of this.map.tiles) {
      if (t.kind !== "free") continue;
      const [x, y] = k.split(",").map(Number);
      for (const [dx, dy] of Object.values(DELTA)) if (!this.map.get(x + dx, y + dy)) { out.push([x, y]); break; }
    }
    return out;
  }
  validDirections(): Dir[] {
    return (Object.keys(DELTA) as Dir[]).filter(d => {
      const [dx, dy] = DELTA[d]; const t = this.map.get(this.pos[0] + dx, this.pos[1] + dy);
      return !t || t.kind !== "obstacle" || t.confidence < 0.8;
    });
  }
  inspect(): { mapId: string; pos: [number, number]; ascii: string; boundaries: number; failed: SpatialMemory["failed"]; graph: SpatialMemory["edges"] } {
    let minX = 0, maxX = 0, minY = 0, maxY = 0;
    for (const k of this.map.tiles.keys()) { const [x, y] = k.split(",").map(Number); minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    const rows: string[] = [];
    for (let y = minY; y <= maxY; y++) {
      let row = "";
      for (let x = minX; x <= maxX; x++) {
        if (x === this.pos[0] && y === this.pos[1]) row += "@";
        else { const t = this.map.get(x, y); row += !t ? "?" : t.kind === "obstacle" ? "#" : t.kind === "grass" ? '"' : t.kind === "door" ? "D" : "."; }
      }
      rows.push(row);
    }
    return { mapId: this.map.id, pos: this.pos, ascii: rows.join("\n"), boundaries: this.unexploredBoundaries().length, failed: this.failed, graph: this.edges };
  }
  /** A* over explored free tiles only (vision+navigation category).
   * Returns direction list or null if target unexplored/unreachable. */
  navigateTo(tx: number, ty: number): Dir[] | null {
    const target = this.map.get(tx, ty);
    if (!target || target.kind === "obstacle") return null;
    const start = key(...this.pos), goal = key(tx, ty);
    const open = new Map<string, number>([[start, 0]]);
    const came = new Map<string, { from: string; dir: Dir }>();
    const g = new Map<string, number>([[start, 0]]);
    const h = (x: number, y: number) => Math.abs(x - tx) + Math.abs(y - ty);
    while (open.size) {
      let cur = "", best = Infinity;
      for (const [k, v] of open) if (v < best) { best = v; cur = k; }
      if (cur === goal) {
        const dirs: Dir[] = []; let c = cur;
        while (came.has(c)) { const e = came.get(c)!; dirs.unshift(e.dir); c = e.from; }
        return dirs;
      }
      open.delete(cur);
      const [cx, cy] = cur.split(",").map(Number);
      for (const d of Object.keys(DELTA) as Dir[]) {
        const [dx, dy] = DELTA[d], nx = cx + dx, ny = cy + dy, nk = key(nx, ny);
        const t = this.map.get(nx, ny);
        if (!t || t.kind === "obstacle") continue; // explored only
        const ng = (g.get(cur) ?? 0) + 1;
        if (ng < (g.get(nk) ?? Infinity)) { g.set(nk, ng); came.set(nk, { from: cur, dir: d }); open.set(nk, ng + h(nx, ny)); }
      }
    }
    return null;
  }
  toJSON() {
    return { maps: this.maps.map(m => ({ id: m.id, label: m.label, tiles: [...m.tiles.entries()] })), edges: this.edges, pos: this.pos, trail: this.trail, failed: this.failed, confidence: this.confidence };
  }
  static fromJSON(j: ReturnType<SpatialMemory["toJSON"]>): SpatialMemory {
    const s = new SpatialMemory();
    s.maps = j.maps.map(m => { const lm = new LocalMap(m.id, m.label); lm.tiles = new Map(m.tiles); return lm; });
    s.edges = j.edges; s.pos = j.pos; s.trail = j.trail; s.failed = j.failed; s.confidence = j.confidence;
    return s;
  }
}
