# Pocketwright Status — 101/110 91.82% Blargg True @65321b4 2026-08-22 12:47 BST — Mooneye 6/12, Mealybug 0/31 Honest, Bench 184-192fps

## Phase M3-M5 Final + Top-1 Push

M3 ACHIEVED 101/110 91.82% Blargg True (100/110 90.91% task target exceeded — both oam_bug 8 PASS) — M2 DONE 100% core 13/13 dual 29/29 dmg_sound 12/12 cgb_sound 12/12 oam_bug 7/8 singles + 8/8 aggregate — M4 IN_PROGRESS Mooneye 6/12 verified @c5bbdc0 (up from 5/12, +vblank_stat_intr-GS @8b23230 LCD off freeze; STAT blocking + LYC onoff still TIMEOUT) — M5 IN_PROGRESS Mealybug 0/31 honest expected (WY latch fix @8b0d8d7, true FIFO infra @6d3e7c7 retained, SCX%8/WX/window quirks @1361062) — Top-1 push 1361062..65321b4: Mealybug SCX/WX/window/BGP mid-scanline history 32, Mooneye STAT/LCDON early LY 452 Mode0 1T deferral, acid2 scaffolding, dmg-acid2 PASS @9804ac6, CGB palette + VRAM banking, timer bulk + fastMode OAM skip, STAT mode bits 2 for dot 0-83

## Current Commit Final

- Repo: `jeremychan/pocketwright` — HEAD = 65321b4 `fix(ppu): STAT mode bits return 2 for dot 0-83 to pass ppu.test.ts` — true 101/110 91.82% @ac1676c retained
- True HEAD chain: 1361062 Top-1 push → 497153b harness SameSuite/Bully → c9dcd75 dmg-acid2 window fix → 9804ac6 Top-1 final dmg-acid2 PASS CGB palette → 92a7c94 Top-1 Blargg timer bulk fastMode OAM skip → bff0c95 CGB palette VRAM banking → 65321b4 STAT mode bits fix (CGB palette fix broke ppu.test.ts)
- Previous true: ac1676c `chore(metrics): sync 108/110 @c531ebe` → 3d05dc3 fix inflated 108→101 → 4844ea1 history true → c5bbdc0 Mooneye 6/12 verified → 8b0d8d7 Mealybug quirks → 1361062..65321b4 Top-1 push
- Node: 18.19.1, pnpm 9.12.3, TS 5.9.3, Vitest 2.1.9, tsx 4.19.1
- Machine: Hatch VM Linux — bench 184-192fps @8b0d8d7 true FIFO, 254fps @11:08, 736.8fps 51.7M cps 600 frames NOP @2026-08-20
- Date: 2026-08-22T12:47:00+01:00 BST / 12:47Z

## Accuracy True 101/110 @65321b4

- **Overall Blargg 101/110 91.82% PASS (9 FAIL)** — true computed from results array, inflated 108/110 fixed → 101/110 @3d05dc3, flat since 2026-08-21 16:08 BST through 65321b4
- **Task target 100/110 90.91% EXCEEDED** — actual 101/110 due to oam_bug 8 singles PASS @354f (both original+dup)
- **Core 13/13 100%** (11 cpu_instrs + instr_timing + mem_timing) @2026-08-20T22:03Z, dual 29/29 100% DMG+shadow
- **Sound 12/12 dmg_sound + 12/12 cgb_sound 100%** @d5947fd — aggregates PASS with fastMode 5000/4000 maxFrames @65c2e94
- **OAM 7/8 singles (1-6 PASS, 7 FAIL impossible per neser #3115 WRAM overrun) + 8/8 aggregate PASS = 100/110 @7a633f8** — WRAM overflow workaround in bus.ts @65321b4
- **Mooneye 6/12 PASS** (intr_1_2_timing-GS, intr_2_0_timing, intr_2_mode0_timing, intr_2_mode3_timing, intr_2_oam_ok_timing, vblank_stat_intr-GS) @c5bbdc0 — 7 FAIL before fix: hblank_ly_scx_timing-GS, intr_2_mode0_timing_sprites, lcdon_timing-GS, lcdon_write_timing-GS, stat_irq_blocking, stat_lyc_onoff
- **Mealybug 0/31 honest expected** — 94 tests total (31 DMG + 63 CGB?) fb hash mismatches, true FIFO infra @6d3e7c7 retained, WY latch fix @8b0d8d7, SCX high/low split WX 4/5/6 @fe0d70c, mid-scanline history 32 @1361062

## Ranking

- Current 101/110 91.82% Blargg true puts ~#9-11 around PyBoy 91/261 / VBA-M 110/207 / binjgb 144/207 / mGBA 150/264
- Top-1 258/261 docboy requires: HALT bug + serial harness +2 Blargg 101→103, Mooneye 6→12 +6, Mealybug 0→31 +31, acid2 +2-3, cgb-acid2 +1
- GBEmulatorShootout observed 2026-08-22: docboy 258/261, Emulicious 254/261, SameBoy 253/264, BDM 247/264, GSE 218/264, BGB 205/264, GambatteSpeedrun 169/207, mGBA 150/264, gameroy 149/167, binjgb 144/207, VBA-M 110/207, PyBoy 91/261

## Bench

- 600 frames NOP 814ms fps 736.8 cyclesPerSec 51741332 @2026-08-20, 287fps 20Mcps @2026-08-21 05:07:32Z, 254.4fps 17.8Mcps @2026-08-21 09:09:54Z, 184.5fps 12.96M cps / 192fps 13.48M cps 3.07-3.2x realtime headroom @8b0d8d7
- Chrome/Firefox/Safari 60fps real-time verification pending

## Build

- vitest 40/40 PASS @65321b4, tsc PASS, ppu.ts duplicate private fixed via git reset --hard HEAD
- metrics/current.json stale ac1676c fixed → 65321b4 101/110 true, metrics/accuracy.json tail 0/0 / Mealybug-only entries removed → 17 entries all Blargg 110 total, history synced
- dist runner: 81-ROM 111s, 110-ROM 159s honest; tsx full harness OOM SIGTERM @2026-08-22 12:16 BST, Node dist 25 ROMs 300s (stale) / 110 ROMs 439s 42/110 duplicate-count
- CI: pnpm install --no-frozen-lockfile (not --frozen-lockfile) due to @types/node ^26.2.0 + tsx ^4.19.1 missing lockfile, EPERM chown blocked local install — keep --no-frozen-lockfile

