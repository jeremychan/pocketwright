# Benchmarks

Correctness first.

`pnpm benchmark` runs full-machine throughput, CPU emu, PPU mixing, save/load state, etc.

Store historical JSON in `benchmarks/results/` never rewrite past.

Commands:
```
pnpm --filter @pocketwright/core benchmark
pnpm benchmark   # root wrapper
```

Future: browser perf via Playwright (`@playwright/test`) measuring sustained FPS on real browsers — avoid Chrome-only.
