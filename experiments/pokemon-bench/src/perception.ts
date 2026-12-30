import type { Frame } from "./frame.js";
export type ScreenKind = "overworld" | "dialogue" | "battle" | "menu" | "choice" | "title" | "nickname" | "transition";
export interface Perception {
  kind: ScreenKind; confidence: number;
  dialogueText?: string; menuText?: string[];
  features: Record<string, number>;
}
const dark = (f: Frame, x: number, y: number) => f.gray[y * f.width + x] < 90;
const light = (f: Frame, x: number, y: number) => f.gray[y * f.width + x] > 200;
function frac(f: Frame, x0: number, y0: number, x1: number, y1: number, pred: (f: Frame, x: number, y: number) => boolean) {
  let n = 0, t = 0;
  for (let y = Math.max(0, y0); y < Math.min(y1, f.height); y++) for (let x = Math.max(0, x0); x < Math.min(x1, f.width); x++) { t++; if (pred(f, x, y)) n++; }
  return t ? n / t : 0;
}
function hLine(f: Frame, y: number, x0 = 0, x1 = f.width) { return frac(f, x0, y, x1, y + 1, dark); }
function vLine(f: Frame, x: number, y0: number, y1: number) { return frac(f, x, y0, x + 1, y1, dark); }

/** Heuristic classifier from pixels only, tuned on real Gen-1 frames
 * captured on muse-vm (title, options, name menu, dialogue, yes/no,
 * nickname grid, battle, battle menu, bedroom/lab/Centre interiors).
 * Layout priors: dialogue box border y~98-101 + light interior
 * y104-136; battle light upper field + HP bars; choice = dialogue
 * plus a bordered light menu box above it (yes/no right, name menu
 * top-left) — advanceDialogue must stop there, blind A selects.
 * Title = light field, dense logo band, copyright strip, no dialogue.
 * Nickname = light field with grid rules y~34 and y~114. */
export function classify(f: Frame): Perception {
  const shades = new Map<number, number>();
  for (let i = 0; i < f.gray.length; i += 2) shades.set(f.gray[i] >> 5, (shades.get(f.gray[i] >> 5) ?? 0) + 1);
  const dominant = Math.max(...shades.values()) / (f.gray.length / 2);
  const features: Record<string, number> = { dominant };

  let dialogue = 0;
  for (let y = 92; y <= 108; y++) dialogue = Math.max(dialogue, hLine(f, y, 4, 156));
  const dialogueInterior = frac(f, 8, 108, 152, 140, light);
  const dialogueScore = dialogue > 0.7 && dialogueInterior > 0.55 ? (dialogue + dialogueInterior) / 2 : 0;
  features.dialogueBorder = dialogue; features.dialogueInterior = dialogueInterior;
  // Battle menu splits bottom box: vertical rule around x=72, y96-144.
  features.battleMenu = Math.max(vLine(f, 72, 100, 140), vLine(f, 73, 100, 140), vLine(f, 71, 100, 140));
  features.blackBottom = frac(f, 0, 112, 160, 144, dark);
  features.blackRight = frac(f, 120, 0, 160, 96, dark);

  const upperLight = frac(f, 0, 0, 160, 88, light);
  let hpRuns = 0;
  for (const y of [16, 17, 18, 19, 20, 64, 65, 66, 67, 68]) if (hLine(f, y, 8, 80) > 0.35 || hLine(f, y, 80, 152) > 0.35) hpRuns++;
  const battleScore = upperLight > 0.62 && hpRuns >= 2 && dialogueScore >= 0.5
    ? Math.min(1, upperLight * 0.7 + hpRuns * 0.08) : 0;
  features.upperLight = upperLight; features.hpRuns = hpRuns;

  // Menu/choice box: bordered light rectangle. Scan candidate left
  // edges (name menu x~0, start/options x~0-8, yes/no x~104,
  // battle submenu right) with a dark vertical rule + light interior.
  let menuScore = 0, menuX = -1;
  for (let x = 0; x <= 112; x += 4) {
    for (const [y0, y1] of [[0, 80], [48, 96], [56, 96], [0, 48], [0, 96]] as const) {
      const border = vLine(f, x, y0, y1);
      const interior = frac(f, x + 4, y0 + 4, Math.min(156, x + 72), y1 - 4, light);
      if (border > 0.55 && interior > 0.6 && (border + interior) / 2 > menuScore) {
        menuScore = (border + interior) / 2; menuX = x;
      }
    }
  }
  features.menu = menuScore; features.menuX = menuX;

  // Nickname grid: horizontal rules across most of width at y~34/114.
  const gridRules = Math.max(hLine(f, 34, 0, 160), hLine(f, 35, 0, 160)) +
    Math.max(hLine(f, 114, 0, 160), hLine(f, 115, 0, 160));
  features.gridRules = gridRules;
  // Options screen shares grid rules; its text is denser/left-aligned.
  features.gridDensity = frac(f, 16, 40, 152, 112, dark);
  if (gridRules > 1.5 && upperLight > 0.7 && features.gridDensity < 0.11) {
    return { kind: "nickname", confidence: 0.9, features };
  }

  if (dominant > 0.92 && dialogueScore < 0.55 && menuScore < 0.6) return { kind: "transition", confidence: dominant, features };
  if (battleScore >= 0.55) return { kind: "battle", confidence: battleScore, features };
  if (dialogueScore >= 0.55 && menuScore >= 0.6) return { kind: "choice", confidence: Math.min(dialogueScore, menuScore), features };
  if (dialogueScore >= 0.55) return { kind: "dialogue", confidence: dialogueScore, features };

  // Title/copyright: mostly light, dense dark logo band y8-72,
  // sparse bottom. Overworld town/route frames are mid-grey dominant.
  const logoDensity = frac(f, 8, 8, 152, 76, dark);
  const bottomLight = frac(f, 0, 96, 160, 144, light);
  features.logoDensity = logoDensity; features.bottomLight = bottomLight;
  if (upperLight > 0.72 && logoDensity > 0.08 && bottomLight > 0.55 && menuScore < 0.75) {
    return { kind: "title", confidence: 0.8, features };
  }
  if (menuScore >= 0.6) return { kind: "menu", confidence: menuScore, features };
  return { kind: "overworld", confidence: 1 - Math.max(dialogueScore, battleScore, menuScore), features };
}
