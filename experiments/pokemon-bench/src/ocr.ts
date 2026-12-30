import type { Frame } from "./frame.js";
import { setPx } from "./frame.js";
/** Gen-1 glyph-template OCR. A-Z templates extracted from a real
 * nickname-grid screenshot on muse-vm (7x7 glyph in 8px cell).
 * Dialogue geometry from real frames: text x=8, lines y=112 and
 * y=128, cell 8px, row pitch 16px. Digits/punctuation are 5x7
 * approximations padded to 7 wide; lowercase dialogue glyphs are
 * not templated yet and read as nearest uppercase or '?', so
 * keyword matching should target uppercase names/menus.
 * learnGlyph can replace any template from a labelled crop. */
const GEN1: Record<string, string[]> = {
  A:["0001000","0010100","0010100","0100010","0111110","1000001","1000001"],
  B:["1111100","1000010","1000010","1111110","1000001","1000001","1111110"],
  C:["0011110","0100001","1000000","1000000","1000000","0100001","0011110"],
  D:["1111100","1000010","1000001","1000001","1000001","1000010","1111100"],
  E:["1111111","1000000","1000000","1111110","1000000","1000000","1111111"],
  F:["1111111","1000000","1000000","1111110","1000000","1000000","1000000"],
  G:["0011110","0100001","1000000","1001111","1000001","0100001","0011110"],
  H:["1000001","1000001","1000001","1111111","1000001","1000001","1000001"],
  I:["0111110","0001000","0001000","0001000","0001000","0001000","0111110"],
  J:["0111111","0000100","0000100","0000100","1000100","1000100","0111000"],
  K:["1000010","1000100","1001000","1011000","1100100","1000010","1000001"],
  L:["1000000","1000000","1000000","1000000","1000000","1000000","1111111"],
  M:["1000001","1100011","1010101","1001001","1000001","1000001","1000001"],
  N:["1000001","1100001","1010001","1001001","1000101","1000011","1000001"],
  O:["0011100","0100010","1000001","1000001","1000001","0100010","0011100"],
  P:["1111110","1000001","1000001","1111110","1000000","1000000","1000000"],
  Q:["0011100","0100010","1000001","1000001","1000101","0100010","0011101"],
  R:["1111110","1000001","1000001","1111110","1000100","1000010","1000001"],
  S:["0111100","1000010","1000000","0111110","0000001","1000001","0111110"],
  T:["1111111","0001000","0001000","0001000","0001000","0001000","0001000"],
  U:["1000001","1000001","1000001","1000001","1000001","0100001","0011111"],
  V:["1000001","1000001","0100010","0100010","0010100","0010100","0001000"],
  W:["1000001","1001001","1010101","1010101","1100011","1100011","1000001"],
  X:["1100011","0100010","0010100","0001000","0010100","0100010","1100011"],
  Y:["1000001","0100010","0010100","0001000","0001000","0001000","0001000"],
  Z:["1111111","0000010","0000100","0001000","0010000","0100000","1111111"],
  "0":["0011100","0100010","0101010","1001001","1010010","0100010","0011100"],
  "1":["0001000","0011000","0001000","0001000","0001000","0001000","0111110"],
  "2":["0011100","0100010","0000010","0000100","0001000","0010000","1111111"],
  "3":["1111110","0000010","0000100","0001100","0000010","0100010","0011100"],
  "4":["0000100","0001100","0010100","0100100","1111111","0000100","0000100"],
  "5":["1111111","1000000","1111110","0000001","0000001","0100010","0011100"],
  "6":["0011000","0100000","1000000","1111110","1000001","1000001","0011110"],
  "7":["1111111","0000010","0000100","0001000","0010000","0010000","0010000"],
  "8":["0011110","0100001","0100001","0011110","0100001","0100001","0011110"],
  "9":["0011110","0100001","0100001","0011111","0000001","0000010","0011000"],
  ".":["0000000","0000000","0000000","0000000","0000000","0110000","0110000"],
  ",":["0000000","0000000","0000000","0000000","0110000","0010000","0100000"],
  "!":["0001000","0001000","0001000","0001000","0001000","0000000","0001000"],
  "?":["0011110","0100001","0000010","0001100","0001000","0000000","0001000"],
  "'":["0001000","0001000","0010000","0000000","0000000","0000000","0000000"],
  "-":["0000000","0000000","0000000","0111110","0000000","0000000","0000000"],
  ":":["0000000","0110000","0110000","0000000","0110000","0110000","0000000"],
  "/":["0000001","0000010","0000010","0000100","0001000","0010000","0100000"],
};
export type Glyph = boolean[][];
function toGlyph(rows: string[]): Glyph { return rows.map(r => [...r].map(c => c === "1")); }
export class Ocr {
  templates = new Map<string, Glyph>(Object.entries(GEN1).map(([c, r]) => [c, toGlyph(r)]));
  learnGlyph(char: string, f: Frame, x: number, y: number, w = 7, h = 7) {
    const g: Glyph = [];
    for (let j = 0; j < h; j++) { const row: boolean[] = []; for (let i = 0; i < w; i++) row.push(f.gray[(y + j) * f.width + x + i] < 110); g.push(row); }
    this.templates.set(char.toUpperCase(), g);
  }
  /** Render text (fixtures/tests). Cell 8px, glyph 7x7. */
  renderText(f: Frame, text: string, x0: number, y0: number, ink = 0) {
    [...text.toUpperCase()].forEach((ch, n) => {
      const g = this.templates.get(ch); if (!g) return;
      g.forEach((row, j) => row.forEach((on, i) => { if (on) setPx(f, x0 + n * 8 + i, y0 + j, ink); }));
    });
  }
  private matchCell(f: Frame, x: number, y: number): { char: string; score: number } {
    let ink = 0;
    for (let j = 0; j < 7; j++) for (let i = 0; i < 7; i++) if (f.gray[(y + j) * f.width + x + i] < 110) ink++;
    if (ink === 0) return { char: " ", score: 1 };
    let best = "?", bestScore = 0;
    for (const [ch, g] of this.templates) {
      let same = 0;
      for (let j = 0; j < 7; j++) for (let i = 0; i < 7; i++) {
        if ((f.gray[(y + j) * f.width + x + i] < 110) === g[j][i]) same++;
      }
      const s = same / 49;
      if (s > bestScore) { bestScore = s; best = ch; }
    }
    return { char: bestScore >= 0.8 ? best : "?", score: bestScore };
  }
  /** OCR region: 8px cells, row pitch rowH (16 dialogue/menu). */
  readRegion(f: Frame, x: number, y: number, cols: number, rows: number, rowH = 16): string {
    const lines: string[] = [];
    for (let r = 0; r < rows; r++) {
      let line = "";
      for (let c = 0; c < cols; c++) line += this.matchCell(f, x + c * 8, y + r * rowH).char;
      lines.push(line.replace(/\s+$/, ""));
    }
    return lines.join("\n").trim();
  }
  /** Real Gen-1 dialogue: x=8, lines y=112/128, 18 cols. */
  readDialogue(f: Frame): string { return this.readRegion(f, 8, 112, 18, 2, 16); }
  /** Candidate menu text regions (main/name/options top-left,
   * yes/no right, battle menu bottom-right). Returns non-empty lines. */
  readMenus(f: Frame): string[] {
    const regions: [number, number, number, number][] = [
      [16, 16, 10, 4],   // main menu NEW GAME/OPTION, name menu
      [24, 16, 8, 4],    // name menu cursor offset
      [120, 64, 4, 2],   // YES/NO
      [80, 112, 9, 2],   // battle FIGHT/PKMN/ITEM/RUN
      [16, 8, 16, 8],    // options screen
      [48, 16, 8, 2],    // battle ITEM CANCEL menu
    ];
    const out: string[] = [];
    for (const [x, y, cols, rows] of regions) {
      for (const line of this.readRegion(f, x, y, cols, rows, 16).split("\n")) {
        const t = line.trim();
        if (t && /[A-Z]{2,}/.test(t) && !out.includes(t)) out.push(t);
      }
    }
    return out;
  }
}
/** Dedupe consecutive dialogue frames; keep conversation log. */
export class DialogueLog {
  entries: { observation: number; text: string }[] = [];
  private last = "";
  observe(observation: number, text: string): boolean {
    const t = text.trim();
    if (!t || t === this.last) return false;
    this.last = t; this.entries.push({ observation, text: t }); return true;
  }
}
