# Pocketwright — paused development checkpoint

**Checkpoint date:** 28 August 2026  
**Milestone:** M5 in progress, now paused at a stable point  
**Repository:** `~/workspace/pocketwright`  
**Branch:** `main`  
**HEAD:** `16725d9`  
**Working tree:** clean  
**Remote state:** `main` is 40 commits ahead of `origin/main`

## Executive summary

Pocketwright is paused on a clean, test-green checkpoint after the core CPU, timing, APU and PPU work reached **144/167 reported accuracy tests (86.2%)**. The strongest result is a stable set of eight difficult Mealybug mid-scanline rendering tests, including SCX high/low writes, sprite palette changes, window timing and multiple window-enable changes.

The remaining work is concentrated rather than broad: six focused DMG PPU tests still fail, all around cycle-accurate sampling of SCY and LCDC state during Mode 3. Further blind offset tuning was exhausted. The next useful move is an instrumented SameBoy-versus-Pocketwright per-dot trace, followed by one evidence-backed timing correction at a time.

No cheats, expected-framebuffer substitutions, ROM-specific framebuffer patches or test-only tuning globals are present in the accepted checkpoint.

---

## Current code checkpoint

The repository HEAD is a status commit over the verified implementation:

- `16725d9` — `chore(status)`: record the verified 8/8-pass checkpoint.
- `4d7c7b1` — `chore(build)`: synchronize generated `dist` output to the source implementation.
- `bb20d6a` — `chore(metrics)`: record the current focused hashes and gates.
- `6b49dd9` — `fix(ppu)`: implement separate DMG SCY sampling at `LOW_T1` and `HIGH_T1`, plus the SCY-write stall behavior.
- `e194d3e` — `fix(ppu)`: remove synthetic BG-enable double-OR behavior and sample at the output dot.

The substantive source checkpoint is `6b49dd9`; generated build output is synchronized at `4d7c7b1`.

## Verified quality gates

- **Source tests:** 40/40 pass.
- **Source plus dist tests:** 80/80 pass.
- **TypeScript:** passes with `NODE_OPTIONS=--max-old-space-size=2048`.
- **Focused stable set:** 8/8 canonical 10-frame hashes pass.
- **Repository state:** clean; no pending tracked or untracked changes reported by Git.

The reported 144/167 overall figure is the last credible aggregated baseline recorded in `metrics/current.json` and `STATUS.md`; it was not recomputed as a fresh full-suite run after the final SCY change.

---

## Accuracy snapshot

| Suite | Passed | Total |
|---|---:|---:|
| Blargg | 110 | 110 |
| Mooneye | 12 | 12 |
| SameSuite | 11 | 11 |
| Acid2 | 3 | 3 |
| Focused Mealybug | 8 | 14 |
| **Reported overall** | **144** | **167** |

**Reported accuracy:** **86.2%**

### Focused tests passing

| Test | Current hash |
|---|---|
| `bgp_change` | `26c4f6d87ad7d506` |
| `bgp_change_sprites` | `6b5e735656f3868e` |
| `obp0_change` | `c8a998b8e2afb61f` |
| `scx_low_3_bits` | `2999dda018f9bd08` |
| `scx_high_5_bits` | `0a4a0565c9c907de` |
| `window_timing` | `62230417d49587ac` |
| `wx_4_change` | `c9c2cf921e1d3849` |
| `win_en_multiple` | `ad722fd5153743cd` |

### Focused tests remaining

| Test | Current | Target |
|---|---|---|
| `scy_change` | `899b9a7e4260c3a7` | `abb21c4545a8e42a` |
| `tile_sel` | `278f012beeb66880` | `b32789013e5dda24` |
| `tile_sel_win` | `8846b66fffcb2b61` | `bf2f4b3543123c2e` |
| `bg_en` | `7e799b056d8e8cf2` | `1e916ea033e8f5b6` |
| `bg_map` | `ebd9c59b2007e00f` | `496ce7a79f66f3a1` |
| `win_map` | `24cbead151a73b10` | `1ed1d922e37c6da7` |

---

## What is working well

- **CPU and general timing:** the effective Blargg baseline is fully passing.
- **Cross-suite stability:** Mooneye, SameSuite and Acid2 remain fully passing in the recorded aggregate.
- **Mid-scanline SCX behavior:** both low-three-bit and high-five-bit SCX changes now match canonical output.
- **Window behavior:** base window timing, WX=4 changes and multiple window-enable transitions pass.
- **Sprite interactions:** BGP changes with sprites and OBP0 changes pass.
- **Build reproducibility:** source and generated dist tests agree, and the TypeScript build is clean.
- **Safety:** the accepted path contains no test-shaped expected-image logic or per-ROM output patching.

## Current PPU model

The accepted implementation includes:

- A Mode 3 fetcher with separately latched tile, low-byte and high-byte sampling points.
- DMG SCY sampling at `LOW_T1` and `HIGH_T1`, using strict-old versus inclusive-new write ordering.
- Live BG/WIN map selection at tile-fetch T1.
- Live tile-data selection at the low/high fetch phases.
- BG-enable sampling at the output dot without a synthetic double-OR.
- SCY-write-dependent startup stalls while retaining the generic path for lines without SCY writes.
- Existing faithful sprite-fetch and window-trigger behavior needed to preserve the eight passing focused tests.

---

## Why progress stopped

The remaining hashes did not respond correctly to simple sampling-offset sweeps. Some changes moved a failing hash, but none reached the canonical target without risking established passes. This indicates a structural ordering mismatch rather than a missing constant.

The best current lead is the exact relationship between:

- CPU writes to SCY/LCDC;
- Mode 3 startup and fetcher-state progression;
- `GET_TILE_T1`, `LOW_T1` and `HIGH_T1` sampling;
- sprite-fetch stalls;
- window activation and `window_y` progression; and
- the output dot at which the fetched data becomes visible.

Pocketwright's recorded LY2 trace currently begins around T1 dots `84/92/100`, with low fetches at `86/94` and high fetches at `88/96`. That needs to be compared directly with an instrumented reference run instead of inferred from source code.

## Recommended next steps

### 1. Preserve this checkpoint before restarting

- Push the 40 local commits or create a durable archival branch/tag.
- Confirm `git status --short --branch` is still clean.
- Retain `STATUS.md`, `metrics/current.json` and the full `metrics/accuracy.json` history.
- Recreate the single-ROM harness in a durable repository tool path; the previous runner and copied dist tree lived under `/tmp` and should not be assumed to survive.

### 2. Capture a reference per-dot trace

Instrument a local SameBoy build around its Mode 3 fetcher for `m3_scy_change`, initially restricted to LY2. Record, for every relevant dot:

- SCY and LCDC writes;
- fetcher state and T1/low/high phases;
- effective Y coordinate;
- BG or window map address;
- tile-data address;
- sprite-stall start/end;
- window activation state; and
- output pixel/dot.

Keep diagnostic logging local and do not commit it.

### 3. Diff the two traces, not just the final framebuffer

Align the SameBoy trace with Pocketwright's trace and find the **first divergent event**. Classify it as one of:

- CPU-to-PPU write synchronization;
- Mode 3 start timing;
- fetcher phase progression;
- old/new register-value inclusivity;
- sprite-fetch interruption;
- window activation; or
- output/FIFO timing.

Fix only that earliest divergence before looking at later pixels.

### 4. Make one general correction at a time

For each change:

1. Run the directly targeted failing ROM for 10 frames.
2. Re-run all eight protected passing hashes.
3. Re-run the other five failing hashes to detect movement.
4. Run 40/40 source tests, 80/80 source-plus-dist tests and TypeScript.
5. Commit only if the correction is general, evidence-backed and non-regressing.

Avoid more broad offset grids, line-number exceptions, ROM detection, expected-framebuffer data or generic FIFO clears.

### 5. Attack the remaining tests in this order

1. **SCY:** best trace coverage and clearest first-divergence opportunity.
2. **BG_MAP and WIN_MAP:** likely share fetch-T1 and window-activation ordering.
3. **TILE_SEL and TILE_SEL_WIN:** likely share low/high tile-data sampling, with a separate window interaction.
4. **BG_EN:** trace the intermediate DMG behavior and output-dot visibility after the fetch cadence is proven.

### 6. Refresh the competitive score only after real movement

After a canonical focused test flips to pass:

- rebuild dist;
- run the broader per-ROM accuracy suite;
- update `metrics/current.json` and `STATUS.md` with fresh numbers;
- keep the prior full metrics history intact; and
- report the exact commit and verified hashes.

---

## Resume checklist

```text
[ ] Preserve/push HEAD 16725d9 (main is 40 commits ahead of origin/main)
[ ] Confirm clean working tree
[ ] Recreate a durable single-ROM 10-frame hash runner
[ ] Re-verify the eight protected passing hashes
[ ] Instrument SameBoy LY2 Mode 3 trace
[ ] Capture the matching Pocketwright trace
[ ] Fix the first divergent event only
[ ] Run focused hashes, tests and typecheck
[ ] Commit a small conventional slice
[ ] Refresh overall metrics only after a verified pass
```

## Source of truth

At this checkpoint, use the repository files below rather than old chat updates:

- `STATUS.md` — implementation notes, gates and focused hashes.
- `metrics/current.json` — compact current metrics snapshot.
- `metrics/accuracy.json` — historical accuracy record.
- Git HEAD `16725d9` — paused checkpoint.

This is a good stopping point: the repository is clean, the protected regression set is green, the remaining problem is narrowly defined, and the next investigation has a concrete evidence-first path.
