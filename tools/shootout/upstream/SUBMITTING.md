# Submitting Pocketwright to GBEmulatorShootout

`add-pocketwright.patch` adds Pocketwright to
[gbdev/GBEmulatorShootout](https://github.com/gbdev/GBEmulatorShootout). It was
written against `dc6cc9f`.

The [gbdev AI policy](https://gbdev.io/aipolicy.html) says AI agents must not
author commits, and a person must review and understand the change. So a person
has to read the patch, make the commit and open the pull request.

```bash
git clone https://github.com/<you>/GBEmulatorShootout && cd GBEmulatorShootout
git checkout -b add-pocketwright
git apply /path/to/add-pocketwright.patch
python main.py --emulator Pocketwright    # Windows, about 6 minutes
git add . ':!*.json' && git commit
```

To measure a newer Pocketwright, change `COMMIT` in `emulators/pocketwright.py`.

## Commit message

```text
Add Pocketwright

Run the emulator core headless with Bun and pass its framebuffer to the
existing screenshot comparison.

Assisted-by: Claude:claude-opus-5-6
```

## Pull request

**Title:** Add Pocketwright (DMG, CGB, SGB)

> [Pocketwright](https://github.com/jeremychan/pocketwright) is a Game Boy, Game
> Boy Color and Super Game Boy emulator core in TypeScript, with no
> dependencies. It runs in browsers, Node and Bun.
>
> **How it runs.** Pocketwright is a library, so there is no window to capture.
> A small Bun script runs it at normal Game Boy speed and returns the current
> frame when `getScreenshot()` asks for it. Scoring, polling and time limits are
> unchanged. `setup()` downloads Bun and a pinned Pocketwright commit. For SGB,
> the frame is the area inside the border. The CI audio driver step is skipped
> because nothing plays sound.
>
> **Result in my runs.** 263 of 264 (260 PASS, 3 INFO). The failure is
> `daid/ppu_scanline_bgp.gb (DMG)`.
>
> **AI disclosure.** Most of Pocketwright was written with AI agents, as its
> commit history shows, so I marked it `‡`. Its APU is ported from SameBoy, and
> the PPU, CPU timing and bus follow SameBoy closely. The licence notice is in
> `THIRD_PARTY_NOTICES.md`. This adapter was also written with AI help, and I
> have reviewed it.
