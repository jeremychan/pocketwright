# Pocketwright Architecture — Original Design

> This is the original plan. The code has since departed from it in one important way: the APU is ported from SameBoy, and the PPU, CPU timing and bus follow its model closely. See `THIRD_PARTY_NOTICES.md`.

## 1. Goals (per prompt §2 hierarchy)

1. correctness — must match hardware, not another emulator.
2. determinism — identical inputs → identical state/frames/audio.
3. testability — headless, inspectable, record/replay.
4. compatibility — homebrew + accuracy ROMs, not commercial ROM distribution.
5. performance — 59.7fps sustained in Chrome/Firefox/Safari (desktop + mobile) after correctness.
6. DX — clean TS API, Playwright-like ROM testing.
7. UI polish — last.

## 2. Hardware Block Diagram (prompt §6 canonical)

```
Cartridge
   │
   ├── ROM (64K-8M, up to 0x4000 * banks)
   ├── RAM (0-128K, optional battery, persisted via IDB)
   ├── MBC (0, 1, 1M, 2, 3+RTC, 5+Rumble, HuC1 expandable)
   └── RTC (MBC3: S/H/D/DH, latch, halt, injectable clock)

CPU (LR35902)
   ├── registers A F B C D E H L SP PC + hidden IR, IE, IF
   ├── flags Z=7 N=6 H=5 C=4
   ├── EI delay (1 instruction), DI immediate, IME shadow
   ├── HALT (bug: failing to increment PC when IF&IE&IME=0 edge), wake 0xFF0F
   ├── STOP (CGB speed switch, LCD off quirk)
   ├── interrupts: 5 vectors 0x40/48/50/58/60, priority order, 2 M-cycle push
   └── timing: M-cycles (1 M = 4 T), conditional timing (taken vs not)

        │
        ▼
      Bus (MMU)
 ┌──────┼─────────┐
 ▼      ▼         ▼
PPU    APU      Timer
 │      │         │
VRAM  Audio      DIV/TIMA/TMA/TAC
 │
DMA/OAM

Joypad (0xFF00 select bits, 4 dirs + 4 buttons, active low)
Serial (0xFF01 SB, 0xFF02 SC, 1/8192 Hz internal, external shift)
Boot (optional — checksum stub, no ROM shipped)
Save RAM (battery-backed, persisted via IDB)
```

### Address Map

```
0x0000-0x3FFF  ROM Bank 0 (fixed, unless MBC1 multicart quirk)
0x4000-0x7FFF  ROM Bank 1..N (switchable, incl. MBC1 5-bit)
0x8000-0x9FFF  VRAM 8KB (DMG) / 16KB 2 banks CGB (VBK 0xFF4F)
0xA000-0xBFFF  Cart RAM / SRAM 8K banks (MBC selectable)
0xC000-0xCFFF  WRAM Bank 0
0xD000-0xDFFF  WRAM Bank 1..7 switchable (SVBK 0xFF70, CGB only, Bank 0 -> 1 mirror)
0xE000-0xFDFF  Echo (prohibited) mirrors C000-DDFF, reads should be 0xFF? Actually readable mirror — implement as mirror but note unusable doctrine
0xFE00-0xFE9F  OAM 160 bytes, 40 sprites * 4
0xFEA0-0xFEFF  Unusable — reads 0xFF (DMG open bus quirk note), CGB more open
0xFF00        Joypad
0xFF01-0xFF02 Serial
0xFF04-0xFF07 Timer (DIV TIMA TMA TAC)
0xFF0F        IF
0xFF10-0xFF3F APU (NR10-NR52 + wave RAM 0xFF30-3F)
0xFF40-0xFF4B PPU LCDC STAT SCY SCX LY LYC DMA BGP OBP0 OBP1 WY WX
0xFF4F        VBK CGB VRAM bank
0xFF51-0xFF55 HDMA (CGB) / GDMA source/dest/len/start
0xFF68-0xFF69 BCPS/BCPD BG palette
0xFF6A-0xFF6B OCPS/OCPD OBJ palette
0xFF70        SVBK WRAM bank
0xFF76-0xFF77 CGB undoc? (PCM12/34, read-only)
0xFF80-0xFFFE HRAM 127 bytes
0xFFFF        IE
```

## 3. Timing Model (first-class)

- Main crystal 4.194304 MHz DMG, 8.388608 MHz CGB double-speed. M-cycle 1.048576 MHz. Each M-cycle = 4 T-cycles.
- PPU dot = 1 T-cycle. Scanline = 456 dots: OAM Scan 80, Drawing variable 172-289 (depends on SCX, sprites, BG fetch penalties), HBlank remainder, VBlank 10 lines (Ly 144-153).
- FIFO/fetcher (DMG) vs full FIFO (CGB) — mid-scanline SCX writes tricky.
- Timer increments from internal DIV 16-bit counter bits: TAC=0 → bit9 16384Hz? Wait — 4096, bit3 262k, bit5 65536, bit7 16384 per Pan Docs. Falling edge detection on AND(enabled, chosen bit).
- OAM DMA 160 M-cycles, locks bus except HRAM; source alignment quirks 0xFE00? CGB mode allows more concurrency.
- HDMA 16-byte block per HBlank, ~8 M-cycles per block, GDMA bulk copy with speed variance.

Phase 1 uses scanline ticks; M1 → dot-level for FIFO/STAT exactness; M2 → full T-cycle bus arbitration.

## 4. Package Decomposition

```
pocketwright/
  packages/core      @pocketwright/core — headless, no DOM, deterministic
  packages/test      @pocketwright/test — Playwright-like runner
  packages/cli       @pocketwright/cli — accuracy/benchmark CLI
  packages/debugger  @pocketwright/debugger — React TS UI (browser only)
  packages/web       @pocketwright/web — drag-drop player, no server upload
```

- **core** exposes `GameBoy`, `Cartridge`, `CPU`, `Bus`, `PPU`, `Timer`, `APU`, `Joypad`, `Serial`, `DMA`, `framebuffer()` → RGBA `Uint8ClampedArray` 160x144, saveState, deterministic record/replay.
- **test** consumes core, provides `test()` / `expect(screen).toMatchSnapshot()` / memory assertions.
- **cli** wrappers `tsx src/cli/accuracy.ts` → table / JSON, `benchmark.ts` → perf numbers in `benchmarks/results/`.
- **debugger** lazy-loaded React, uses `Comlink` + Web Worker housing core (so UI never blocks emulation).
- **web** Vite+PreAct (following `gbemu` best practice) — launches core in worker, canvas, gamepad, touch, audio unlock on gesture, IDB save RAM.

Future optional WASM: isolated module `packages/core/src/wasm/` written in our TS transpiled via AssemblyScript/Rust only if perf proves need, never wraps SameBoy/mGBA.

## 5. Determinism Contract

- No `Date.now()` / `Math.random()` in core tick.
- RTC `now: number` injectable, mocked to fixed epoch in tests.
- Initial RAM model: choose `fill 0x00` vs random seeded from options.seed for Mealybug-type tests that expect non-zero fill — document choice.
- Input sequence `{frameIndex, button, type}` deterministic stepping `runFrames(n)` with `joypad.tick` mid-frame for STAT race accuracy later.
- Serialization versioned (`{version:1, model, cpu, bus, ...}`) with SHA256 of ROM for mismatch detection.

## 6. PPU Roadmap

M1: scanline renderer, backgrounds + windows, sprites 8x8/8x16, SCY/SCX sub-pixel, BGP pal, OAM 10/line limit, mode timings, LY/LYC/STAT basic interrupt, framebuffer.

M2: FIFO 16px fetcher with mid-scanline SCX/BGP/OBP write effects (PenTile distraction: STAT int mid-HBlank), window internal line counter reset bug, CGB VRAM banking, VBK, BCPS/BCPD/OCPS/OCPD increment auto, CGB palette 15-bit, ppu disable mid-frame quirk.

M3: sprite obscurity — OAM bug (copy corrupt when reading OAM during scan), STAT IRQ timing every dot for hardest Mealybug tests, LCD-off writes still allow VRAM OAM? Blank on disabled.

## 7. CPU Roadmap

Instruction table exhaustive 0x00-0xFF + 0xCB prefix. Initial stub NOP (done) → table-driven decoder with {mnemonic, bytes, cyclesTaken/NotTaken, flags}.

Key quirks:
- HALT bug: when IF&IE !=0 && IME==0, PC fails to increment next fetch.
- DAA: adaptation of Z80 DAA but GB simplified — implement correctly (tests gobble this).
- EI delay 1 instr.
- PUSH/POP/JP/SP relative timing on T-states (2 M-cycles for interrupt push).

## 8. Timer / APU / DMA / MBC

Timer: edge-trigger on DIV bit vs TAC. DIV write zeroes entire DIV counter (pan docs say 0). TIMA overflow has 4-cycle delay then TMA reload + IF request, plus writes to TIMA during overflow cancel.

APU: frame seq 512 Hz (TIMA eq?), envelope tick, sweep quirk (neg mode must not disable overflow check), length counters on FS ticks, wave RAM 32*4-bit, noise LFSR width modes.

DMA: OAM DMA conflicts — can't access bus 0x8000-DFFF? DMG: only HRAM accessible. CGB: slightly less strict. Write `0xFF46 = src>>8`.

MBC: MBC1 large vs small? 4-bit RAMLC, banking mode register `0x6000`. MBC3 RTC latch: 0->1 to copy registers, halt on DH bit7. MBC5 low/high banking. HuC1 extension if needed.

## 9. Testing Strategy

- Unit: ALU flags, DAA table, opcode decode, MBC banking, timer edge, DMA timing, serialization.
- Accuracy: headless loader `tests/accuracy/harness.ts` per suite side-car JSON `{passes: serial|memory|register, timeoutFrames}`.
- Generated: fast-check property: random bus writes then read echoes, random MBC switches not crashing, random wrap of record/replay identity.
- Held-out: reserve 20% of generated seeds never used for fix hints, only to evaluate generalization.
- Real: homebrew corpus (Tobu Tobu Girl? If legal via GitHub releases permissive roms). Use `gbdev/database` manifest to filter MIT ROMs.

See `docs/accuracy.md`.

## 10. Performance Notes

Worker via Comlink is main perf win (mirrors `thecodeboss/gbemu`). Keep frame loop `while(cycles<70224)` hot, avoid per-mem-read closure. Framebuffer Uint8ClampedArray transferred by copyBack (160*144*4 = ~90k — cheap).

## 11. Anti-Cheat

No ROM SHA in core. No detection of test ROM filepath. Same code path benchmark vs user. Exclusions only via model compatibility (DMG vs CGB) not via failure hiding.

## 12. References & Decisions

- ADRs in `docs/decisions/` (first: pnpm vs npm vs bun — chose pnpm follow gbemu, but using bun as runner due Node18 constraint)
- Hardware notes in `docs/hardware-notes/`
- Third-party licences in `docs/third-party.md`

