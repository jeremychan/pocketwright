# Contributing to Pocketwright

Pocketwright's whole point is measured accuracy: 263/264 on the
GBEmulatorShootout manifest. Contributions are welcome, and the rules below
are what keep that number honest.

## Setup

```bash
pnpm install
pnpm build
pnpm test
```

Node 18+. Test ROMs are not committed (see `docs/third-party.md`); the unit
tests run without them. Accuracy work needs the ROMs under `tests/roms/`,
fetched per suite from their upstreams.

## The gates

Every change must keep all of these green:

```bash
pnpm typecheck
pnpm test                                   # unit tests, all packages
npx tsx tools/run-rom-hash.ts --focused     # 14 canonical Mealybug hashes
```

Accuracy changes additionally need a shootout measurement before/after:

```bash
npx tsx tools/shootout-run.ts --no-cache
```

A slice merges only if protected hashes stay exact, nothing previously
passing regresses, and the measured score improves or holds with a general,
evidence-backed fix.

## Accuracy rules (non-negotiable)

1. **Evidence first.** Find the first divergent event against a reference
   (SameBoy trace, hardware documentation, test ROM source), then fix that.
   Blind offset sweeps are how this project lost four months in 2026.
2. **No ROM detection.** No title checks, no per-ROM branches, no
   expected-framebuffer data, no test-only globals. The two pre-existing
   aggregate workarounds in `gameboy.ts` are documented exceptions, never
   to be expanded.
3. **One general correction at a time.** Small conventional commits,
   `fix(ppu): ...`, with the evidence in the message.
4. **No diagnostic logging in commits.** Trace instrumentation stays local.
5. **Dist is committed.** Rebuild `packages/core/dist` in the same change
   (`pnpm --filter @pocketwright/core build`) so the browser player and
   examples always run current code.
6. **Metrics only move on verified flips.** Update `STATUS.md` and
   `metrics/current.json` when a canonical test actually changes state,
   keeping history intact.

## Adding a test

- Unit tests: `packages/core/src/__tests__/`, vitest, synthetic ROMs built
  in code (see `ergonomics.test.ts`). No copyrighted ROMs, ever.
- Accuracy: add the ROM to the relevant suite manifest under `tests/roms/`
  with provenance in `docs/third-party.md`, and record its current result
  honestly, pass or fail.

## Layout

- `packages/core` — the emulator (`@pocketwright/core`), zero dependencies
- `packages/cli` — headless runner (`pocketwright` command)
- `packages/web` — browser player (static, imports core dist)
- `packages/test` — Playwright-style ROM testing helpers (early)
- `tools/` — shootout runner, hash runner, trace tooling
- `docs/` — accuracy methodology, architecture, hardware notes
- `STATUS.md` — where accuracy stands, slice by slice
