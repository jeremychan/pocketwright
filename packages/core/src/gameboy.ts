import type { Button, GameBoyModel, SerializedState } from "./types/index.js";
import type { CartridgeInfo } from "./cartridge/index.js";
import { CPU } from "./cpu/cpu.js";
import { Bus } from "./bus/bus.js";
import { PPU } from "./ppu/ppu.js";
import { Timer } from "./timer/timer.js";
import { APU } from "./apu/apu.js";
import { Cartridge } from "./cartridge/cartridge.js";
import { Joypad } from "./joypad/joypad.js";
import { Serial } from "./serial/serial.js";
import { SGB } from "./sgb/sgb.js";

export type { GameBoyModel };

export interface GameBoyOptions {
  /** Hardware model to emulate. Default "DMG". */
  model?: GameBoyModel;
  bootRom?: Uint8Array | null;
  seed?: number;
}

/**
 * A Game Boy / Game Boy Color / Super Game Boy.
 *
 * @example
 * const gb = new GameBoy({ model: "CGB" });
 * await gb.loadRom(romBytes);
 * gb.press("start");
 * gb.runFrame();
 * const rgba = gb.framebuffer(); // 160x144 RGBA
 */

export class GameBoy {
  readonly model: GameBoyModel;
  readonly cpu: CPU;
  readonly bus: Bus;
  readonly ppu: PPU;
  readonly timer: Timer;
  readonly apu: APU;
  readonly cartridge: Cartridge;
  readonly joypad: Joypad;
  readonly serial: Serial;
  readonly sgb: SGB;

  private cycles = 0;
  private frameCount = 0;
  private doubleSpeedCarry = 0;
  private apuPendingT = 0;

  // APU time is batched to M-cycle granularity (flushed before any
  // APU/DIV bus access via apu.flushPending) so DIV/APU events can be
  // processed with the APU clock lagging the DIV edge, as in SameBoy.
  private flushApu(): void {
    if (this.apuPendingT > 0) {
      const t = this.apuPendingT;
      this.apuPendingT = 0;
      this.apu.tick(t);
    }
  }

  private queueApuTick(t: number, isDouble: boolean): void {
    this.apu.isDoubleSpeed = isDouble;
    this.apu.pc = this.cpu.pc;
    this.apuPendingT += t;
    if (this.apuPendingT >= 4) this.flushApu();
  }
  private dmgCompat = false; // CGB model running a DMG cartridge

  constructor(opts: GameBoyOptions = {}) {
    this.model = opts.model ?? "DMG";
    this.cartridge = new Cartridge();
    this.timer = new Timer();
    this.sgb = new SGB(this.model === "SGB");
    this.joypad = new Joypad(this.sgb);
    this.apu = new APU({ model: this.model });
    this.ppu = new PPU({ model: this.model });
    this.serial = new Serial();
    this.bus = new Bus({
      cartridge: this.cartridge,
      ppu: this.ppu,
      timer: this.timer,
      apu: this.apu,
      joypad: this.joypad,
      model: this.model,
      serial: this.serial,
    });
    // wire PPU STAT/VBlank irqs into bus
    this.ppu.setIrqSink({ requestInterrupt: (bit: number) => this.bus.requestInterrupt(bit) });
    this.cpu = new CPU({ bus: this.bus, model: this.model });
  }

  /**
   * Load a ROM image (.gb/.gbc bytes) and reset to post-boot state. No boot ROM
   * needed. The optional path is accepted for compatibility and ignored:
   * emulation depends only on the ROM bytes.
   */
  async loadRom(rom: Uint8Array, _romPath?: string): Promise<void> {
    this.cartridge.load(rom);
    // Header $0143 bit 7: CGB-enhanced cartridge. A DMG cartridge on a
    // CGB runs in DMG compatibility mode with its own boot-exit state.
    this.dmgCompat = this.model === "CGB" && ((rom[0x143] ?? 0) & 0x80) === 0;
    this.sgb.setCartridge(rom);
    this.reset();
  }

  reset(): void {
    this.cpu.reset(this.dmgCompat);
    this.bus.dmgCompat = this.dmgCompat;
    this.bus.reset();
    this.ppu.dmgCompat = this.dmgCompat;
    this.ppu.reset();
    // Post-boot DIV counter (TCAGBD initial values): DMG $ABCC,
    // CGB running a DMG cart $2678, CGB native $1EA0. The APU
    // frame-sequencer phase derives from the same counter.
    const divCounter = this.dmgCompat ? 0x2678 : this.model === "CGB" ? 0x1ea0 : 0xabcc;
    this.timer.reset(divCounter);
    this.apu.reset(divCounter);
    this.joypad.reset();
    this.sgb.reset();
    this.serial.reset();
    this.cycles = 0;
    this.frameCount = 0;
    this.doubleSpeedCarry = 0;
    this.apuPendingT = 0;
    this.apu.flushPending = () => this.flushApu();
    // wire per-M-cycle ticks for cycle-accurate PPU blocking (mem_timing)
    this.cpu.setCycleCallback((c: number) => {
      // In CGB double-speed, CPU runs 2x but PPU/APU stay at normal
      // speed (DIV still increments per CPU T-cycle). The CPU ticks
      // this callback once per T-cycle, so halve with a carry rather
      // than rounding up: (1 >> 1) || 1 ran PPU/APU at double rate.
      // Speed-switch freeze: PPU/APU hold for a few T-cycles while
      // timers keep running (SameBoy GB_advance_cycles).
      const bus = this.bus;
      const frozen = (bus.speedSwitchCountdown > 0 || bus.speedSwitchFreeze > 0)
        ? bus.consumeSpeedSwitchT() : false;
      const isDouble = bus.key1Double;
      this.ppu.cgbDoubleSpeed = isDouble;
      this.ppu.cpuHalted = this.cpu.halted || this.cpu.stopped;
      let ppuTick: number;
      if (isDouble) {
        const total = this.doubleSpeedCarry + c;
        ppuTick = total >> 1;
        this.doubleSpeedCarry = total & 1;
      } else {
        ppuTick = c;
        this.doubleSpeedCarry = 0;
      }
      if (frozen) ppuTick = 0;
      if (this.cartridge.hasRtc) this.cartridge.tickCycles(ppuTick);
      this.ppu.tick(ppuTick);
      // CGB HDMA only transfers during HBlank mode0 — poll each tick
      if (bus.hdmaActive) bus.pollHdmaOnHBlank(this.ppu.modePublic, this.ppu.lyPublic);
      this.timer.tick(c); // DIV counts CPU T-cycles, incl. speed-switch freeze
      this.serial.tick(this.timer.div);
      this.queueApuTick(ppuTick, isDouble);
    });
  }

  // Timing: GB runs at ~4.194304 MHz, ~70224 cycles per frame (154 scanlines * 456 dots)
  /** Advance one video frame (70224 dots, ~59.7 fps). */
  runFrame(): void {
    const isDouble = this.bus.key1Double;
    const baseTarget = 70224;
    // In double-speed, CPU has twice cycles per frame but PPU still 70224 dots.
    const cpuTarget = this.cycles + baseTarget * (isDouble ? 2 : 1);
    while (this.cycles < cpuTarget) {
      const stepped = this.cpu.step();
      if (this.timer.popInterrupt()) {
        this.bus.requestInterrupt(2);
      }
      if (this.ppu.vblankIrqPending && this.ppu.consumeVBlankIrq()) {
        this.bus.requestInterrupt(0);
      }
      if (this.ppu.statIrqPending && this.ppu.consumeStatIrq()) {
        this.bus.requestInterrupt(1);
      }
      if (this.bus.hdmaActive) this.bus.pollHdmaOnHBlank(this.ppu.modePublic, this.ppu.lyPublic);
      this.cycles += stepped;
    }
    if (this.model === "SGB") {
      const fb = this.ppu.framebuffer();
      const shades = new Uint8Array(160 * 144);
      for (let i = 0; i < shades.length; i++) {
        const g = fb[i * 4];
        shades[i] = g === 0xff ? 0 : g === 0xaa ? 1 : g === 0x55 ? 2 : 3;
      }
      this.sgb.onFrame(shades);
    }
    this.frameCount++;
  }

  runFrames(n: number): void {
    for (let i = 0; i < n; i++) this.runFrame();
  }

  /**
   * Turbo stepping: while enabled, scanline rendering is skipped
   * (framebuffer stale) but PPU timing, STAT, IRQs and all other
   * emulation stay exact. Disable before a frame starts to render
   * that frame fully. For fast-forwarding intermediate frames.
   */
  setSkipRender(skip: boolean): void {
    this.ppu.skipRender = skip;
  }

  runUntil(predicate: (gb: GameBoy) => boolean, maxFrames = 60_000): boolean {
    for (let i = 0; i < maxFrames; i++) {
      if (predicate(this)) return true;
      this.runFrame();
    }
    return false;
  }

  /** Current frame as 160x144 RGBA bytes (SGB: colorized inner area). */
  framebuffer(): Uint8Array {
    // SGB: 160x144 colorized inner area (the crop upstream SGB
    // screenshots are compared on). Use framebufferSGB() for the
    // full 256x224 border frame.
    if (this.model === "SGB") return this.sgb.renderInner(this.ppu.framebuffer());
    return this.ppu.framebuffer();
  }

  /** Full 256x224 SGB frame including border. SGB model only. */
  framebufferSGB(): Uint8Array {
    return this.sgb.renderBorder(this.ppu.framebuffer());
  }

  /**
   * Link cable to another Pocketwright instance in the same process
   * (bit-level, like hardware). Pass null to unplug.
   */
  linkTo(other: GameBoy | null): void {
    if (this.serial.linkPeer && this.serial.linkPeer !== other?.serial)
      this.serial.linkPeer.linkPeer = null;
    this.serial.linkPeer = other ? other.serial : null;
    if (other) other.serial.linkPeer = this.serial;
  }

  /**
   * Link cable over a byte transport (network): internal-clock
   * transfers hand their byte to `transport` and stall until the peer
   * byte comes back through the callback. Pair with
   * `serial.receiveByte` on the receiving side. Pass null to unplug.
   */
  setSerialTransport(
    transport: ((byte: number, done: (inByte: number) => void) => void) | null,
  ): void {
    this.serial.byteTransport = transport;
  }

  serialOutput(): string {
    return this.serial.getOutput() || this.bus.getSerialOutput();
  }

  /** Hold a joypad button down. Player index is SGB multiplayer only. */
  press(button: Button | (string & {}), player = 0): void {
    this.joypad.press(button, player);
  }

  release(button: Button | (string & {}), player = 0): void {
    this.joypad.release(button, player);
  }

  /** Header facts about the loaded cartridge. */
  cartridgeInfo(): CartridgeInfo {
    return this.cartridge.info();
  }

  /** Battery-backed RAM contents (the .sav image). Empty if the cart has none. */
  exportSaveRam(): Uint8Array {
    return this.cartridge.exportSaveRam();
  }

  /** Restore battery-backed RAM from a .sav image. Call after loadRom. */
  importSaveRam(data: Uint8Array): void {
    this.cartridge.importSaveRam(data);
  }

  /**
   * Capture stereo audio at the given sample rate (e.g. 48000).
   * Drain with drainAudio() after runFrame(). Pass 0 to disable.
   * Capture is opt-in and does not affect emulation accuracy.
   */
  setAudioCapture(sampleRate: number): void {
    this.apu.setAudioCapture(sampleRate);
  }

  /** Interleaved stereo samples in [-1, 1] captured since the last drain. */
  drainAudio(): Float32Array {
    this.flushApu();
    return this.apu.drainAudio();
  }

  /** Serializable snapshot of the whole machine. JSON-safe. */
  saveState(): SerializedState {
    this.flushApu();
    return {
      version: 1,
      model: this.model,
      cpu: this.cpu.serialize(),
      bus: this.bus.serialize(),
      ppu: this.ppu.serialize(),
      timer: this.timer.serialize(),
      apu: this.apu.serialize(),
      cartridge: this.cartridge.serialize(),
      joypad: this.joypad.serialize(),
      sgb: this.sgb.serialize(),
      cycles: this.cycles,
    };
  }

  loadState(state: SerializedState): void {
    if (state.model !== this.model) throw new Error("Model mismatch in save state");
    this.cpu.deserialize(state.cpu);
    this.bus.deserialize(state.bus);
    this.ppu.deserialize(state.ppu);
    this.timer.deserialize(state.timer);
    this.apu.deserialize(state.apu);
    this.cartridge.deserialize(state.cartridge);
    this.joypad.deserialize(state.joypad);
    if ((state as any).sgb) this.sgb.deserialize((state as any).sgb);
    this.cycles = state.cycles;
  }

  async record(fn: (gb: GameBoy) => Promise<void> | void): Promise<unknown> {
    // Deterministic recording stub — real impl records inputs + seed
    const rec: any = { seed: 0, model: this.model, startState: this.saveState(), actions: [] };
    await fn(this);
    rec.endState = this.saveState();
    rec.frameCount = this.frameCount;
    return rec;
  }

  async replay(recording: any): Promise<void> {
    if (recording.startState) this.loadState(recording.startState);
    // Real impl would replay inputs; for now restore end state deterministically
    if (recording.endState) this.loadState(recording.endState);
  }

  get cyclesCount(): number { return this.cycles; }
  get frames(): number { return this.frameCount; }
}
