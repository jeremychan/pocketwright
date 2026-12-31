# Third-Party Licences & Provenance

All accuracy ROMs are fetched separately unless licence explicitly permits redistribution.

## Test Suites
- Blargg's Tests (retrio/gb-test-roms): mixed permissive — fetched via c-sp/gameboy-test-roms v7.0 release. Record SHA per fetch.
- Mooneye Test Suite (Gekkio/mooneye-test-suite): MIT
- Mooneye extras (wilbertpol/mooneye-gb): MIT
- SameSuite (LIJI32/SameSuite): MIT
- dmg-acid2 (mattcurrie/dmg-acid2): MIT
- cgb-acid2 (mattcurrie/cgb-acid2): MIT
- cgb-acid-hell (mattcurrie/cgb-acid-hell): MIT
- Mealybug Tearoom (mattcurrie/mealybug-tearoom-tests): MIT
- MBC3 RTC (aaaaaa123456789/rtc3test): custom
- daid's tests: check LICENSE
- Bully / Strikethrough / Scribbltests: MIT
- CasualPokePlayer: MIT
- Gambatte test suite via gambatte-core: GPL-2.0 (aggregate MIT usage)
- GBMicrotest: MIT
- AGE test roms: MIT

## GBEmulatorShootout Infra
- energeticbark/gbemulatorshootout: MIT — cloned to tools/shootout-reference

## Emulator Comparators
- SameBoy: Expat. Also the source of ported code, see below
- mGBA: MPL-2.0
- Gambatte: GPL-2.0
- PyBoy: LGPL
- binjgb: MIT

Browser-native references 2026-08-20:
- thecodeboss/gbemu: MIT
- davisernst04/typescript_gameboy_emulator: MIT
- roblouie/gameboy-emulator: MIT
- torch2424/wasmBoy: BSD-ish check

## Rules
- Never embed or wrap another emulator's binary
- Code ported from another emulator needs a compatible licence and its full
  notice in `THIRD_PARTY_NOTICES.md`. SameBoy is the only one so far.
  dingbat, neser and rubc are named in comments as references only; no code was
  copied from them
- Never compile & expose as Pocketwright
- No ROM SHA detection, no benchmark special-casing
- Boot ROMs and commercial ROMs never in repo
