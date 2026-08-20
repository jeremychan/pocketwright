# Minimise

Goal: automatically shrink a failing instruction sequence to minimal reproducer.

Method:
- Delta-debugging over ROM bytes (chop 0x4000 banks to NOP sled)
- For trace files, binary chop cycles backward until failure still reproduces, forward until earliest success.

Placeholder — next agent implements CLI `pnpm minimise -- --trace trace.ndjson`.
