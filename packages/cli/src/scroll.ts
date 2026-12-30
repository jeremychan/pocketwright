/**
 * Generic background-scroll estimation between two frames.
 *
 * Top-down games keep the character centred and translate the
 * background by 16px per tile. Given the previous and current
 * grayscale frames and the axis/sign the background should move,
 * find the integer shift (0-8px in the expected direction) that best
 * aligns them. No game knowledge: pixels only. The centre box is
 * excluded so the (static, centred) character sprite and any centred
 * UI do not anchor the match to zero shift.
 */

export interface ShiftEstimate {
  /** Signed shift of background content, px. 0 = no scroll detected. */
  shift: number;
  /** Mean abs diff at the best shift / at zero shift (lower = better). */
  score: number;
  zeroScore: number;
}

/** RGBA framebuffer -> 1-byte luminance. */
export function toGray(fb: Uint8Array, w: number, h: number): Uint8Array {
  const gray = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4)
    gray[i] = (fb[p] * 2 + fb[p + 1] + fb[p + 2]) >> 2;
  return gray;
}

const MAX_SHIFT = 8; // rendered every 2 frames; faster scroll aliases anyway

export function estimateShift(
  prev: Uint8Array, cur: Uint8Array, w: number, h: number,
  axis: "x" | "y", sign: 1 | -1,
): ShiftEstimate {
  // Sampled mean-abs-diff for a candidate shift. Content moving by
  // `shift` along the axis means cur(x) ~= prev(x - shift).
  const score = (shift: number): number => {
    let sum = 0, n = 0;
    const m = MAX_SHIFT + 2;
    for (let y = m; y < h - m; y += 2) {
      for (let x = m; x < w - m; x += 2) {
        if (x >= w / 2 - 24 && x < w / 2 + 24 && y >= h / 2 - 28 && y < h / 2 + 28)
          continue; // centred sprite / UI box
        const px = axis === "x" ? x - shift : x;
        const py = axis === "y" ? y - shift : y;
        sum += Math.abs(cur[y * w + x] - prev[py * w + px]);
        n++;
      }
    }
    return n ? sum / n : 0;
  };
  const zeroScore = score(0);
  let best = 0, bestScore = zeroScore;
  for (let mag = 1; mag <= MAX_SHIFT; mag++) {
    const s = score(sign * mag);
    if (s < bestScore) { bestScore = s; best = sign * mag; }
  }
  // Require a convincing improvement over zero: periodic textures
  // (grass, floor tiles) alias, and animated-but-not-scrolling
  // screens must report no scroll rather than a phantom shift.
  if (best === 0 || bestScore > zeroScore * 0.75 || zeroScore - bestScore < 3)
    return { shift: 0, score: bestScore, zeroScore };
  return { shift: best, score: bestScore, zeroScore };
}

/** Scene-change detection: fraction of sampled pixels that differ
 *  strongly between frames AFTER accounting for the best scroll
 *  shift. Normal walking scrolls the background, so aligned frames
 *  differ little; a map transition / fade / new scene is a
 *  discontinuity no shift can explain, so the fraction jumps.
 *  Centre sprite box excluded like estimateShift. */
export function sceneChangeFraction(
  prev: Uint8Array, cur: Uint8Array, w: number, h: number,
  axis: "x" | "y", sign: 1 | -1,
): { fraction: number; shift: number } {
  const est = estimateShift(prev, cur, w, h, axis, sign);
  const shift = est.shift;
  let diff = 0, n = 0;
  const m = MAX_SHIFT + 2;
  for (let y = m; y < h - m; y += 2) {
    for (let x = m; x < w - m; x += 2) {
      if (x >= w / 2 - 24 && x < w / 2 + 24 && y >= h / 2 - 28 && y < h / 2 + 28)
        continue;
      const px = axis === "x" ? x - shift : x;
      const py = axis === "y" ? y - shift : y;
      if (Math.abs(cur[y * w + x] - prev[py * w + px]) > 32) diff++;
      n++;
    }
  }
  return { fraction: n ? diff / n : 0, shift };
}
