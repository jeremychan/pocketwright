import type { Frame } from "./frame.js";
import { setPx } from "./frame.js";
/** Glyph-template OCR for constrained pixel fonts.
 * Built-in 5x7 template set covers A-Z 0-9 and punctuation as rendered by
 * renderText (fixtures/dev). Real Gen-1 glyphs differ in detail: call
 * learnGlyph(char, frame, x, y, w, h) from labelled screenshot crops to
 * replace templates with exact game glyphs. Matching is normalised
 * Hamming distance over the glyph cell; unknown cells -> '?'. */
const FONT: Record<string, string[]> = {
  A:["01110","10001","10001","11111","10001","10001","10001"],B:["11110","10001","10001","11110","10001","10001","11110"],
  C:["01110","10001","10000","10000","10000","10001","01110"],D:["11100","10010","10001","10001","10001","10010","11100"],
  E:["11111","10000","10000","11110","10000","10000","11111"],F:["11111","10000","10000","11110","10000","10000","10000"],
  G:["01110","10001","10000","10111","10001","10001","01111"],H:["10001","10001","10001","11111","10001","10001","10001"],
  I:["01110","00100","00100","00100","00100","00100","01110"],J:["00111","00010","00010","00010","00010","10010","01100"],
  K:["10001","10010","10100","11000","10100","10010","10001"],L:["10000","10000","10000","10000","10000","10000","11111"],
  M:["10001","11011","10101","10101","10001","10001","10001"],N:["10001","11001","10101","10011","10001","10001","10001"],
  O:["01110","10001","10001","10001","10001","10001","01110"],P:["11110","10001","10001","11110","10000","10000","10000"],
  Q:["01110","10001","10001","10001","10101","10010","01101"],R:["11110","10001","10001","11110","10100","10010","10001"],
  S:["01111","10000","10000","01110","00001","00001","11110"],T:["11111","00100","00100","00100","00100","00100","00100"],
  U:["10001","10001","10001","10001","10001","10001","01110"],V:["10001","10001","10001","10001","10001","01010","00100"],
  W:["10001","10001","10001","10101","10101","11011","10001"],X:["10001","01010","00100","00100","00100","01010","10001"],
  Y:["10001","10001","01010","00100","00100","00100","00100"],Z:["11111","00001","00010","00100","01000","10000","11111"],
  "0":["01110","10001","10011","10101","11001","10001","01110"],"1":["00100","01100","00100","00100","00100","00100","01110"],
  "2":["01110","10001","00001","00010","00100","01000","11111"],"3":["11111","00010","00100","00010","00001","10001","01110"],
  "4":["00010","00110","01010","10010","11111","00010","00010"],"5":["11111","10000","11110","00001","00001","10001","01110"],
  "6":["00110","01000","10000","11110","10001","10001","01110"],"7":["11111","00001","00010","00100","01000","01000","01000"],
  "8":["01110","10001","10001","01110","10001","10001","01110"],"9":["01110","10001","10001","01111","00001","00010","01100"],
  ".":["00000","00000","00000","00000","00000","01100","01100"],",":["00000","00000","00000","00000","01100","00100","01000"],
  "!":["00100","00100","00100","00100","00100","00000","00100"],"?":["01110","10001","00001","00110","00100","00000","00100"],
  "'":["00100","00100","01000","00000","00000","00000","00000"],"-":["00000","00000","00000","01110","00000","00000","00000"],
  ":":["00000","01100","01100","00000","01100","01100","00000"],"/":["00001","00010","00010","00100","01000","01000","10000"],
};
export type Glyph = boolean[][];
function toGlyph(rows: string[]): Glyph { return rows.map(r => [...r].map(c => c === "1")); }
export class Ocr {
  templates = new Map<string, Glyph>(Object.entries(FONT).map(([c, r]) => [c, toGlyph(r)]));
  learnGlyph(char: string, f: Frame, x: number, y: number, w = 5, h = 7) {
    const g: Glyph = [];
    for (let j = 0; j < h; j++) { const row: boolean[] = []; for (let i = 0; i < w; i++) row.push(f.gray[(y + j) * f.width + x + i] < 110); g.push(row); }
    this.templates.set(char.toUpperCase(), g);
  }
  /** Render text (fixtures/tests, synthetic dialogue). Cell 6x8. */
  renderText(f: Frame, text: string, x0: number, y0: number, ink = 0) {
    [...text.toUpperCase()].forEach((ch, n) => {
      const g = this.templates.get(ch); if (!g) return;
      g.forEach((row, j) => row.forEach((on, i) => { if (on) setPx(f, x0 + n * 6 + i, y0 + j, ink); }));
    });
  }
  private matchCell(f: Frame, x: number, y: number): { char: string; score: number } {
    let ink = 0;
    for (let j = 0; j < 7; j++) for (let i = 0; i < 5; i++) if (f.gray[(y + j) * f.width + x + i] < 110) ink++;
    if (ink === 0) return { char: " ", score: 1 };
    let best = "?", bestScore = 0;
    for (const [ch, g] of this.templates) {
      let same = 0, total = 0;
      for (let j = 0; j < 7; j++) for (let i = 0; i < 5; i++) {
        const on = f.gray[(y + j) * f.width + x + i] < 110;
        total++; if (on === g[j][i]) same++;
      }
      const s = same / total;
      if (s > bestScore) { bestScore = s; best = ch; }
    }
    return { char: bestScore >= 0.78 ? best : "?", score: bestScore };
  }
  /** OCR a text region: rows of 8px, cells of 6px starting at (x,y). */
  readRegion(f: Frame, x: number, y: number, cols: number, rows: number): string {
    const lines: string[] = [];
    for (let r = 0; r < rows; r++) {
      let line = "";
      for (let c = 0; c < cols; c++) line += this.matchCell(f, x + c * 6, y + r * 8).char;
      lines.push(line.replace(/\s+$/, ""));
    }
    return lines.join("\n").trim();
  }
  /** Gen-1 dialogue box interior approx: text starts ~(8,112), 2 lines. */
  readDialogue(f: Frame): string { return this.readRegion(f, 8, 112, 24, 2); }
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
