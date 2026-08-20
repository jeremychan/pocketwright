# Trace

Execution tracing for regression minimisation.

Exposes via core `--trace` flag:
- Per M-cycle: pc, opcode, a-f, sp, cycles, mem read/write log (array of {addr,value,type})
- Serializer to NDJSON for tooling.

Goal: enable `pnpm test:accuracy -- --trace failing.gb > trace.ndjson`
