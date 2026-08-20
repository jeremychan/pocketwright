# Pocketwright — Playwright for Game Boy ROMs

> Most accurate browser-native Game Boy / Game Boy Color emulator + deterministic testing platform.

This repo is under active autonomous construction. Current state is scaffold.

## Quick start (once implemented)

```bash
pnpm install
pnpm build
pnpm test
pnpm test:accuracy
pnpm benchmark
pnpm dev:web
```

## Goal hierarchy (per prompt)

1. correctness
2. determinism
3. testability
4. compatibility
5. performance
6. DX
7. UI polish

## Structure

- `packages/core` — emulator core `@pocketwright/core`
- `packages/test` — Playwright-style ROM testing `@pocketwright/test`
- `packages/web` — browser player
- `packages/debugger` — browser debugger
- `packages/cli` — CLI

- `tests/accuracy` — accuracy suite harness
- `tools/shootout` — GBEmulatorShootout fresh baselines
- `docs/baseline.md` — competitive results (must be reproducible)
- `docs/architecture.md`
- `STATUS.md` — current progression
- `metrics/accuracy.json` — history for graphing

See `docs/third-party.md` for ROM licensing.

No commercial ROMs. No boot ROMs.

## API (intended)

```ts
import { GameBoy } from "@pocketwright/core";
const gb = new GameBoy({ model: "DMG" });
await gb.loadRom(romBytes);
gb.press("START");
gb.runFrame();
const fb = gb.framebuffer(); // RGBA 160x144
```

See `docs/baseline.md` for how we measure against SameBoy/mGBA/browser-native peers.
