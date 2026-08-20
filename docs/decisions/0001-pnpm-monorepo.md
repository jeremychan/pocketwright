# ADR 0001: pnpm monorepo

- Status: Accepted
- Date: 2026-08-20

Context: Need workspace management for 5 packages with shared TS config. `thecodeboss/gbemu` uses pnpm 10 + Vite. Node 18 constraint in this VM, pnpm 10 requires Node >=22.13.

Decision: Use pnpm 9.12.3 (compatible with Node 18) declared via `packageManager`. When host upgrades to Node 22+, migrate to pnpm 10. Use `bun` as task runner fallback only where pnpm requires Node 22 — but do not adopt bun's package manager for core (keeps `pnpm-lock.yaml` canonical).

Consequences: `pnpm install` works on Node 18; CI matrix may test both pnpm 9 + Node 18 and pnpm 10 + Node 22.
