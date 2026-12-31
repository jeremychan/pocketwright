# Third-party notices

Pocketwright is MIT licensed (see `LICENSE`). Parts of `@pocketwright/core`
are ported from, or closely follow, the project below. Its notice must be kept
in every copy, including the npm packages and the hosted browser player.

## SameBoy

<https://github.com/LIJI32/SameBoy>, Expat License.

| Pocketwright (`packages/core/src`) | SameBoy (`Core`) |
|---|---|
| `apu/apu.ts` | `apu.c`: ported, without audio rendering |
| `ppu/scanline.ts` | `display.c`: fetcher, window, object fetch, pixel mixing |
| `ppu/ppu.ts` | `display.c`, `memory.c`: STAT/LY timing, OAM scan, OAM corruption |
| `cpu/cpu.ts` | `sm83_cpu.c`: pending cycles, IO write conflicts, HALT/STOP timing |
| `bus/bus.ts` | `memory.c`, `timing.c`: DMA bus conflicts, speed switch |
| `cartridge/index.ts` | `mbc.c`, `timing.c`: bank mapping, RTC |
| `serial/serial.ts` | `timing.c`: serial master clock |
| `sgb/sgb.ts` | `sgb.c`: packet receiver behaviour |

```text
Expat License

Copyright (c) 2015-2026 Lior Halphon

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
