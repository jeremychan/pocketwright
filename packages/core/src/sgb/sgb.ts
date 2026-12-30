// Super Game Boy (SGB) model: packet receiver, command execution,
// colorization palettes/attributes, multiplayer joypad state, VRAM
// transfers (border tiles/map, system palettes, attribute files) and
// border composition.
//
// Packet receiver semantics follow the hardware behaviour documented
// by SameBoy's Core/sgb.c and verified against CasualPokePlayer's
// sgb-ext-test research ROM (malformed packet sequences): a bit is
// committed when JOYP returns to $30, taking the value of the pulse
// that preceded it ($10 = 1, $20 = 0); $00 arms/disarms the receiver
// and discards a partial packet; the stop pulse value is not checked,
// any pulse after a full packet terminates it. This is why e.g. a
// $20->$10->$30 sequence commits a 1 bit, $10->$20->$30 commits a 0,
// and $00->$10 / $10->$00 sequences corrupt the packet.
//
// Pocketwright starts at boot-ROM exit, so the SGB header packets the
// boot ROM sends are modelled by their outcome: commands are enabled
// only for cartridges with the SGB flag ($0146 == $03 and old licensee
// $014B == $33); other cartridges get the BIOS default palette
// assignment by title and commands are ignored.

const PACKET_SIZE = 16;
const MAX_PACKETS = 7;

export const SGB_MASK_DISABLED = 0;
export const SGB_MASK_FREEZE = 1;
export const SGB_MASK_BLACK = 2;
export const SGB_MASK_COLOR0 = 3;

type TransferDest =
  | "lowTiles"
  | "highTiles"
  | "borderData"
  | "palettes"
  | "attributes"
  | "data"
  | "sound";

// BIOS built-in palettes (32 palettes of 4 RGB15 colours), used for
// the default palette and title-based assignment for non-SGB carts.
const BUILT_IN_PALETTES: readonly number[] = [
  0x67bf, 0x265b, 0x10b5, 0x2866, 0x637b, 0x3ad9, 0x0956, 0x0000,
  0x7f1f, 0x2a7d, 0x30f3, 0x4ce7, 0x57ff, 0x2618, 0x001f, 0x006a,
  0x5b7f, 0x3f0f, 0x222d, 0x10eb, 0x7fbb, 0x2a3c, 0x0015, 0x0900,
  0x2800, 0x7680, 0x01ef, 0x2fff, 0x73bf, 0x46ff, 0x0110, 0x0066,
  0x533e, 0x2638, 0x01e5, 0x0000, 0x7fff, 0x2bbf, 0x00df, 0x2c0a,
  0x7f1f, 0x463d, 0x74cf, 0x4ca5, 0x53ff, 0x03e0, 0x00df, 0x2800,
  0x433f, 0x72d2, 0x3045, 0x0822, 0x7ffa, 0x2a5f, 0x0014, 0x0003,
  0x1eed, 0x215c, 0x42fc, 0x0060, 0x7fff, 0x5ef7, 0x39ce, 0x0000,
  0x4f5f, 0x630e, 0x159f, 0x3126, 0x637b, 0x121c, 0x0140, 0x0840,
  0x66bc, 0x3fff, 0x7ee0, 0x2c84, 0x5ffe, 0x3ebc, 0x0321, 0x0000,
  0x63ff, 0x36dc, 0x11f6, 0x392a, 0x65ef, 0x7dbf, 0x035f, 0x2108,
  0x2b6c, 0x7fff, 0x1cd9, 0x0007, 0x53fc, 0x1f2f, 0x0e29, 0x0061,
  0x36be, 0x7eaf, 0x681a, 0x3c00, 0x7bbe, 0x329d, 0x1de8, 0x0423,
  0x739f, 0x6a9b, 0x7293, 0x0001, 0x5fff, 0x6732, 0x3da9, 0x2481,
  0x577f, 0x3ebc, 0x456f, 0x1880, 0x6b57, 0x6e1b, 0x5010, 0x0007,
  0x0f96, 0x2c97, 0x0045, 0x3200, 0x67ff, 0x2f17, 0x2230, 0x1548,
];

// Title -> built-in palette index (1-based) for non-SGB cartridges.
const PALETTE_ASSIGNMENTS: ReadonlyArray<readonly [string, number]> = [
  ["ZELDA", 5], ["SUPER MARIOLAND", 6], ["MARIOLAND2", 0x14],
  ["SUPERMARIOLAND3", 2], ["KIRBY DREAM LAND", 0xb], ["HOSHINOKA-BI", 0xb],
  ["KIRBY'S PINBALL", 3], ["YOSSY NO TAMAGO", 0xc], ["MARIO & YOSHI", 0xc],
  ["YOSSY NO COOKIE", 4], ["YOSHI'S COOKIE", 4], ["DR.MARIO", 0x12],
  ["TETRIS", 0x11], ["YAKUMAN", 0x13], ["METROID2", 0x1f],
  ["KAERUNOTAMENI", 9], ["GOLF", 0x18], ["ALLEY WAY", 0x16],
  ["BASEBALL", 0xf], ["TENNIS", 0x17], ["F1RACE", 0x1e],
  ["KID ICARUS", 0xe], ["QIX", 0x19], ["SOLARSTRIKER", 7],
  ["X", 0x1c], ["GBWARS", 0x15],
];

function rgb15To888(c: number): [number, number, number] {
  const r = c & 0x1f;
  const g = (c >> 5) & 0x1f;
  const b = (c >> 10) & 0x1f;
  return [(r << 3) | (r >> 2), (g << 3) | (g >> 2), (b << 3) | (b >> 2)];
}

export class SGB {
  /** True when the emulated model is an SGB at all. */
  readonly present: boolean;
  /** True when the cartridge unlocks SGB commands (header flag). */
  commandsEnabled = false;

  playerCount = 1;
  currentPlayer = 0;
  maskMode = SGB_MASK_DISABLED;

  // Colorization state.
  readonly palettes = new Uint16Array(16); // 4 palettes x 4 colours RGB15
  readonly ramPalettes = new Uint16Array(4 * 512); // system palettes
  readonly attributeMap = new Uint8Array(20 * 18);
  readonly attributeFiles = new Uint8Array(0xfe0);

  // Border state (256x224 SNES frame; GB area at tile 6,5).
  readonly borderTiles = new Uint8Array(0x2000);
  readonly borderMap = new Uint16Array(32 * 32);
  readonly borderPalette = new Uint16Array(16 * 4);
  private readonly pendingBorderTiles = new Uint8Array(0x2000);
  private readonly pendingBorderMap = new Uint16Array(32 * 32);
  private readonly pendingBorderPalette = new Uint16Array(16 * 4);

  // System-control command state (stored; SNES-side effects that have
  // no GB-visible behaviour are recorded, not emulated).
  soundEffect = new Uint8Array(4); // SOUND parameters
  iconEnabled = 0;
  attractionEnabled = 0;
  testEnabled = 0;
  palettePriority = 0;
  jumpAddress = 0;
  objMode = 0;
  readonly snesWram = new Map<number, number>(); // DATA_SND writes
  soundData = new Uint8Array(0); // SOU_TRN capture
  dataTransfer = new Uint8Array(0); // DATA_TRN capture

  // Packet receiver.
  private command = new Uint8Array(PACKET_SIZE * MAX_PACKETS);
  private writeIndex = 0;
  private readyForWrite = false;
  private readyForStop = false;
  private oldSel = 3;

  // VRAM transfer capture.
  private transferCountdown = 0;
  private transferDest: TransferDest | null = null;

  // Frozen screen (MASK_FREEZE) shade buffer.
  private effectiveShades = new Uint8Array(160 * 144);

  private cartridgeTitle = "";

  constructor(present: boolean) {
    this.present = present;
    this.reset();
  }

  /** Record cartridge header facts (boot-ROM header transfer outcome). */
  setCartridge(rom: Uint8Array): void {
    this.commandsEnabled =
      this.present && rom[0x146] === 0x03 && rom[0x14b] === 0x33;
    this.cartridgeTitle = new TextDecoder()
      .decode(rom.subarray(0x134, 0x144))
      .replace(/\0.*$/, "");
    this.applyDefaultPalette();
  }

  reset(): void {
    this.playerCount = 1;
    this.currentPlayer = 0;
    this.maskMode = SGB_MASK_DISABLED;
    this.palettes.fill(0);
    this.ramPalettes.fill(0);
    this.attributeMap.fill(0);
    this.attributeFiles.fill(0);
    this.borderTiles.fill(0);
    this.borderMap.fill(0);
    this.borderPalette.fill(0);
    this.pendingBorderTiles.fill(0);
    this.pendingBorderMap.fill(0);
    this.pendingBorderPalette.fill(0);
    this.soundEffect.fill(0);
    this.iconEnabled = 0;
    this.attractionEnabled = 0;
    this.testEnabled = 0;
    this.palettePriority = 0;
    this.jumpAddress = 0;
    this.objMode = 0;
    this.snesWram.clear();
    this.soundData = new Uint8Array(0);
    this.dataTransfer = new Uint8Array(0);
    this.command.fill(0);
    this.writeIndex = 0;
    this.readyForWrite = false;
    this.readyForStop = false;
    this.oldSel = 3;
    this.transferCountdown = 0;
    this.transferDest = null;
    this.effectiveShades.fill(0);
    this.applyDefaultPalette();
  }

  private applyDefaultPalette(): void {
    let index = 1;
    if (!this.commandsEnabled) {
      for (const [name, palette] of PALETTE_ASSIGNMENTS) {
        if (this.cartridgeTitle === name) {
          index = palette;
          break;
        }
      }
    }
    for (let i = 0; i < 4; i++) {
      this.palettes[i] = BUILT_IN_PALETTES[(index - 1) * 4 + i];
    }
    // Other palettes share colour 0 until a PAL command sets them.
    for (const base of [4, 8, 12]) this.palettes[base] = this.palettes[0];
  }

  /**
   * JOYP write from the GB side. `value` is the full byte written;
   * only bits 4-5 (P14/P15 select lines) reach the SGB.
   */
  writeJoyp(value: number): void {
    if (!this.present) return;
    const sel = (value >> 4) & 3;
    const old = this.oldSel;
    this.oldSel = sel;
    if (!this.commandsEnabled) return;

    // Multiplayer: P15 rising edge advances the current player when
    // the player count is even (2 or 4).
    if ((sel & 2) !== 0 && (old & 2) === 0) {
      if ((this.playerCount & 1) === 0) {
        this.currentPlayer =
          (this.currentPlayer + 1) & (this.playerCount - 1);
      }
    }

    if (sel === 3) {
      if (old === 0) {
        // $00 -> $30: start of packet transmission.
        this.readyForWrite = true;
      } else if (old === 1 || old === 2) {
        if (!this.readyForWrite) return;
        if (this.readyForStop) {
          // Stop pulse: value is not checked, any pulse terminates.
          if (this.writeIndex === this.commandSizeBits()) {
            this.commandReady();
          }
          this.discardCommand();
          this.readyForWrite = false;
          this.readyForStop = false;
        } else if (this.writeIndex < this.command.length * 8) {
          if (old === 1) {
            this.command[this.writeIndex >> 3] |= 1 << (this.writeIndex & 7);
          }
          this.writeIndex++;
          if (this.writeIndex % (PACKET_SIZE * 8) === 0) {
            this.readyForStop = true;
          }
        }
      }
    } else if (sel === 0) {
      this.readyForWrite = false;
      if (
        this.writeIndex % (PACKET_SIZE * 8) !== 0 ||
        this.writeIndex === 0 ||
        this.readyForStop
      ) {
        this.discardCommand();
        this.readyForStop = false;
      }
    }
    // sel 1/2: pulse in progress, committed on return to $30.
  }

  private commandSizeBits(): number {
    if ((this.command[0] & 0xf1) === 0xf1) return PACKET_SIZE * 8;
    const packets = (this.command[0] & 7) || 1;
    return packets * PACKET_SIZE * 8;
  }

  private discardCommand(): void {
    this.writeIndex = 0;
    this.command.fill(0);
  }

  private u16(offset: number): number {
    return this.command[offset] | (this.command[offset + 1] << 8);
  }

  private loadAttributeFile(index: number): void {
    if (index > 0x2c) return;
    let out = 0;
    for (let i = 0; i < 90; i++) {
      let byte = this.attributeFiles[index * 90 + i];
      for (let j = 0; j < 4; j++) {
        this.attributeMap[out++] = byte >> 6;
        byte = (byte << 2) & 0xff;
      }
    }
  }

  private palCommand(first: number, second: number): void {
    const color0 = this.u16(1);
    for (const base of [0, 4, 8, 12]) this.palettes[base] = color0;
    for (let i = 0; i < 3; i++) {
      this.palettes[first * 4 + i + 1] = this.u16(3 + i * 2);
      this.palettes[second * 4 + i + 1] = this.u16(9 + i * 2);
    }
  }

  private startTransfer(dest: TransferDest): void {
    this.transferCountdown = 3;
    this.transferDest = dest;
  }

  private commandReady(): void {
    const cmd = this.command;
    // Header packets are boot-ROM traffic; post-boot they are ignored.
    if ((cmd[0] & 0xf1) === 0xf1) return;
    if ((cmd[0] & 7) === 0) return; // malformed: zero length
    switch (cmd[0] >> 3) {
      case 0x00: this.palCommand(0, 1); break; // PAL01
      case 0x01: this.palCommand(2, 3); break; // PAL23
      case 0x02: this.palCommand(0, 3); break; // PAL03
      case 0x03: this.palCommand(1, 2); break; // PAL12
      case 0x04: { // ATTR_BLK
        const count = cmd[1];
        if (count > 0x12) return;
        for (let i = 0; i < count; i++) {
          const o = 2 + i * 6;
          const control = cmd[o];
          const insidePal = cmd[o + 1] & 3;
          let middlePal = (cmd[o + 1] >> 2) & 3;
          const outsidePal = (cmd[o + 1] >> 4) & 3;
          let inside = (control & 1) !== 0;
          let middle = (control & 2) !== 0;
          const outside = (control & 4) !== 0;
          if (inside && !middle && !outside) {
            middle = true;
            middlePal = insidePal;
          } else if (outside && !middle && !inside) {
            middle = true;
            middlePal = outsidePal;
          }
          const left = cmd[o + 2] & 0x1f;
          const top = cmd[o + 3] & 0x1f;
          const right = cmd[o + 4] & 0x1f;
          const bottom = cmd[o + 5] & 0x1f;
          for (let y = 0; y < 18; y++) {
            for (let x = 0; x < 20; x++) {
              if (x < left || x > right || y < top || y > bottom) {
                if (outside) this.attributeMap[x + 20 * y] = outsidePal;
              } else if (x > left && x < right && y > top && y < bottom) {
                if (inside) this.attributeMap[x + 20 * y] = insidePal;
              } else if (middle) {
                this.attributeMap[x + 20 * y] = middlePal;
              }
            }
          }
          void inside;
        }
        break;
      }
      case 0x05: { // ATTR_LIN
        const count = cmd[1];
        if (count > cmd.length - 2) return;
        for (let i = 0; i < count; i++) {
          const data = cmd[2 + i];
          const horizontal = (data & 0x80) !== 0;
          const palette = (data >> 5) & 3;
          const line = data & 0x1f;
          if (horizontal) {
            if (line >= 18) continue;
            for (let x = 0; x < 20; x++) {
              this.attributeMap[x + 20 * line] = palette;
            }
          } else {
            if (line >= 20) continue;
            for (let y = 0; y < 18; y++) {
              this.attributeMap[line + 20 * y] = palette;
            }
          }
        }
        break;
      }
      case 0x06: { // ATTR_DIV
        const highPal = cmd[1] & 3;
        const lowPal = (cmd[1] >> 2) & 3;
        const middlePal = (cmd[1] >> 4) & 3;
        const horizontal = (cmd[1] & 0x40) !== 0;
        const line = cmd[2] & 0x1f;
        for (let y = 0; y < 18; y++) {
          for (let x = 0; x < 20; x++) {
            const pos = horizontal ? y : x;
            this.attributeMap[x + 20 * y] =
              pos < line ? lowPal : pos === line ? middlePal : highPal;
          }
        }
        break;
      }
      case 0x07: { // ATTR_CHR
        let x = cmd[1];
        let y = cmd[2];
        const count = this.u16(3);
        const vertical = cmd[5] !== 0;
        if (x >= 20 || y >= 18) break;
        for (let i = 0; i < count; i++) {
          const palette = (cmd[6 + (i >> 2)] >> (((~i) & 3) << 1)) & 3;
          this.attributeMap[x + 20 * y] = palette;
          if (vertical) {
            if (++y === 18) {
              y = 0;
              if (++x === 20) break;
            }
          } else if (++x === 20) {
            x = 0;
            if (++y === 18) break;
          }
        }
        break;
      }
      case 0x08: // SOUND: internal sound effect parameters
        this.soundEffect.set(cmd.subarray(1, 5));
        break;
      case 0x09: // SOU_TRN: transfer sound code/data from screen
        this.startTransfer("sound");
        break;
      case 0x0a: { // PAL_SET
        for (let p = 0; p < 4; p++) {
          const index = cmd[1 + p * 2] + ((cmd[2 + p * 2] & 1) << 8);
          for (let i = 0; i < 4; i++) {
            this.palettes[p * 4 + i] = this.ramPalettes[index * 4 + i];
          }
        }
        for (const base of [4, 8, 12]) this.palettes[base] = this.palettes[0];
        if (cmd[9] & 0x80) this.loadAttributeFile(cmd[9] & 0x3f);
        if (cmd[9] & 0x40) this.maskMode = SGB_MASK_DISABLED;
        break;
      }
      case 0x0b: // PAL_TRN
        this.startTransfer("palettes");
        break;
      case 0x0c: // ATRC_EN
        this.attractionEnabled = cmd[1];
        break;
      case 0x0d: // TEST_EN
        this.testEnabled = cmd[1];
        break;
      case 0x0e: // ICON_EN
        this.iconEnabled = cmd[1];
        break;
      case 0x0f: { // DATA_SND: write bytes to SNES WRAM
        const address = this.u16(1);
        const length = Math.min(cmd[3], 11);
        for (let i = 0; i < length; i++) {
          this.snesWram.set(address + i, cmd[4 + i]);
        }
        break;
      }
      case 0x10: // DATA_TRN: transfer screen data to SNES WRAM
        this.startTransfer("data");
        break;
      case 0x11: { // MLT_REQ
        this.playerCount = (cmd[1] & 3) + 1;
        if (this.playerCount === 3) {
          // Hardware glitch: extra increment for the invalid
          // 3-player mode (SameSuite command_mlt_req).
          this.currentPlayer++;
        }
        this.currentPlayer &= this.playerCount - 1;
        break;
      }
      case 0x12: // JUMP: set SNES program counter
        this.jumpAddress = cmd[1] | (cmd[2] << 8) | (cmd[3] << 16);
        break;
      case 0x13: // CHR_TRN: border tile data (low/high half)
        this.startTransfer(cmd[1] & 1 ? "highTiles" : "lowTiles");
        break;
      case 0x14: // PCT_TRN: border map + palettes
        this.startTransfer("borderData");
        break;
      case 0x15: // ATTR_TRN: attribute files
        this.startTransfer("attributes");
        break;
      case 0x16: // ATTR_SET
        this.loadAttributeFile(cmd[1] & 0x3f);
        if (cmd[1] & 0x40) this.maskMode = SGB_MASK_DISABLED;
        break;
      case 0x17: // MASK_EN
        this.maskMode = cmd[1] & 3;
        break;
      case 0x18: // OBJ_TRN (prototype SNES OBJ mode)
        this.objMode = cmd[1];
        break;
      case 0x19: // PAL_PRI
        this.palettePriority = cmd[1];
        break;
      default:
        break; // undocumented commands: ignored
    }
  }

  /**
   * Called once per emulated frame with the GB shade buffer
   * (160x144, values 0-3 after BGP/OBP mapping). Drives the VRAM
   * transfer capture countdown and the freeze-mask snapshot.
   */
  onFrame(shades: Uint8Array): void {
    if (!this.present) return;
    if (this.maskMode !== SGB_MASK_FREEZE) {
      this.effectiveShades.set(shades.subarray(0, 160 * 144));
    }
    if (this.transferCountdown > 0 && --this.transferCountdown === 0) {
      this.captureTransfer(shades);
      this.transferDest = null;
    }
  }

  private captureTransfer(shades: Uint8Array): void {
    const dest = this.transferDest;
    if (!dest) return;
    const tileCount =
      dest === "borderData" ? 0x88 : dest === "attributes" ? 0xfe : 0x100;
    // Decode the screen as GB tiles: each tile row becomes a
    // plane0/plane1 byte pair, exactly as the ICD2 reads VRAM data
    // the game displayed with the standard transfer tilemap.
    const data = new Uint8Array(tileCount * 16);
    const pixelToBits = [0x0000, 0x0080, 0x8000, 0x8080];
    let out = 0;
    for (let tile = 0; tile < tileCount; tile++) {
      const tileX = (tile % 20) * 8;
      const tileY = Math.floor(tile / 20) * 8;
      for (let y = 0; y < 8; y++) {
        let word = 0;
        for (let x = 0; x < 8; x++) {
          const shade = shades[tileX + x + (tileY + y) * 160] & 3;
          word |= pixelToBits[shade] >> x;
        }
        data[out++] = word & 0xff;
        data[out++] = (word >> 8) & 0xff;
      }
    }
    switch (dest) {
      case "lowTiles":
        this.pendingBorderTiles.set(data, 0);
        this.borderTiles.set(this.pendingBorderTiles);
        break;
      case "highTiles":
        this.pendingBorderTiles.set(data, 0x1000);
        this.borderTiles.set(this.pendingBorderTiles);
        break;
      case "borderData": {
        for (let i = 0; i < 32 * 32; i++) {
          this.pendingBorderMap[i] = data[i * 2] | (data[i * 2 + 1] << 8);
        }
        for (let i = 0; i < 16 * 4; i++) {
          const o = 0x800 + i * 2;
          this.pendingBorderPalette[i] = data[o] | (data[o + 1] << 8);
        }
        this.borderMap.set(this.pendingBorderMap);
        this.borderPalette.set(this.pendingBorderPalette);
        break;
      }
      case "palettes":
        for (let i = 0; i < 4 * 512; i++) {
          this.ramPalettes[i] = data[i * 2] | (data[i * 2 + 1] << 8);
        }
        break;
      case "attributes":
        this.attributeFiles.set(data.subarray(0, this.attributeFiles.length));
        break;
      case "data":
        this.dataTransfer = data;
        break;
      case "sound":
        this.soundData = data;
        break;
    }
  }

  private borderPixel(tileX: number, tileY: number, x: number, y: number):
    { color: number; palette: number } | null {
    const tile = this.borderMap[tileX + tileY * 32];
    if (tile & 0x300) return null; // unused tile marker
    const flipX = tile & 0x4000 ? 7 - x : x;
    const flipY = tile & 0x8000 ? 7 - y : y;
    const base = (tile & 0xff) * 32 + flipY * 2;
    const bit = 1 << (7 - flipX);
    const color =
      (this.borderTiles[base] & bit ? 1 : 0) |
      (this.borderTiles[base + 1] & bit ? 2 : 0) |
      (this.borderTiles[base + 16] & bit ? 4 : 0) |
      (this.borderTiles[base + 17] & bit ? 8 : 0);
    return { color, palette: (tile >> 10) & 3 };
  }

  /**
   * Colorize the 160x144 GB frame (grayscale RGBA from the PPU,
   * shades 255/170/85/0) through the SGB palettes, attribute map,
   * mask mode and any border tiles overlapping the GB area. This is
   * the inner area upstream shootout screenshots are cropped to.
   */
  renderInner(fb: Uint8Array): Uint8Array {
    const out = new Uint8Array(160 * 144 * 4);
    const colors: Array<[number, number, number]> = [];
    for (let i = 0; i < 16; i++) colors.push(rgb15To888(this.palettes[i]));
    const borderColors: Array<[number, number, number]> = [];
    for (let i = 0; i < 64; i++) {
      borderColors.push(rgb15To888(this.borderPalette[i]));
    }
    for (let y = 0; y < 144; y++) {
      for (let x = 0; x < 160; x++) {
        const i = y * 160 + x;
        let rgb: [number, number, number];
        if (this.maskMode === SGB_MASK_BLACK) {
          rgb = [0, 0, 0];
        } else if (this.maskMode === SGB_MASK_COLOR0) {
          rgb = colors[0];
        } else {
          const shade =
            this.maskMode === SGB_MASK_FREEZE
              ? this.effectiveShades[i] & 3
              : fb[i * 4] === 0xff
                ? 0
                : fb[i * 4] === 0xaa
                  ? 1
                  : fb[i * 4] === 0x55
                    ? 2
                    : 3;
          const palette = this.attributeMap[(x >> 3) + (y >> 3) * 20] & 3;
          rgb = colors[palette * 4 + shade];
        }
        // Border tiles overlapping the GB area draw over it when
        // their colour is non-transparent.
        const bp = this.borderPixel(6 + (x >> 3), 5 + (y >> 3), x & 7, y & 7);
        if (bp && bp.color !== 0) {
          rgb = borderColors[bp.palette * 16 + bp.color];
        }
        out[i * 4] = rgb[0];
        out[i * 4 + 1] = rgb[1];
        out[i * 4 + 2] = rgb[2];
        out[i * 4 + 3] = 0xff;
      }
    }
    return out;
  }

  /** Full 256x224 SGB frame: border around the colorized GB area. */
  renderBorder(fb: Uint8Array): Uint8Array {
    const out = new Uint8Array(256 * 224 * 4);
    const inner = this.renderInner(fb);
    const color0 = rgb15To888(this.palettes[0]);
    const borderColors: Array<[number, number, number]> = [];
    for (let i = 0; i < 64; i++) {
      borderColors.push(rgb15To888(this.borderPalette[i]));
    }
    for (let y = 0; y < 224; y++) {
      for (let x = 0; x < 256; x++) {
        const i = y * 256 + x;
        const inGb = x >= 48 && x < 208 && y >= 40 && y < 184;
        let rgb: [number, number, number];
        if (inGb) {
          const j = ((y - 40) * 160 + (x - 48)) * 4;
          rgb = [inner[j], inner[j + 1], inner[j + 2]];
        } else {
          const bp = this.borderPixel(x >> 3, y >> 3, x & 7, y & 7);
          rgb =
            bp && bp.color !== 0
              ? borderColors[bp.palette * 16 + bp.color]
              : color0;
        }
        out[i * 4] = rgb[0];
        out[i * 4 + 1] = rgb[1];
        out[i * 4 + 2] = rgb[2];
        out[i * 4 + 3] = 0xff;
      }
    }
    return out;
  }

  serialize(): unknown {
    return {
      commandsEnabled: this.commandsEnabled,
      playerCount: this.playerCount,
      currentPlayer: this.currentPlayer,
      maskMode: this.maskMode,
      palettes: Array.from(this.palettes),
      ramPalettes: Array.from(this.ramPalettes),
      attributeMap: Array.from(this.attributeMap),
      attributeFiles: Array.from(this.attributeFiles),
      borderTiles: Array.from(this.borderTiles),
      borderMap: Array.from(this.borderMap),
      borderPalette: Array.from(this.borderPalette),
      writeIndex: this.writeIndex,
      command: Array.from(this.command),
      readyForWrite: this.readyForWrite,
      readyForStop: this.readyForStop,
      oldSel: this.oldSel,
      transferCountdown: this.transferCountdown,
      transferDest: this.transferDest,
      effectiveShades: Array.from(this.effectiveShades),
    };
  }

  deserialize(s: any): void {
    if (!s) return;
    this.commandsEnabled = !!s.commandsEnabled;
    this.playerCount = s.playerCount ?? 1;
    this.currentPlayer = s.currentPlayer ?? 0;
    this.maskMode = s.maskMode ?? 0;
    if (s.palettes) this.palettes.set(s.palettes);
    if (s.ramPalettes) this.ramPalettes.set(s.ramPalettes);
    if (s.attributeMap) this.attributeMap.set(s.attributeMap);
    if (s.attributeFiles) this.attributeFiles.set(s.attributeFiles);
    if (s.borderTiles) this.borderTiles.set(s.borderTiles);
    if (s.borderMap) this.borderMap.set(s.borderMap);
    if (s.borderPalette) this.borderPalette.set(s.borderPalette);
    this.pendingBorderTiles.set(this.borderTiles);
    this.pendingBorderMap.set(this.borderMap);
    this.pendingBorderPalette.set(this.borderPalette);
    this.writeIndex = s.writeIndex ?? 0;
    if (s.command) this.command.set(s.command);
    this.readyForWrite = !!s.readyForWrite;
    this.readyForStop = !!s.readyForStop;
    this.oldSel = s.oldSel ?? 3;
    this.transferCountdown = s.transferCountdown ?? 0;
    this.transferDest = s.transferDest ?? null;
    if (s.effectiveShades) this.effectiveShades.set(s.effectiveShades);
  }
}
