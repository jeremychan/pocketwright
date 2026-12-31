# Examples

All verified against the built core (`pnpm build` first).

- `headless.mjs` — run a ROM, hash the framebuffer, print serial output.
  `node examples/headless.mjs your-rom.gb 600`
- `save-state.mjs` — save-state and battery-RAM round-trip.
  `node examples/save-state.mjs your-rom.gb`
- Browser player: after `pnpm build`, serve the repo root (`python3 -m http.server 8000`) and
  open `http://localhost:8000/packages/web/`, then drop a ROM on it.
