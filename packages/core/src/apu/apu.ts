/**
 * Pocketwright APU — cycle-level model ported from SameBoy's Core/apu.c
 * (Copyright (c) 2015-2026 Lior Halphon, Expat License; full notice in
 * THIRD_PARTY_NOTICES.md), adapted to Pocketwright's per-T-cycle tick and
 * register interface. Audio rendering (band-limited mixing, DAC discharge)
 * is omitted; per-channel digital samples[] are kept because PCM12/PCM34
 * expose them. Model mapping: "CGB" uses the CGB-E branches, "DMG" the
 * pre-CGB branches. APU internal time unit is 2MHz (1 unit = 2 T-cycles),
 * as in SameBoy; the frame sequencer is driven by DIV bit 12 (bit 13 in
 * double speed) falling edges, tracked as a phase counter that DIV writes
 * reset, mirroring GB_set_internal_div_counter.
 */

const DUTIES = [
  0, 0, 0, 0, 0, 0, 0, 1,
  1, 0, 0, 0, 0, 0, 0, 1,
  1, 0, 0, 0, 0, 1, 1, 1,
  0, 1, 1, 1, 1, 1, 1, 0,
];

const READ_MASKS = [
  0x80, 0x3f, 0x00, 0xff, 0xbf,
  0xff, 0x3f, 0x00, 0xff, 0xbf,
  0x7f, 0xff, 0x9f, 0xff, 0xbf,
  0xff, 0xff, 0x00, 0x00, 0xbf,
  0x00, 0x00, 0x70,
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
];

// Register offsets from FF10.
const NR10 = 0x00, NR11 = 0x01, NR12 = 0x02, NR13 = 0x03, NR14 = 0x04;
const NR21 = 0x06, NR22 = 0x07, NR23 = 0x08, NR24 = 0x09;
const NR30 = 0x0a, NR31 = 0x0b, NR32 = 0x0c, NR33 = 0x0d, NR34 = 0x0e;
const NR41 = 0x10, NR42 = 0x11, NR43 = 0x12, NR44 = 0x13;
const NR50 = 0x14, NR51 = 0x15, NR52 = 0x16;
const WAV = 0x20;

interface EnvelopeClock { locked: boolean; clock: boolean; shouldLock: boolean; }

interface SquareChannel {
  pulseLength: number;
  currentVolume: number;
  volumeCountdown: number;
  currentSampleIndex: number;
  sampleSurpressed: boolean;
  sampleCountdown: number;
  sampleLength: number;
  lengthEnabled: boolean;
  envelopeClock: EnvelopeClock;
  delay: number;
  didTick: boolean;
  justReloaded: boolean;
}

interface WaveChannel {
  enable: boolean;
  pulseLength: number;
  shift: number;
  sampleLength: number;
  lengthEnabled: boolean;
  sampleCountdown: number;
  currentSampleIndex: number;
  currentSampleByte: number;
  waveFormJustRead: boolean;
  pulsed: boolean;
  buggedReadCountdown: number;
}

interface NoiseChannel {
  pulseLength: number;
  currentVolume: number;
  volumeCountdown: number;
  lfsr: number;
  narrow: boolean;
  counterCountdown: number;
  counter: number;
  lengthEnabled: boolean;
  alignment: number;
  currentLfsrSample: boolean;
  didStepCounter: boolean;
  countdownReloaded: boolean;
  dmgDelayedStart: number;
  envelopeClock: EnvelopeClock;
}

const newEnvelopeClock = (): EnvelopeClock => ({ locked: false, clock: false, shouldLock: false });
const newSquare = (): SquareChannel => ({
  pulseLength: 0, currentVolume: 0, volumeCountdown: 0, currentSampleIndex: 0,
  sampleSurpressed: false, sampleCountdown: 0, sampleLength: 0, lengthEnabled: false,
  envelopeClock: newEnvelopeClock(), delay: 0, didTick: false, justReloaded: false,
});
const newWave = (): WaveChannel => ({
  enable: false, pulseLength: 0, shift: 0, sampleLength: 0, lengthEnabled: false,
  sampleCountdown: 0, currentSampleIndex: 0, currentSampleByte: 0,
  waveFormJustRead: false, pulsed: false, buggedReadCountdown: 0,
});
const newNoise = (): NoiseChannel => ({
  pulseLength: 0, currentVolume: 0, volumeCountdown: 0, lfsr: 0, narrow: false,
  counterCountdown: 0, counter: 0, lengthEnabled: false, alignment: 0,
  currentLfsrSample: false, didStepCounter: false, countdownReloaded: false,
  dmgDelayedStart: 0, envelopeClock: newEnvelopeClock(),
});

export class APU {
  /** Set by GameBoy: run batched APU time before a register access. */
  flushPending?: () => void;
  private model: string;
  private isCgb: boolean;
  regs = new Uint8Array(0x30);
  waveRam: Uint8Array;

  // Set by GameBoy each tick batch; also updated on speed switch.
  isDoubleSpeed = false;
  // Best-effort CPU pc, used only by the NR30-disable sample-byte quirk.
  pc = 0x0100;
  duringDivWrite = false;

  private globalEnable = false;
  // Opt-in audio capture for frontends. Off by default; when off the
  // tick path is untouched, so accuracy runs pay nothing.
  private captureRate = 0; // samples/sec, 0 = disabled
  private captureCarry = 0; // T-cycles toward next output sample
  private captureBuf: number[] = [];
  private samples = [0, 0, 0, 0];
  private isActive = [false, false, false, false];
  private divDivider = 0;
  private lfDiv = 0;
  private squareSweepCountdown = 0;
  private squareSweepCalculateCountdown = 0;
  private squareSweepCalculateCountdownReloadTimer = 0;
  private sweepLengthAddend = 0;
  private shadowSweepSampleLength = 0;
  private unshiftedSweep = false;
  private squareSweepInstantCalculationDone = false;
  private channel1RestartHold = 0;
  private channel1CompletedAddend = 0;
  private square: SquareChannel[] = [newSquare(), newSquare()];
  private wave: WaveChannel = newWave();
  private noise: NoiseChannel = newNoise();
  private skipDivEvent = 0; // 0 inactive, 1 skip, 2 skipped
  private pendingEnvelopeTick = false;
  private pendingEnvelopeIn = 0; // 2MHz units until delayed envelope tick
  private noiseCounterActive = false;
  private noiseBackgroundCounterActive = false;
  private lfsrSteppedInNarrow = false;
  private lfsrBit7BeforeStep = false;
  private noiseStartedWithDacDisabled = false;
  private noiseFeedbackLatch = false;
  private squareClockActive = [false, false];
  private squareDutyOutput = [false, false];

  // DIV phase within the 8192 T-cycle frame-sequencer period. Rising
  // edge (secondary event) at phase 4096, falling edge (div event) at
  // wrap. Post-boot DIV=$ABCC -> phase $BCC. Events are processed
  // with the APU clock 2 units (4T) behind the edge; see tick().
  private divPhase = 0xabcc & 0x1fff;
  private halfPhase = 0; // 0/1 T-cycle carry toward the next 2MHz unit

  constructor(opts: { model: string }) {
    this.model = opts.model;
    this.isCgb = opts.model === "CGB";
    this.waveRam = this.regs.subarray(WAV, WAV + 0x10);
  }

  /** GB_apu_init: memset state, lf_div=1, wave shift=4, skip-div glitch. */
  private apuInit(): void {
    this.samples = [0, 0, 0, 0];
    this.isActive = [false, false, false, false];
    this.divDivider = 0;
    this.lfDiv = 1;
    this.squareSweepCountdown = 0;
    this.squareSweepCalculateCountdown = 0;
    this.squareSweepCalculateCountdownReloadTimer = 0;
    this.sweepLengthAddend = 0;
    this.shadowSweepSampleLength = 0;
    this.unshiftedSweep = false;
    this.squareSweepInstantCalculationDone = false;
    this.channel1RestartHold = 0;
    this.channel1CompletedAddend = 0;
    this.square = [newSquare(), newSquare()];
    this.wave = newWave();
    this.noise = newNoise();
    this.skipDivEvent = 0;
    this.pendingEnvelopeTick = false;
    this.pendingEnvelopeIn = 0;
    this.noiseCounterActive = false;
    this.noiseBackgroundCounterActive = false;
    this.lfsrSteppedInNarrow = false;
    this.lfsrBit7BeforeStep = false;
    this.noiseStartedWithDacDisabled = false;
    this.noiseFeedbackLatch = false;
    this.squareClockActive = [false, false];
    this.squareDutyOutput = [false, false];
    this.wave.shift = 4;
    // APU glitch: turning on while DIV bit 12 (13 double) is high skips
    // the first DIV/APU event and starts div_divider at 1.
    if (this.divPhase >= 4096) {
      this.skipDivEvent = 1;
      this.divDivider = 1;
    }
    // SameBoy stores -1 in a uint16_t: 0xFFFF. The CGB trigger
    // sample-index increment condition reads it unsigned, so keep
    // the wrapped value rather than -1.
    this.square[0].sampleCountdown = 0xffff;
    this.square[1].sampleCountdown = 0xffff;
  }

  reset(divCounter = 0xabcc): void {
    this.regs.fill(0);
    this.divPhase = divCounter & 0x1fff;
    this.halfPhase = 0;
    this.isDoubleSpeed = false;
    this.duringDivWrite = false;
    this.apuInit();
    this.globalEnable = true;
    // Post-boot APU state (boot ROM ding): NR11 duty 2, NR12=$F3,
    // NR50=$77, NR51=$F3, NR52 reads $F1 (ch1 still sounding).
    this.regs[NR11] = 0x80;
    this.regs[NR12] = 0xf3;
    this.regs[NR50] = 0x77;
    this.regs[NR51] = 0xf3;
    this.isActive[0] = true;
    this.squareClockActive[0] = true;
    this.square[0].currentVolume = 15;
    this.square[0].volumeCountdown = 3;
    this.square[0].sampleCountdown = (0 ^ 0x7ff) * 2 + 1;
  }

  private dacEnabled(index: number): boolean {
    switch (index) {
      case 0: return (this.regs[NR12] & 0xf8) !== 0;
      case 1: return (this.regs[NR22] & 0xf8) !== 0;
      case 2: return this.wave.enable;
      default: return (this.regs[NR42] & 0xf8) !== 0;
    }
  }

  private updateSample(index: number, value: number): void {
    if (value === 0 && this.samples[index] === 0) return;
    if (this.dacEnabled(index)) this.samples[index] = value;
  }

  private updateSquareSample(index: number): void {
    const ch = this.square[index];
    if (ch.sampleSurpressed) return;
    const duty = this.regs[index === 0 ? NR11 : NR21] >> 6;
    const output = !this.isCgb
      ? this.squareDutyOutput[index]
      : DUTIES[ch.currentSampleIndex + duty * 8] !== 0;
    this.updateSample(index, output ? ch.currentVolume : 0);
  }

  private updateWaveSample(): void {
    const w = this.wave;
    const nibble = (w.currentSampleIndex & 1)
      ? (w.currentSampleByte & 0xf)
      : (w.currentSampleByte >> 4);
    this.updateSample(2, nibble >> w.shift);
  }

  private setEnvelopeClock(clock: EnvelopeClock, value: boolean, direction: boolean, volume: number): void {
    if (clock.clock === value) return;
    if (value) {
      clock.clock = true;
      clock.shouldLock = (volume === 0xf && direction) || (volume === 0x0 && !direction);
    } else {
      clock.clock = false;
      clock.locked = clock.locked || clock.shouldLock;
    }
  }

  /** _nrx2_glitch: volume/countdown passed via holder object. */
  private nrx2GlitchStep(h: { volume: number; countdown: number }, value: number, oldValue: number, lock: EnvelopeClock): void {
    if (lock.clock) h.countdown = value & 7;
    let shouldTick = (value & 7) !== 0 && !(oldValue & 7) && !lock.locked;
    const shouldInvert = ((value & 8) ^ (oldValue & 8)) !== 0;
    if ((value & 0xf) === 8 && (oldValue & 0xf) === 8 && !lock.locked) shouldTick = true;
    if (shouldInvert) {
      if (value & 8) {
        if (!(oldValue & 7) && !lock.locked) h.volume ^= 0xf;
        else h.volume = (0xe - h.volume) & 0xf;
        shouldTick = false;
      } else {
        h.volume = (0x10 - h.volume) & 0xf;
      }
    }
    if (shouldTick) {
      h.volume = (h.volume + ((value & 8) ? 1 : -1)) & 0xf;
    } else if (!(value & 7) && lock.clock) {
      this.setEnvelopeClock(lock, false, false, 0);
    }
  }

  private nrx2Glitch(h: { volume: number; countdown: number }, value: number, oldValue: number, lock: EnvelopeClock): void {
    if (!this.isCgb) {
      this.nrx2GlitchStep(h, 0xff, oldValue, lock);
      this.nrx2GlitchStep(h, value, 0xff, lock);
    } else {
      this.nrx2GlitchStep(h, value, oldValue, lock);
    }
  }

  private tickSquareEnvelope(index: number): void {
    const ch = this.square[index];
    this.setEnvelopeClock(ch.envelopeClock, false, false, 0);
    if (ch.envelopeClock.locked) return;
    const nrx2 = this.regs[index === 0 ? NR12 : NR22];
    if (!(nrx2 & 7)) return;
    ch.currentVolume += (nrx2 & 8) ? 1 : -1;
    if (this.isActive[index]) this.updateSquareSample(index);
  }

  private tickNoiseEnvelope(): void {
    const n = this.noise;
    this.setEnvelopeClock(n.envelopeClock, false, false, 0);
    if (n.envelopeClock.locked) return;
    const nr42 = this.regs[NR42];
    if (!(nr42 & 7)) return;
    n.currentVolume += (nr42 & 8) ? 1 : -1;
    if (this.isActive[3]) {
      this.updateSample(3, n.currentLfsrSample ? n.currentVolume : 0);
    }
  }

  private sweepCalculationDone(): void {
    if (this.channel1RestartHold === 0) {
      this.shadowSweepSampleLength = this.square[0].sampleLength;
    }
    if (this.regs[NR10] & 8) this.sweepLengthAddend ^= 0x7ff;
    if (this.shadowSweepSampleLength + this.sweepLengthAddend > 0x7ff && !(this.regs[NR10] & 8)) {
      this.isActive[0] = false;
      this.updateSample(0, 0);
    }
    this.channel1CompletedAddend = this.sweepLengthAddend;
  }

  private triggerSweepCalculation(): void {
    const nr10 = this.regs[NR10];
    if ((nr10 & 0x70) && this.squareSweepCountdown === 7) {
      if (nr10 & 0x07) {
        this.square[0].sampleLength =
          (this.sweepLengthAddend + this.shadowSweepSampleLength + ((nr10 & 0x8) ? 1 : 0)) & 0x7ff;
      }
      if (this.channel1RestartHold === 0) {
        this.sweepLengthAddend = this.square[0].sampleLength >> (nr10 & 7);
      }
      this.squareSweepCalculateCountdown = nr10 & 0x7;
      // Hack because DIV write timing is inaccurate (SameBoy).
      this.squareSweepCalculateCountdownReloadTimer = 1 + this.lfDiv;
      if (!this.isDoubleSpeed && this.duringDivWrite) {
        this.squareSweepCalculateCountdownReloadTimer = 1;
      }
      this.unshiftedSweep = !(nr10 & 0x7);
      this.squareSweepCountdown = ((nr10 >> 4) & 7) ^ 7;
      if (this.squareSweepCalculateCountdown === 0) {
        this.squareSweepInstantCalculationDone = true;
      }
    }
  }

  private delayedEnvelopeTick(): void {
    this.pendingEnvelopeTick = false;
    if (!this.globalEnable) return;
    for (let i = 0; i < 2; i++) {
      if (this.square[i].envelopeClock.clock) this.tickSquareEnvelope(i);
    }
    if (this.noise.envelopeClock.clock) this.tickNoiseEnvelope();
  }

  /** GB_apu_div_event: DIV bit 12/13 falling edge. */
  divEvent(): void {
    if (!this.globalEnable) return;
    if (this.skipDivEvent === 1) {
      this.skipDivEvent = 2;
      return;
    }
    if (this.skipDivEvent === 2) {
      this.skipDivEvent = 0;
    } else {
      this.divDivider = (this.divDivider + 1) & 0xff;
    }
    if ((this.divDivider & 7) === 7) {
      for (let i = 0; i < 2; i++) {
        if (!this.square[i].envelopeClock.clock) {
          this.square[i].volumeCountdown = (this.square[i].volumeCountdown - 1) & 7;
        }
      }
      if (!this.noise.envelopeClock.clock) {
        this.noise.volumeCountdown = (this.noise.volumeCountdown - 1) & 7;
      }
    }
    if (this.isCgb && this.isDoubleSpeed) {
      // CGB D/E: envelope tick is delayed (processed ~1 2MHz unit later).
      this.pendingEnvelopeTick = true;
      this.pendingEnvelopeIn = 1;
    } else {
      for (let i = 0; i < 2; i++) {
        if (this.square[i].envelopeClock.clock) this.tickSquareEnvelope(i);
      }
      if (this.noise.envelopeClock.clock) this.tickNoiseEnvelope();
    }
    if ((this.divDivider & 1) === 1) {
      for (let i = 0; i < 2; i++) {
        const ch = this.square[i];
        if (ch.lengthEnabled && ch.pulseLength) {
          if (--ch.pulseLength === 0) {
            this.isActive[i] = false;
            this.updateSample(i, 0);
          }
        }
      }
      const w = this.wave;
      if (w.lengthEnabled && w.pulseLength) {
        if (--w.pulseLength === 0) {
          this.isActive[2] = false;
          this.updateSample(2, 0);
        }
      }
      const n = this.noise;
      if (n.lengthEnabled && n.pulseLength) {
        if (--n.pulseLength === 0) {
          this.isActive[3] = false;
          this.updateSample(3, 0);
        }
      }
    }
    if ((this.divDivider & 3) === 3) {
      this.squareSweepCountdown = (this.squareSweepCountdown + 1) & 7;
      this.triggerSweepCalculation();
    }
  }

  /** GB_apu_div_secondary_event: DIV bit 12/13 rising edge. */
  private divSecondaryEvent(): void {
    if (!this.globalEnable) return;
    for (let i = 0; i < 2; i++) {
      const nrx2 = this.regs[i === 0 ? NR12 : NR22];
      const ch = this.square[i];
      if (this.isActive[i] && ch.volumeCountdown === 0) {
        ch.volumeCountdown = nrx2 & 7;
        this.setEnvelopeClock(ch.envelopeClock, ch.volumeCountdown !== 0, (nrx2 & 8) !== 0, ch.currentVolume);
      }
    }
    const n = this.noise;
    if (this.isActive[3] && n.volumeCountdown === 0) {
      n.volumeCountdown = this.regs[NR42] & 7;
      this.setEnvelopeClock(n.envelopeClock, n.volumeCountdown !== 0, (this.regs[NR42] & 8) !== 0, n.currentVolume);
    }
  }

  /**
   * DIV write (or STOP/speed-switch DIV reset): falling edge of the APU
   * bit triggers a div event; phase resets to 0.
   */
  divWrite(oldDiv: number, wasDoubleSpeed: boolean): void {
    const bit = wasDoubleSpeed ? 13 : 12;
    this.duringDivWrite = true;
    if ((oldDiv >> bit) & 1) this.divEvent();
    this.duringDivWrite = false;
    this.divPhase = 0;
  }

  private updateLfsr(): void {
    const n = this.noise;
    n.currentLfsrSample = (n.lfsr & 1) !== 0;
    if (this.isActive[3]) {
      this.updateSample(3, n.currentLfsrSample ? n.currentVolume : 0);
    }
  }

  private lfsrFeedback(): boolean {
    const n = this.noise;
    return ((n.lfsr ^ (n.lfsr >> 1) ^ 1) & 1) !== 0;
  }

  private shiftLfsrWithFeedback(newHighBit: boolean): void {
    const n = this.noise;
    this.lfsrBit7BeforeStep = (n.lfsr & 0x80) !== 0;
    const highBitMask = n.narrow ? 0x4040 : 0x4000;
    n.lfsr >>= 1;
    if (newHighBit) n.lfsr |= highBitMask;
    else n.lfsr &= ~highBitMask;
    this.updateLfsr();
    this.lfsrSteppedInNarrow = n.narrow;
  }

  private stepLfsr(): void {
    this.shiftLfsrWithFeedback(this.lfsrFeedback());
  }

  private clockLfsr(): void {
    this.shiftLfsrWithFeedback(!this.isCgb ? this.noiseFeedbackLatch : this.lfsrFeedback());
  }

  private readWaveSampleBus(): number {
    if (!this.isCgb && !this.isActive[2] && this.wave.enable && this.wave.pulsed) return 0xff;
    return this.regs[WAV + (this.pc & 0xf)];
  }

  /** GB_apu_run core: advance `units` 2MHz ticks. */
  private run(units: number): void {
    let cycles = units;
    if (cycles <= 0) return;
    let startCh4 = false;
    const n = this.noise;
    if (n.dmgDelayedStart) {
      if (n.dmgDelayedStart === cycles) {
        n.dmgDelayedStart = 0;
        startCh4 = true;
      } else if (n.dmgDelayedStart > cycles) {
        n.dmgDelayedStart -= cycles;
      } else {
        const head = n.dmgDelayedStart;
        n.dmgDelayedStart = 0;
        this.run(head);
        this.run(cycles - head);
        // The recursive second half already handled startCh4 if due;
        // SameBoy splits identically and then triggers NR44.
        this.write(0xff23, this.regs[NR44] | 0x80);
        return;
      }
    }
    // Align the square signal to 1MHz.
    this.lfDiv ^= cycles & 1;
    n.alignment = (n.alignment + cycles) & 0xff;

    let sweepCycles = cycles >> 1;
    if ((cycles & 1) && !this.lfDiv) sweepCycles++;
    if (this.squareSweepCalculateCountdownReloadTimer > sweepCycles) {
      this.squareSweepCalculateCountdownReloadTimer -= sweepCycles;
      sweepCycles = 0;
    } else {
      if (this.squareSweepCalculateCountdownReloadTimer &&
          !this.squareSweepCalculateCountdown &&
          this.squareSweepInstantCalculationDone) {
        this.sweepCalculationDone();
      }
      this.squareSweepInstantCalculationDone = false;
      sweepCycles -= this.squareSweepCalculateCountdownReloadTimer;
      this.squareSweepCalculateCountdownReloadTimer = 0;
    }
    if (this.squareSweepCalculateCountdown &&
        ((this.regs[NR10] & 7) || this.unshiftedSweep)) {
      if (this.squareSweepCalculateCountdown > sweepCycles) {
        this.squareSweepCalculateCountdown -= sweepCycles;
      } else {
        this.squareSweepCalculateCountdown = 0;
        this.sweepCalculationDone();
      }
    }
    if (this.channel1RestartHold) {
      this.channel1RestartHold = Math.max(0, this.channel1RestartHold - cycles);
    }

    if (this.wave.buggedReadCountdown) {
      let left = cycles;
      while (left > 0) {
        left--;
        if (--this.wave.buggedReadCountdown === 0) {
          this.wave.currentSampleByte = this.readWaveSampleBus();
          if (this.isActive[2]) this.updateWaveSample();
          break;
        }
      }
    }

    for (let i = 0; i < 2; i++) {
      if (this.isActive[i] || (!this.isCgb && this.squareClockActive[i])) {
        const ch = this.square[i];
        let cyclesLeft = cycles;
        if (ch.delay) {
          ch.delay = ch.delay < cyclesLeft ? 0 : ch.delay - cyclesLeft;
        }
        while (cyclesLeft > ch.sampleCountdown) {
          cyclesLeft -= ch.sampleCountdown + 1;
          ch.sampleCountdown = (ch.sampleLength ^ 0x7ff) * 2 + 1;
          ch.currentSampleIndex = (ch.currentSampleIndex + 1) & 7;
          const duty = this.regs[i === 0 ? NR11 : NR21] >> 6;
          this.squareDutyOutput[i] = DUTIES[ch.currentSampleIndex + duty * 8] !== 0;
          ch.sampleSurpressed = false;
          ch.didTick = true;
          if (this.isActive[i]) this.updateSquareSample(i);
        }
        ch.justReloaded = cyclesLeft === 0;
        if (cyclesLeft) ch.sampleCountdown -= cyclesLeft;
      }
    }

    const w = this.wave;
    w.waveFormJustRead = false;
    if (this.isActive[2]) {
      let cyclesLeft = cycles;
      while (cyclesLeft > w.sampleCountdown) {
        cyclesLeft -= w.sampleCountdown + 1;
        w.sampleCountdown = w.sampleLength ^ 0x7ff;
        w.currentSampleIndex = (w.currentSampleIndex + 1) & 0x1f;
        w.currentSampleByte = this.regs[WAV + (w.currentSampleIndex >> 1)];
        this.updateWaveSample();
        w.waveFormJustRead = true;
      }
      if (cyclesLeft) {
        w.sampleCountdown -= cyclesLeft;
        w.waveFormJustRead = false;
      }
    } else if (w.enable && w.pulsed) {
      let cyclesLeft = cycles;
      while (cyclesLeft > w.sampleCountdown) {
        cyclesLeft -= w.sampleCountdown + 1;
        w.sampleCountdown = w.sampleLength ^ 0x7ff;
        if (cyclesLeft) {
          w.currentSampleByte = this.readWaveSampleBus();
        } else {
          w.buggedReadCountdown = 1;
        }
      }
      if (cyclesLeft) w.sampleCountdown -= cyclesLeft;
      if (w.sampleCountdown === 0) w.buggedReadCountdown = 2;
    }

    if (this.noiseCounterActive || this.noiseBackgroundCounterActive) {
      let cyclesLeft = cycles;
      let divisor = (this.regs[NR43] & 0x07) << 2;
      if (!divisor) divisor = 2;
      if (n.counterCountdown === 0) n.counterCountdown = divisor;
      while (cyclesLeft >= n.counterCountdown) {
        cyclesLeft -= n.counterCountdown;
        n.counterCountdown = divisor;
        const mask = 1 << (this.regs[NR43] >> 4);
        const oldBit = (n.counter & mask) !== 0;
        n.counter = (n.counter + 1) & 0x3fff;
        n.didStepCounter = true;
        const newBit = (n.counter & mask) !== 0;
        if (!this.isCgb && oldBit && !newBit && this.isActive[3]) {
          this.noiseFeedbackLatch = this.lfsrFeedback();
        }
        if (newBit && !oldBit && this.isActive[3]) {
          this.clockLfsr();
        }
      }
      if (cyclesLeft) {
        n.counterCountdown -= cyclesLeft;
        n.countdownReloaded = false;
      } else {
        n.countdownReloaded = true;
      }
    }

    if (startCh4) {
      this.write(0xff23, this.regs[NR44] | 0x80);
    }
  }

  /** Advance channel timers by T-cycles, converting to 2MHz units. */
  private advance(tCycles: number): void {
    const total = this.halfPhase + tCycles;
    const units = total >> 1;
    this.halfPhase = total & 1;
    if (units) {
      if (this.pendingEnvelopeTick) this.pendingEnvelopeIn -= units;
      this.run(units);
    }
    this.divPhase += tCycles;
    if (this.pendingEnvelopeTick && this.pendingEnvelopeIn <= 0) {
      this.delayedEnvelopeTick();
    }
  }

  /** Advance the APU by T-cycles (normal-speed T; halved upstream in double speed). */
  tick(tCycles: number): void {
    let remaining = tCycles;
    while (remaining > 0) {
      // Chunk to the next DIV edge (rising at 4096, falling at wrap) and
      // to a pending delayed envelope tick, so events land in order.
      let chunk = remaining;
      const toEdge = this.divPhase < 4096 ? 4096 - this.divPhase : 8192 - this.divPhase;
      if (chunk > toEdge) chunk = toEdge;
      if (this.pendingEnvelopeTick) {
        const toEnv = this.pendingEnvelopeIn * 2 - this.halfPhase;
        if (toEnv > 0 && chunk > toEnv) chunk = toEnv;
      }
      const atEdge = chunk === toEdge;
      if (atEdge && chunk >= 4) {
        // SameBoy processes DIV/APU events with the APU clock 2 units
        // (4T) behind the DIV bit edge: timers_run increments DIV
        // (triggering the event, which flushes accumulated APU cycles)
        // before adding the current M-cycle's APU cycles. The event's
        // state changes are visible from the edge, but timers it arms
        // (sweep calculation reload) count from the lagged point.
        // Mirror that: run to edge-4T, process the event, then run
        // the remaining 4T.
        this.advance(chunk - 4);
        if (this.divPhase + 4 === 4096) this.divSecondaryEvent();
        else this.divEvent();
        this.advance(4);
        if (this.divPhase >= 8192) this.divPhase -= 8192;
      } else {
        this.advance(chunk);
        if (this.divPhase === 4096) {
          this.divSecondaryEvent();
        } else if (this.divPhase >= 8192) {
          this.divPhase -= 8192;
          this.divEvent();
        }
      }
      remaining -= chunk;
    }
    if (this.captureRate > 0) this.capture(tCycles);
  }

  /** Enable/disable stereo sample capture at the given rate (e.g. 48000). */
  setAudioCapture(sampleRate: number): void {
    this.captureRate = sampleRate > 0 ? sampleRate : 0;
    this.captureCarry = 0;
    this.captureBuf = [];
  }

  /** Drain captured interleaved stereo samples in [-1, 1]. */
  drainAudio(): Float32Array {
    const out = Float32Array.from(this.captureBuf);
    this.captureBuf = [];
    return out;
  }

  private capture(tCycles: number): void {
    const cyclesPerSample = 4194304 / this.captureRate;
    this.captureCarry += tCycles;
    while (this.captureCarry >= cyclesPerSample) {
      this.captureCarry -= cyclesPerSample;
      const nr50 = this.regs[NR50], nr51 = this.regs[NR51];
      let left = 0, right = 0, leftCount = 0, rightCount = 0;
      if (this.globalEnable) {
        for (let i = 0; i < 4; i++) {
          if (!this.dacEnabled(i)) continue;
          const v = this.samples[i] / 7.5 - 1;
          if (nr51 & (0x10 << i)) { left += v; leftCount++; }
          if (nr51 & (0x01 << i)) { right += v; rightCount++; }
        }
      }
      const lVol = ((nr50 >> 4) & 7) + 1, rVol = (nr50 & 7) + 1;
      this.captureBuf.push(
        leftCount ? (left / 4) * (lVol / 8) : 0,
        rightCount ? (right / 4) * (rVol / 8) : 0,
      );
    }
  }

  read(addr: number): number {
    if (addr === 0xff76 || addr === 0xff77) {
      if (!this.isCgb) return 0xff;
      return addr === 0xff76
        ? (((this.isActive[1] ? this.samples[1] << 4 : 0) |
            (this.isActive[0] ? this.samples[0] : 0)) & 0xff)
        : (((this.isActive[3] ? this.samples[3] << 4 : 0) |
            (this.isActive[2] ? this.samples[2] : 0)) & 0xff);
    }
    const reg = addr - 0xff10;
    if (reg < 0 || reg >= 0x30) return 0xff;
    if (reg === NR52) {
      let v = 0x70;
      if (this.globalEnable) v |= 0x80;
      for (let i = 0; i < 4; i++) if (this.isActive[i]) v |= 1 << i;
      return v;
    }
    if (reg >= WAV && this.isActive[2]) {
      if (!this.isCgb && !this.wave.waveFormJustRead) return 0xff;
      return this.regs[WAV + (this.wave.currentSampleIndex >> 1)];
    }
    return (this.regs[reg] | READ_MASKS[reg]) & 0xff;
  }

  private nr10WriteGlitch(value: number): void {
    if (!this.isCgb) {
      if (this.squareSweepCalculateCountdownReloadTimer === 1 && !this.lfDiv) {
        // Double-speed corruption table is CGB-only; DMG: nothing.
      } else if (this.squareSweepCalculateCountdownReloadTimer > 1) {
        // CGB double-speed only.
      } else if (this.squareSweepCalculateCountdown) {
        let shouldZombieStep = false;
        if (!(this.regs[NR10] & 7)) {
          shouldZombieStep = (this.lfDiv !== 0) !== this.isDoubleSpeed;
        }
        if (shouldZombieStep) {
          this.squareSweepCalculateCountdown--;
          if (this.squareSweepCalculateCountdown <= 1) {
            this.squareSweepCalculateCountdown = 0;
            this.sweepCalculationDone();
          }
        }
      }
    } else {
      if (this.squareSweepCalculateCountdownReloadTimer === 2) {
        this.squareSweepCalculateCountdown = value & 0x7;
        if (!this.squareSweepCalculateCountdown) {
          this.squareSweepCalculateCountdownReloadTimer = 0;
        }
      }
      if ((value & 7) && !(this.regs[NR10] & 7) && !this.lfDiv &&
          this.squareSweepCalculateCountdown > 1) {
        this.squareSweepCalculateCountdown--;
        if (!this.squareSweepCalculateCountdown) this.sweepCalculationDone();
      }
    }
  }

  private prepareNoiseStart(): void {
    const n = this.noise;
    if (!this.isCgb) this.noiseFeedbackLatch = false;
    this.noiseCounterActive = (this.regs[NR42] & 0xf8) !== 0;
    const wasStartedWithDacDisabled = this.noiseStartedWithDacDisabled;
    this.noiseStartedWithDacDisabled = !this.noiseCounterActive;
    let divisor = this.regs[NR43] & 0x07;
    const wasBackgroundCounting = this.noiseBackgroundCounterActive;
    this.noiseBackgroundCounterActive = true;
    let instantStep = false;
    let div1Glitch = false;

    if (divisor > 1 && n.counterCountdown === 1) {
      n.counter = (n.counter + 1) & 0x3fff;
    } else if (n.counterCountdown === 2 && (n.alignment & 3) === 0 && this.isActive[3]) {
      if (divisor === 0) {
        divisor = 8;
      } else if (divisor === 1) {
        if (!n.didStepCounter) div1Glitch = true;
        const mask = 1 << (this.regs[NR43] >> 4);
        const oldBit = (n.counter & mask) !== 0;
        n.counter = (n.counter + 1) & 0x3fff;
        const newBit = (n.counter & mask) !== 0;
        if (newBit && !oldBit) instantStep = true;
      }
    }
    n.counterCountdown = divisor === 0 ? 6 : divisor * 4 + 6;
    if (n.alignment & 1) {
      if (!divisor) {
        if (!this.isCgb) n.counterCountdown++;
        else if (wasBackgroundCounting) n.counterCountdown--;
        else n.counterCountdown++;
      } else if (n.alignment & 2) {
        if (divisor === 1 && !this.isActive[3]) n.counterCountdown++;
        else n.counterCountdown -= 3;
      } else {
        n.counterCountdown--;
        if (divisor === 1 && this.isActive[3]) n.counterCountdown -= 4;
      }
    } else {
      if (divisor) {
        if (n.alignment & 2) {
          n.counterCountdown -= 2;
        } else if (divisor > 1) {
          n.counterCountdown -= 4;
        } else if (divisor === 1 && this.isActive[3] && !(this.regs[NR43] & 0xf0)) {
          n.counterCountdown -= 4;
        }
      }
    }
    if (divisor > 1) {
      if (!this.noiseCounterActive && !(n.alignment & 3)) n.counterCountdown += 4;
    } else if (wasBackgroundCounting && !this.isActive[3] && !(n.alignment & 3)) {
      if (divisor === 0) {
        if (wasStartedWithDacDisabled) n.counterCountdown += 28;
      } else {
        n.counterCountdown -= 4;
      }
    }
    if (div1Glitch) n.counterCountdown -= 4;
    if (!divisor && !this.isCgb && this.isActive[3] && (n.alignment & 3) === 3) {
      n.lfsr = 0x0055;
    } else {
      n.lfsr = 0;
    }
    if (instantStep) this.stepLfsr();
  }

  private nr43Write(newValue: number): void {
    const n = this.noise;
    const oldNarrow = n.narrow;
    n.narrow = (newValue & 8) !== 0;
    const old = this.regs[NR43];
    this.regs[NR43] = newValue;
    if ((old & 0xf0) === (newValue & 0xf0)) return;

    let effectiveCounter = n.counter;
    if (!this.isCgb && n.countdownReloaded) {
      effectiveCounter |= (effectiveCounter - 1) & 0x3fff;
    }
    const oldBit = ((effectiveCounter >> (old >> 4)) & 1) !== 0;
    const glitchValue = (old & 0x7f) | (newValue & 0x80);
    const glitchBit = ((effectiveCounter >> (glitchValue >> 4)) & 1) !== 0;
    const newBit = ((effectiveCounter >> (newValue >> 4)) & 1) !== 0;

    if (!this.isCgb && oldBit && !glitchBit) {
      this.noiseFeedbackLatch = this.lfsrFeedback();
    }

    if (oldBit === newBit && newBit !== glitchBit) {
      if (newBit) {
        // Category 1
        if (this.isCgb) {
          if (!(newValue & 0x80)) {
            this.stepLfsr();
          } else {
            const t1 = (old >> 4) & 7;
            const t2 = (newValue >> 4) & 7;
            if ((t1 ^ 7) + t2 > 7 || ((t1 ^ 7) & t2)) {
              n.lfsr &= ~0x80;
              n.lfsr |= (n.lfsr >> 1) & 0x80;
              if ((t1 === 0 || t1 === 4) && t2 === 3) {
                n.lfsr &= (n.lfsr >> 1) | 0x545;
                this.updateLfsr();
              } else if (t1 === 2 && t2 === 3) {
                let mask = 0x555;
                if ((n.lfsr & 0xc) === 0xc) mask |= 8;
                if ((n.lfsr & 0xc00) === 0xc00) mask |= 0x800;
                n.lfsr &= (n.lfsr >> 1) | mask;
                this.updateLfsr();
              }
              if (!n.narrow && oldNarrow && this.lfsrSteppedInNarrow) {
                if (this.lfsrBit7BeforeStep) n.lfsr |= 0x40;
                else n.lfsr &= ~0x40;
              }
              n.lfsr |= n.narrow ? 0x4040 : 0x4000;
              this.lfsrSteppedInNarrow = n.narrow;
            }
          }
        }
        // DMG category 1: no step.
      } else {
        // Category 2
        if (this.isCgb) {
          const glitchMap = new Uint8Array(64);
          const entries: [number, number][] = [
            [0o02, 4], [0o03, 2], [0o04, 2], [0o05, 2],
            [0o12, 2], [0o13, 4], [0o14, 2], [0o15, 2],
            [0o20, 1], [0o21, 2], [0o23, 1], [0o24, 5], [0o25, 3],
            [0o34, 2], [0o35, 2],
            [0o41, 2], [0o42, 2], [0o43, 2],
            [0o50, 6], [0o52, 2], [0o53, 2],
          ];
          for (const [k, v] of entries) glitchMap[k] = v;
          const glitch = (newValue & 0x80)
            ? glitchMap[((old & 0x70) >> 1) | ((newValue & 0x70) >> 4)]
            : 0;
          switch (glitch) {
            case 1:
            case 6:
              this.stepLfsr();
              if (glitch === 6) {
                if ((n.narrow && (n.lfsr & 0x71) === 0x20) || (n.lfsr & 0x71) === 0x61) {
                  n.lfsr &= ~0x20;
                }
                if ((n.lfsr & 0x7001) === 0x2000 || (n.lfsr & 0x7001) === 0x6001) {
                  n.lfsr &= ~0x2000;
                }
              }
              if ((n.lfsr & 0x3) === 2) n.lfsr &= ~2;
              break;
            case 2: {
              const prev = n.lfsr;
              this.stepLfsr();
              n.lfsr &= prev | 1;
              break;
            }
            case 5:
              if ((n.lfsr & 0x3) === 2) n.lfsr &= n.narrow ? ~0x4040 : ~0x4000;
              if ((n.lfsr & 0x19) === 8) n.lfsr &= ~8;
            // fallthrough
            case 3:
              n.lfsr &= ~1;
              n.lfsr |= (n.lfsr >> 1) & 1;
              this.updateLfsr();
              this.lfsrSteppedInNarrow = n.narrow;
              break;
            case 4: {
              const prev = n.lfsr;
              this.stepLfsr();
              n.lfsr &= prev | (n.narrow ? ~0x2022 : ~0x2002);
              break;
            }
            default:
              this.stepLfsr();
              break;
          }
        } else {
          this.clockLfsr();
        }
      }
    } else if (!oldBit && newBit) {
      if (!this.isCgb) {
        const previousNarrow = n.narrow;
        n.narrow = true;
        this.clockLfsr();
        n.narrow = previousNarrow;
        if ((newValue & 0xf0) <= 0x20 && glitchBit && !(effectiveCounter & 8)) {
          this.stepLfsr();
          n.lfsr &= ~(n.narrow ? 0x4040 : 0x4000);
          n.lfsr |= (n.lfsr & (n.narrow ? 0x2020 : 0x2000)) << 1;
        }
      } else {
        this.stepLfsr();
      }
    } else if (!this.isCgb) {
      if ((newValue & 0xf0) <= 0x20 && !glitchBit && !newBit && !oldBit && (effectiveCounter & 8)) {
        this.stepLfsr();
      }
    }
    if (!this.isCgb && glitchBit && !newBit) {
      this.noiseFeedbackLatch = this.lfsrFeedback();
    }
  }

  write(addr: number, value: number): void {
    value &= 0xff;
    let reg = addr - 0xff10;
    if (reg < 0 || reg >= 0x30) return;
    if (!this.globalEnable && reg !== NR52 && reg < WAV &&
        (this.isCgb || (reg !== NR11 && reg !== NR21 && reg !== NR31 && reg !== NR41))) {
      return;
    }
    if (reg >= WAV && this.isActive[2]) {
      if (!this.isCgb && !this.wave.waveFormJustRead) return;
      reg = WAV + (this.wave.currentSampleIndex >> 1);
    }

    switch (reg) {
      case NR50:
      case NR51:
        break;
      case NR52: {
        const oldPulseLengths = [
          this.square[0].pulseLength, this.square[1].pulseLength,
          this.wave.pulseLength, this.noise.pulseLength,
        ];
        if ((value & 0x80) && !this.globalEnable) {
          this.apuInit();
          this.globalEnable = true;
        } else if (!(value & 0x80) && this.globalEnable) {
          for (let i = 0; i < 4; i++) this.updateSample(i, 0);
          const waveRamCopy = Array.from(this.waveRam);
          this.apuInit();
          this.lfDiv = 0; // memset, not init
          this.wave.shift = 0;
          this.square[0].sampleCountdown = 0;
          this.square[1].sampleCountdown = 0;
          this.skipDivEvent = 0;
          this.divDivider = 0;
          this.regs.fill(0, 0, WAV);
          this.waveRam.set(waveRamCopy);
          this.globalEnable = false;
        }
        if (!this.isCgb && (value & 0x80)) {
          this.square[0].pulseLength = oldPulseLengths[0];
          this.square[1].pulseLength = oldPulseLengths[1];
          this.wave.pulseLength = oldPulseLengths[2];
          this.noise.pulseLength = oldPulseLengths[3];
        }
        break;
      }
      case NR10: {
        if (this.squareSweepCalculateCountdown || this.squareSweepCalculateCountdownReloadTimer) {
          this.nr10WriteGlitch(value);
        }
        let oldNegate = (this.regs[NR10] & 8) !== 0;
        this.regs[NR10] = value;
        if (!this.isCgb) oldNegate = true;
        if (this.shadowSweepSampleLength + this.channel1CompletedAddend + (oldNegate ? 1 : 0) > 0x7ff &&
            !(value & 8)) {
          this.isActive[0] = false;
          this.updateSample(0, 0);
        }
        this.triggerSweepCalculation();
        break;
      }
      case NR11:
      case NR21: {
        const index = reg === NR21 ? 1 : 0;
        this.square[index].pulseLength = 0x40 - (value & 0x3f);
        if (!this.globalEnable) value &= 0x3f;
        break;
      }
      case NR12:
      case NR22: {
        const index = reg === NR22 ? 1 : 0;
        if ((value & 0xf8) === 0) {
          this.regs[reg] = value;
          this.isActive[index] = false;
          this.squareClockActive[index] = false;
          this.updateSample(index, 0);
        } else if (this.isActive[index]) {
          const ch = this.square[index];
          const h = { volume: ch.currentVolume, countdown: ch.volumeCountdown };
          this.nrx2Glitch(h, value, this.regs[reg], ch.envelopeClock);
          ch.currentVolume = h.volume;
          ch.volumeCountdown = h.countdown;
          // update_square_sample reads duty from NR11/NR21, volume already set;
          // NR12 itself must be stored before DAC check in updateSample.
          this.regs[reg] = value;
          this.updateSquareSample(index);
        }
        break;
      }
      case NR13:
      case NR23: {
        const index = reg === NR23 ? 1 : 0;
        const ch = this.square[index];
        ch.sampleLength = (ch.sampleLength & ~0xff) | value;
        if (ch.justReloaded) {
          ch.sampleCountdown = (ch.sampleLength ^ 0x7ff) * 2 + 1;
        }
        break;
      }
      case NR14:
      case NR24: {
        const index = reg === NR24 ? 1 : 0;
        const ch = this.square[index];
        const nrx2Reg = index === 0 ? NR12 : NR22;
        const wasActive = this.isActive[index];
        if (!(value & 0x80) && this.isActive[index] &&
            (this.regs[reg] & 0x7) === 7 && (value & 7) !== 7) {
          if (this.isCgb || (ch.sampleCountdown & 1)) {
            if (ch.didTick && (ch.sampleCountdown >> 1) === (ch.sampleLength ^ 0x7ff)) {
              ch.currentSampleIndex = (ch.currentSampleIndex - 1) & 7;
              ch.sampleSurpressed = false;
            }
          }
        }
        const oldSampleLength = ch.sampleLength;
        ch.sampleLength = (ch.sampleLength & 0xff) | ((value & 7) << 8);
        if (ch.justReloaded) {
          ch.sampleCountdown = (ch.sampleLength ^ 0x7ff) * 2 + 1;
        }
        if (value & 0x80) {
          this.squareClockActive[index] = (this.regs[nrx2Reg] & 0xf8) !== 0;
          ch.envelopeClock.locked = false;
          ch.envelopeClock.clock = false;
          ch.didTick = false;
          let forceUnsurpressed = false;
          if (!this.isActive[index]) {
            if (this.isCgb) {
              if (!(value & 4) && !((((ch.sampleCountdown - ch.delay) & 0xffff) >> 1) & 0x400)) {
                ch.currentSampleIndex = (ch.currentSampleIndex + 1) & 7;
                forceUnsurpressed = true;
              }
            }
            ch.delay = 6 + this.lfDiv * (!this.isCgb && this.isDoubleSpeed ? 1 : -1);
            ch.sampleCountdown = (ch.sampleLength ^ 0x7ff) * 2 + ch.delay;
          } else {
            let extraDelay = 0;
            if (this.isCgb) {
              if (!ch.justReloaded && !(value & 4) &&
                  !((((ch.sampleCountdown - 1 - ch.delay) & 0xffff) >> 1) & 0x400)) {
                ch.currentSampleIndex = (ch.currentSampleIndex + 1) & 7;
                ch.sampleSurpressed = false;
              } else if (ch.sampleLength === 0x7ff && oldSampleLength !== 0x7ff && ch.sampleSurpressed) {
                extraDelay += 2;
              }
            }
            ch.delay = 4 - this.lfDiv + extraDelay;
            ch.sampleCountdown = (ch.sampleLength ^ 0x7ff) * 2 + ch.delay;
          }
          ch.currentVolume = this.regs[nrx2Reg] >> 4;
          if (this.isActive[index]) this.updateSquareSample(index);
          ch.volumeCountdown = this.regs[nrx2Reg] & 7;
          if ((this.regs[nrx2Reg] & 0xf8) !== 0 && !this.isActive[index]) {
            this.isActive[index] = true;
            this.updateSample(index, 0);
            ch.sampleSurpressed = !forceUnsurpressed;
          }
          if (ch.pulseLength === 0) {
            ch.pulseLength = 0x40;
            ch.lengthEnabled = false;
          }
          if (index === 0) {
            this.squareSweepInstantCalculationDone = false;
            this.shadowSweepSampleLength = 0;
            this.channel1CompletedAddend = 0;
            if (this.regs[NR10] & 7) {
              this.squareSweepCalculateCountdown = this.regs[NR10] & 0x7;
              if ((this.lfDiv ^ (this.isDoubleSpeed ? 0 : 1)) && !this.isCgb) {
                this.squareSweepCalculateCountdownReloadTimer = 3;
              } else {
                this.squareSweepCalculateCountdownReloadTimer = 2;
              }
              this.unshiftedSweep = false;
              if (!wasActive) this.squareSweepCalculateCountdownReloadTimer++;
              this.sweepLengthAddend = ch.sampleLength >> (this.regs[NR10] & 7);
            } else {
              this.sweepLengthAddend = 0;
            }
            this.channel1RestartHold = 2 - this.lfDiv + (this.isCgb ? 2 : 0);
            this.squareSweepCountdown = ((this.regs[NR10] >> 4) & 7) ^ 7;
          }
        }
        // Extra length clocking when enabling length while div LSB is 1.
        if ((value & 0x40) && !ch.lengthEnabled && (this.divDivider & 1) && ch.pulseLength) {
          if (--ch.pulseLength === 0) {
            if (value & 0x80) ch.pulseLength = 0x3f;
            else {
              this.isActive[index] = false;
              this.updateSample(index, 0);
            }
          }
        }
        ch.lengthEnabled = (value & 0x40) !== 0;
        break;
      }
      case NR30: {
        const w = this.wave;
        w.enable = (value & 0x80) !== 0;
        if (!w.enable) {
          w.pulsed = false;
          if (this.isActive[2]) {
            if (w.sampleCountdown === 0) {
              w.currentSampleByte = this.regs[WAV + (this.pc & 0xf)];
            }
          }
          this.isActive[2] = false;
          this.updateSample(2, 0);
        }
        break;
      }
      case NR31:
        this.wave.pulseLength = 0x100 - value;
        break;
      case NR32: {
        this.wave.shift = [4, 0, 1, 2][(value >> 5) & 3];
        if (this.isActive[2]) this.updateWaveSample();
        break;
      }
      case NR33: {
        const w = this.wave;
        w.sampleLength = (w.sampleLength & ~0xff) | value;
        if (w.buggedReadCountdown === 1) {
          w.sampleCountdown = w.sampleLength ^ 0x7ff;
        }
        break;
      }
      case NR34: {
        const w = this.wave;
        w.sampleLength = (w.sampleLength & 0xff) | ((value & 7) << 8);
        if (value & 0x80) {
          w.pulsed = true;
          if (!this.isCgb && this.isActive[2] && w.sampleCountdown === 0) {
            const offset = ((w.currentSampleIndex + 1) >> 1) & 0xf;
            if (offset < 4) {
              this.regs[WAV] = this.regs[WAV + offset];
            } else {
              const a = this.regs[WAV];
              const b = this.regs[WAV + (offset & ~3)];
              const c = this.regs[WAV + offset];
              this.regs[WAV + (offset & ~3)] = (a & b) | (a & c) | (b & c);
              for (let i = 0; i < 4; i++) {
                this.regs[WAV + i] = this.regs[WAV + (offset & ~3) + i];
              }
            }
          }
          w.currentSampleIndex = 0;
          if (this.isActive[2] && w.sampleCountdown === 0) {
            w.currentSampleByte = this.regs[WAV];
          }
          if (w.enable) {
            this.isActive[2] = true;
            this.updateSample(2, (w.currentSampleByte >> 4) >> w.shift);
          }
          w.sampleCountdown = (w.sampleLength ^ 0x7ff) + 3;
          if (w.pulseLength === 0) {
            w.pulseLength = 0x100;
            w.lengthEnabled = false;
          }
        }
        if ((value & 0x40) && !w.lengthEnabled && (this.divDivider & 1) && w.pulseLength) {
          if (--w.pulseLength === 0) {
            if (value & 0x80) w.pulseLength = 0xff;
            else {
              this.isActive[2] = false;
              this.updateSample(2, 0);
            }
          }
        }
        w.lengthEnabled = (value & 0x40) !== 0;
        break;
      }
      case NR41:
        this.noise.pulseLength = 0x40 - (value & 0x3f);
        break;
      case NR42: {
        const n = this.noise;
        if ((value & 0xf8) === 0) {
          if (this.isActive[3] && (this.regs[NR43] & 7)) {
            if (n.counterCountdown <= 2) n.counter++;
            this.noiseBackgroundCounterActive = false;
          }
          if (!this.isCgb) this.noiseBackgroundCounterActive = false;
          this.regs[NR42] = value;
          this.isActive[3] = false;
          this.updateSample(3, 0);
          this.noiseCounterActive = false;
        } else if (this.isActive[3]) {
          const h = { volume: n.currentVolume, countdown: n.volumeCountdown };
          this.nrx2Glitch(h, value, this.regs[NR42], n.envelopeClock);
          n.currentVolume = h.volume;
          n.volumeCountdown = h.countdown;
          this.regs[NR42] = value;
          this.updateSample(3, n.currentLfsrSample ? n.currentVolume : 0);
        }
        break;
      }
      case NR43: {
        const n = this.noise;
        if (n.countdownReloaded) {
          let divisor = (value & 0x07) << 2;
          if (!divisor) divisor = 2;
          const table = this.isCgb ? [2, 1, 0, 3] : [2, 1, 4, 3];
          n.counterCountdown = divisor + (divisor === 2 ? 0 : table[n.alignment & 3]);
        }
        if (!this.isCgb) {
          if (n.countdownReloaded) {
            const oldBit = ((n.counter >> (this.regs[NR43] >> 4)) & 1) !== 0;
            const glitchBit = ((n.counter >> 7) & 1) !== 0;
            const newBit = ((n.counter >> (value >> 4)) & 1) !== 0;
            if (!oldBit && newBit && glitchBit) {
              const previousCounter = (n.counter - 1) & 0x3fff;
              const pOld = ((previousCounter >> (this.regs[NR43] >> 4)) & 1) !== 0;
              const pGlitch = ((previousCounter >> 7) & 1) !== 0;
              const pNew = ((previousCounter >> (value >> 4)) & 1) !== 0;
              if (pOld && !pNew && pGlitch) this.stepLfsr();
            }
          }
          this.nr43Write(0xff);
        }
        this.nr43Write(value);
        break;
      }
      case NR44: {
        const n = this.noise;
        if (value & 0x80) {
          n.envelopeClock.locked = false;
          n.envelopeClock.clock = false;
          if (!this.isCgb && (n.alignment & 3) !== 0) {
            n.dmgDelayedStart = 6;
          } else {
            n.lfsr = 0;
            this.prepareNoiseStart();
            n.currentVolume = this.regs[NR42] >> 4;
            n.currentLfsrSample = false;
            n.volumeCountdown = this.regs[NR42] & 7;
            n.didStepCounter = (n.alignment & 3) === 2;
            if (this.regs[NR42] & 0xf8) {
              this.isActive[3] = true;
              this.updateSample(3, 0);
            }
            if (n.pulseLength === 0) {
              n.pulseLength = 0x40;
              n.lengthEnabled = false;
            }
          }
        }
        if ((value & 0x40) && !n.lengthEnabled && (this.divDivider & 1) && n.pulseLength) {
          if (--n.pulseLength === 0) {
            if (value & 0x80) n.pulseLength = 0x3f;
            else {
              this.isActive[3] = false;
              this.updateSample(3, 0);
            }
          }
        }
        n.lengthEnabled = (value & 0x40) !== 0;
        break;
      }
      default:
        break;
    }
    this.regs[reg] = value;
  }

  getChannelDebug(channel: 1 | 2 | 3 | 4): any {
    switch (channel) {
      case 1: return { enabled: this.isActive[0], freq: this.square[0].sampleLength, vol: this.square[0].currentVolume, dutyPos: this.square[0].currentSampleIndex };
      case 2: return { enabled: this.isActive[1], freq: this.square[1].sampleLength, vol: this.square[1].currentVolume };
      case 3: return { enabled: this.isActive[2], freq: this.wave.sampleLength, sampleIdx: this.wave.currentSampleIndex };
      case 4: return { enabled: this.isActive[3], lfsr: this.noise.lfsr, vol: this.noise.currentVolume };
    }
  }

  serialize(): unknown {
    return {
      regs: Array.from(this.regs),
      waveRam: Array.from(this.waveRam),
      globalEnable: this.globalEnable,
      samples: [...this.samples],
      isActive: [...this.isActive],
      divDivider: this.divDivider,
      divPhase: this.divPhase,
      halfPhase: this.halfPhase,
      lfDiv: this.lfDiv,
      isDoubleSpeed: this.isDoubleSpeed,
      squareSweepCountdown: this.squareSweepCountdown,
      squareSweepCalculateCountdown: this.squareSweepCalculateCountdown,
      squareSweepCalculateCountdownReloadTimer: this.squareSweepCalculateCountdownReloadTimer,
      sweepLengthAddend: this.sweepLengthAddend,
      shadowSweepSampleLength: this.shadowSweepSampleLength,
      unshiftedSweep: this.unshiftedSweep,
      squareSweepInstantCalculationDone: this.squareSweepInstantCalculationDone,
      channel1RestartHold: this.channel1RestartHold,
      channel1CompletedAddend: this.channel1CompletedAddend,
      square: this.square.map((ch) => ({ ...ch, envelopeClock: { ...ch.envelopeClock } })),
      wave: { ...this.wave },
      noise: { ...this.noise, envelopeClock: { ...this.noise.envelopeClock } },
      skipDivEvent: this.skipDivEvent,
      pendingEnvelopeTick: this.pendingEnvelopeTick,
      pendingEnvelopeIn: this.pendingEnvelopeIn,
      noiseCounterActive: this.noiseCounterActive,
      noiseBackgroundCounterActive: this.noiseBackgroundCounterActive,
      lfsrSteppedInNarrow: this.lfsrSteppedInNarrow,
      lfsrBit7BeforeStep: this.lfsrBit7BeforeStep,
      noiseStartedWithDacDisabled: this.noiseStartedWithDacDisabled,
      noiseFeedbackLatch: this.noiseFeedbackLatch,
      squareClockActive: [...this.squareClockActive],
      squareDutyOutput: [...this.squareDutyOutput],
    };
  }

  deserialize(s: any): void {
    if (!s) return;
    if (s.regs) this.regs.set(s.regs);
    if (s.waveRam) this.waveRam.set(s.waveRam);
    this.globalEnable = s.globalEnable ?? true;
    if (s.samples) this.samples = [...s.samples];
    if (s.isActive) this.isActive = [...s.isActive];
    this.divDivider = s.divDivider ?? 0;
    this.divPhase = s.divPhase ?? (0xabcc & 0x1fff);
    this.halfPhase = s.halfPhase ?? 0;
    this.lfDiv = s.lfDiv ?? 1;
    this.isDoubleSpeed = s.isDoubleSpeed ?? false;
    this.squareSweepCountdown = s.squareSweepCountdown ?? 0;
    this.squareSweepCalculateCountdown = s.squareSweepCalculateCountdown ?? 0;
    this.squareSweepCalculateCountdownReloadTimer = s.squareSweepCalculateCountdownReloadTimer ?? 0;
    this.sweepLengthAddend = s.sweepLengthAddend ?? 0;
    this.shadowSweepSampleLength = s.shadowSweepSampleLength ?? 0;
    this.unshiftedSweep = s.unshiftedSweep ?? false;
    this.squareSweepInstantCalculationDone = s.squareSweepInstantCalculationDone ?? false;
    this.channel1RestartHold = s.channel1RestartHold ?? 0;
    this.channel1CompletedAddend = s.channel1CompletedAddend ?? 0;
    if (s.square) {
      this.square = s.square.map((ch: any) => ({
        ...newSquare(), ...ch,
        envelopeClock: { ...newEnvelopeClock(), ...(ch.envelopeClock ?? {}) },
      }));
    }
    if (s.wave) this.wave = { ...newWave(), ...s.wave };
    if (s.noise) {
      this.noise = {
        ...newNoise(), ...s.noise,
        envelopeClock: { ...newEnvelopeClock(), ...(s.noise.envelopeClock ?? {}) },
      };
    }
    this.skipDivEvent = s.skipDivEvent ?? 0;
    this.pendingEnvelopeTick = s.pendingEnvelopeTick ?? false;
    this.pendingEnvelopeIn = s.pendingEnvelopeIn ?? 0;
    this.noiseCounterActive = s.noiseCounterActive ?? false;
    this.noiseBackgroundCounterActive = s.noiseBackgroundCounterActive ?? false;
    this.lfsrSteppedInNarrow = s.lfsrSteppedInNarrow ?? false;
    this.lfsrBit7BeforeStep = s.lfsrBit7BeforeStep ?? false;
    this.noiseStartedWithDacDisabled = s.noiseStartedWithDacDisabled ?? false;
    this.noiseFeedbackLatch = s.noiseFeedbackLatch ?? false;
    if (s.squareClockActive) this.squareClockActive = [...s.squareClockActive];
    if (s.squareDutyOutput) this.squareDutyOutput = [...s.squareDutyOutput];
  }
}
