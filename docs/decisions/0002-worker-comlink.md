# ADR 0002: Web Worker + Comlink isolation

- Status: Accepted (deferred impl)
- Date: 2026-08-20

Context: `gbemu` isolates emulation in dedicated Worker via Comlink, main thread stays free for rendering/input. Direct main-thread loop causes jank.

Decision: Pocketwright web/debugger will isolate core in Worker (Comlink or BroadcastChannel). Headless Node API stays synchronous.

Consequences: Two bundles: `@pocketwright/core` headless (no worker) + `@pocketwright/web` worker wrapper. Trace API must work crossing worker boundary (postMessage with Transferable).
