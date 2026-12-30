# Changelog

## Unreleased

- Frontend ergonomics: audio capture API, battery RAM import/export,
  cartridge info, typed buttons
- Real CLI (`pocketwright info/run/test/bench`, PNG screenshots)
- Browser player: drag-drop ROM, keyboard/gamepad, audio, save states
- README, CONTRIBUTING, examples, API docs

## 2026-12-30 — SGB model, 263/264

- Full Super Game Boy model: packet receiver with hardware commit
  semantics, all documented commands, colorization, border frame,
  multiplayer. cpp sgb-ext flipped to PASS. Headline 263/264,
  DMG+CGB unchanged at 260/261.

## 2026-12-29 — Hill climb to 260/261

- Resumed after the August pause. SameBoy per-dot trace unblocked the
  PPU (faithful Mode 3 stall); all six August Mealybug failures flipped,
  focused 14/14, dmg_blob 24/24.
- Faithful GBEmulatorShootout runner built; honest starting score
  106/261. Sixteen evidence-first slices (Mooneye timing, APU core,
  MBC/RTC, OAM corruption, phase grid) to 257 PASS + 3 INFO = 260/261,
  above docboy's 258/261 on the upstream scoring basis.

## 2026-08-28 — Paused checkpoint

- 144/167 on the internal subset, six focused Mealybug tests failing,
  blocked on an instrumented SameBoy trace. See
  `docs/PAUSED_CHECKPOINT_2026-08-28.md`.
