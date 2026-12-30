import type { Frame } from "./frame.js";
export type ScreenKind = "overworld" | "dialogue" | "battle" | "menu" | "transition";
export interface Perception {
  kind: ScreenKind; confidence: number;
  dialogueText?: string; menuText?: string[];
  features: Record<string, number>;
}
const dark = (f: Frame, x: number, y: number) => f.gray[y * f.width + x] < 90;
const light = (f: Frame, x: number, y: number) => f.gray[y * f.width + x] > 200;
function frac(f: Frame, x0: number, y0: number, x1: number, y1: number, pred: (f: Frame, x: number, y: number) => boolean) {
  let n = 0, t = 0;
  for (let y = y0; y < Math.min(y1, f.height); y++) for (let x = x0; x < Math.min(x1, f.width); x++) { t++; if (pred(f, x, y)) n++; }
  return t ? n / t : 0;
}
function hLine(f: Frame, y: number, x0 = 0, x1 = f.width) { return frac(f, x0, y, x1, y + 1, dark); }
function vLine(f: Frame, x: number, y0: number, y1: number) { return frac(f, x, y0, x + 1, y1, dark); }

/** Heuristic classifier from pixels only. Gen-1 layout priors:
 * dialogue = light box bottom ~48px with dark top border;
 * battle = mostly-light upper field + HP bars (long dark runs upper-left
 * and mid-right) + bottom box; menu = bordered light box right/top;
 * transition = near-uniform frame. Scores compete; overworld is default. */
export function classify(f: Frame): Perception {
  const shades = new Map<number, number>();
  for (let i = 0; i < f.gray.length; i += 2) shades.set(f.gray[i] >> 5, (shades.get(f.gray[i] >> 5) ?? 0) + 1);
  const dominant = Math.max(...shades.values()) / (f.gray.length / 2);
  const features: Record<string, number> = { dominant };
  if (dominant > 0.92) return { kind: "transition", confidence: dominant, features };

  // Dialogue box: top border around y=96..104 spanning width, light interior below.
  let dialogue = 0;
  for (let y = 92; y <= 108; y++) dialogue = Math.max(dialogue, hLine(f, y, 4, 156));
  const dialogueInterior = frac(f, 8, 108, 152, 140, light);
  const dialogueScore = dialogue > 0.7 && dialogueInterior > 0.55 ? (dialogue + dialogueInterior) / 2 : 0;
  features.dialogueBorder = dialogue; features.dialogueInterior = dialogueInterior;

  // Battle: light upper field, HP bar dark runs, sprites sparse.
  const upperLight = frac(f, 0, 0, 160, 88, light);
  let hpRuns = 0;
  for (const y of [16, 17, 18, 19, 20, 64, 65, 66, 67, 68]) if (hLine(f, y, 8, 80) > 0.35 || hLine(f, y, 80, 152) > 0.35) hpRuns++;
  const battleScore = upperLight > 0.62 && hpRuns >= 2 ? Math.min(1, upperLight * 0.7 + hpRuns * 0.08) : 0;
  features.upperLight = upperLight; features.hpRuns = hpRuns;

  // Menu: bordered light rectangle in right half / top (start menu, yes-no).
  let menuScore = 0;
  for (let x = 72; x <= 104; x += 4) {
    const border = Math.max(vLine(f, x, 4, 80), vLine(f, x, 56, 120));
    const interior = frac(f, x + 4, 8, 152, 76, light);
    if (border > 0.6 && interior > 0.6) menuScore = Math.max(menuScore, (border + interior) / 2);
  }
  features.menu = menuScore;

  const ranked: [ScreenKind, number][] = [
    ["battle", battleScore], ["dialogue", dialogueScore], ["menu", menuScore],
  ];
  ranked.sort((a, b) => b[1] - a[1]);
  if (ranked[0][1] >= 0.55) return { kind: ranked[0][0], confidence: ranked[0][1], features };
  return { kind: "overworld", confidence: 1 - ranked[0][1], features };
}
