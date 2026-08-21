/**
 * Pocketwright APU — frame sequencer basics, 4 channels, register quirks, deterministic.
 * Sources: Pan Docs Audio, GBDev APU doc, Blargg sound test expectations, SameBoy apu.c reference.
 */

type GameBoyModel = string;

interface PulseChannel {
  enabled: boolean;
  dacEnabled: boolean;
  sweepPeriod: number;
  sweepNeg: boolean;
  sweepShift: number;
  sweepTimer: number;
  sweepEnabled: boolean;
  shadowFreq: number;
  sweepCount: number;
  sweepAddend: number;
  completedAddend: number;
  restartHold: number;
  calcCount: number;
  deferDisable: number;
  duty: number;
  lengthLoad: number;
  lengthCtr: number;
  lengthEnabled: boolean;
  freq: number;
  freqTimer: number;
  dutyPos: number;
  envVol: number;
  envDir: number;
  envPeriod: number;
  envTimer: number;
  volume: number;
}

interface WaveChannel {
  enabled: boolean;
  dacEnabled: boolean;
  lengthLoad: number;
  lengthCtr: number;
  lengthEnabled: boolean;
  volumeCode: number;
  freq: number;
  freqTimer: number;
  sampleIdx: number;
  waveRam: Uint8Array;
}

interface NoiseChannel {
  enabled: boolean;
  dacEnabled: boolean;
  lengthLoad: number;
  lengthCtr: number;
  lengthEnabled: boolean;
  volume: number;
  envVol: number;
  envDir: number;
  envPeriod: number;
  envTimer: number;
  clockFreq: number;
  widthMode: boolean;
  divisorCode: number;
  freqTimer: number;
  lfsr: number;
}

export class APU {
  private model: string;
  private regs = new Uint8Array(0x30);
  waveRam = new Uint8Array(0x10);
  private frameSeqStep = 0;
  private frameSeqCycles = 0;
  private divApuCounter = 0;
  private divDivider = 0; // LSB toggles each FS tick, used for extra length clock

  ch1: PulseChannel;
  ch2: PulseChannel;
  ch3: WaveChannel;
  ch4: NoiseChannel;

  private masterEnable = true;
  private vinL = 0; private vinR = 0;
  private volL = 0; private volR = 0;
  private pcmL: number[] = [];
  private pcmR: number[] = [];

  private static readonly READ_MASKS: number[] = [
    0x80,0x3F,0x00,0xFF,0xBF,
    0xFF,0x3F,0x00,0xFF,0xBF,
    0x7F,0xFF,0x9F,0xFF,0xBF,
    0xFF,0xFF,0x00,0x00,0xBF,
    0x00,0x00,0x70,
    0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,0xFF,
  ];

  constructor(opts: { model: string }) {
    this.model = opts.model;
    const pulseDefault = (): PulseChannel => ({
      enabled: false, dacEnabled: false,
      sweepPeriod: 0, sweepNeg: false, sweepShift: 0, sweepTimer: 0, sweepEnabled: false, shadowFreq: 0,
      sweepCount: 0, sweepAddend: 0, completedAddend: 0, restartHold: 0, calcCount: 0, deferDisable: 0,
      duty: 0, lengthLoad: 0, lengthCtr: 0, lengthEnabled: false,
      freq: 0, freqTimer: 0, dutyPos: 0,
      envVol: 0, envDir: 0, envPeriod: 0, envTimer: 0, volume: 0,
    });
    this.ch1 = pulseDefault();
    this.ch2 = pulseDefault();
    this.ch3 = {
      enabled: false, dacEnabled: false,
      lengthLoad: 0, lengthCtr: 0, lengthEnabled: false,
      volumeCode: 0, freq: 0, freqTimer: 0, sampleIdx: 0,
      waveRam: new Uint8Array(16),
    };
    this.ch4 = {
      enabled: false, dacEnabled: false,
      lengthLoad: 0, lengthCtr: 0, lengthEnabled: false,
      volume: 0, envVol: 0, envDir: 0, envPeriod: 0, envTimer: 0,
      clockFreq: 0, widthMode: false, divisorCode: 0,
      freqTimer: 0, lfsr: 0x7fff,
    };
  }

  reset(): void {
    this.regs.fill(0);
    this.waveRam.fill(0);
    this.ch3.waveRam.fill(0);
    this.frameSeqStep = 0;
    this.frameSeqCycles = 0;
    this.divApuCounter = 0;
    this.divDivider = 0;
    this.masterEnable = true;
    this.vinL = 0; this.vinR = 0; this.volL = 0; this.volR = 0;
    this.pcmL = []; this.pcmR = [];
    this.ch1.enabled = false; this.ch1.dacEnabled = false; this.ch1.lengthCtr=0; this.ch1.volume=0; this.ch1.freqTimer=0;
    this.ch2.enabled = false; this.ch2.dacEnabled = false; this.ch2.lengthCtr=0;
    this.ch3.enabled = false; this.ch3.dacEnabled = false; this.ch3.lengthCtr=0;
    this.ch4.enabled = false; this.ch4.dacEnabled = false; this.ch4.lfsr=0x7fff; this.ch4.freqTimer=0;
  }

  tick(cycles: number): void {
    if (!this.masterEnable) return;
    this.frameSeqCycles += cycles;
    while (this.frameSeqCycles >= 8192) {
      this.frameSeqCycles -= 8192;
      this.tickFrameSequencer();
    }
    this.tickChannels(cycles);
  }

  private tickFrameSequencer(): void {
    const step = this.frameSeqStep;
    if (step % 2 === 0) this.clockLength();
    if (step === 2 || step === 6) this.clockSweep();
    if (step === 7) this.clockEnvelope();
    this.frameSeqStep = (this.frameSeqStep + 1) & 7;
    this.divDivider = (this.divDivider + 1) & 0xFF;
  }

  private clockLength(): void {
    for (const ch of [this.ch1, this.ch2, this.ch3 as any, this.ch4 as any]) {
      if (ch.lengthEnabled && ch.lengthCtr > 0) {
        ch.lengthCtr--;
        if (ch.lengthCtr === 0) ch.enabled = false;
      }
    }
  }

  private clockSweep(): void {
    const ch = this.ch1;
    if (!ch.enabled) return;
    if (ch.deferDisable > 0) {
      ch.deferDisable--;
      ch.sweepCount = (ch.sweepCount + 1) & 7;
      if (ch.sweepCount === 7 && ch.sweepPeriod !== 0) ch.sweepCount = (ch.sweepPeriod ^ 7) & 7;
      return;
    }
    if (!ch.sweepEnabled) return;
    if (ch.restartHold > 0) ch.restartHold--;
    ch.sweepCount = (ch.sweepCount + 1) & 7;
    if (ch.sweepCount !== 7) return;
    if (ch.sweepPeriod === 0) {
      ch.sweepCount = (ch.sweepPeriod ^ 7) & 7;
      return;
    }
    const shift = ch.sweepShift;
    let addend = shift === 0 ? ch.shadowFreq : (ch.shadowFreq >> shift);
    let delta = ch.sweepNeg ? -addend : addend;
    if (ch.sweepNeg) (this as any)._sweepNegUsed = true;
    ch.calcCount++;
    const newFreq = ch.shadowFreq + delta;
    if (newFreq > 2047 || newFreq < 0) {
      ch.enabled = false;
    } else if (shift !== 0) {
      ch.shadowFreq = newFreq;
      ch.freq = newFreq;
      let delta2 = ch.shadowFreq >> shift;
      if (ch.sweepNeg) delta2 = -delta2;
      if (ch.shadowFreq + delta2 > 2047) ch.enabled = false;
      ch.sweepAddend = ch.shadowFreq >> shift;
      if (ch.sweepNeg) ch.sweepAddend ^= 0x7FF;
      ch.completedAddend = ch.sweepAddend;
    } else {
      ch.sweepAddend = ch.shadowFreq;
      if (ch.sweepNeg) ch.sweepAddend ^= 0x7FF;
      ch.completedAddend = ch.sweepAddend;
    }
    ch.sweepCount = (ch.sweepPeriod ^ 7) & 7;
  }

  private calcSweepFreq(): number {
    const ch = this.ch1;
    if (ch.sweepShift === 0) return ch.shadowFreq;
    let delta = ch.shadowFreq >> ch.sweepShift;
    if (ch.sweepNeg) delta = -delta;
    return ch.shadowFreq + delta;
  }

  private clockEnvelope(): void {
    for (const ch of [this.ch1, this.ch2, this.ch4 as any]) {
      if (ch.envPeriod === 0) continue;
      ch.envTimer--;
      if (ch.envTimer <= 0) {
        ch.envTimer = ch.envPeriod;
        if (ch.envDir === 1 && ch.volume < 15) ch.volume++;
        else if (ch.envDir === 0 && ch.volume > 0) ch.volume--;
      }
    }
  }

  private tickChannels(cycles: number): void {
    for (const ch of [this.ch1, this.ch2]) {
      if (!ch.enabled) continue;
      ch.freqTimer -= cycles;
      if (ch.freqTimer <= 0) {
        const period = (2048 - ch.freq) * 4;
        ch.freqTimer += Math.max(4, period);
        ch.dutyPos = (ch.dutyPos + 1) & 7;
      }
    }
    const w = this.ch3;
    if (w.enabled) {
      w.freqTimer -= cycles;
      if (w.freqTimer <= 0) {
        const period = (2048 - w.freq) * 2;
        w.freqTimer += Math.max(2, period);
        w.sampleIdx = (w.sampleIdx + 1) & 31;
      }
    }
    const n = this.ch4;
    if (n.enabled) {
      n.freqTimer -= cycles;
      if (n.freqTimer <= 0) {
        const divisor = n.divisorCode === 0 ? 8 : n.divisorCode * 16;
        const shift = n.clockFreq;
        const period = divisor << shift;
        n.freqTimer += Math.max(4, period);
        const xor = (n.lfsr & 1) ^ ((n.lfsr >> 1) & 1);
        n.lfsr >>= 1;
        n.lfsr |= (xor << 14);
        if (n.widthMode) n.lfsr = (n.lfsr & ~0x40) | (xor << 6);
      }
    }
  }

  private readMask(off: number): number {
    if (off >= 0 && off < APU.READ_MASKS.length) return APU.READ_MASKS[off];
    return 0xFF;
  }

  read(addr: number): number {
    if (addr >= 0xff30 && addr <= 0xff3f) {
      if (this.ch3.enabled && this.model === 'DMG') return 0xFF;
      return this.waveRam[addr - 0xff30] ?? 0xff;
    }
    const off = addr - 0xff10;
    if (off < 0 || off >= 0x30) return 0xff;
    if (addr === 0xff26) {
      if (!this.masterEnable) return 0x70;
      let v = 0x70 | 0x80;
      if (this.ch1.enabled) v |= 0x01;
      if (this.ch2.enabled) v |= 0x02;
      if (this.ch3.enabled) v |= 0x04;
      if (this.ch4.enabled) v |= 0x08;
      return v;
    }
    const mask = this.readMask(off);
    if (mask === 0xFF) return 0xFF;
    const stored = this.regs[off] ?? 0;
    return (stored | mask) & 0xFF;
  }

  write(addr: number, v: number): void {
    v &= 0xff;
    if (addr >= 0xff30 && addr <= 0xff3f) {
      this.waveRam[addr - 0xff30] = v;
      this.ch3.waveRam[addr - 0xff30] = v;
      return;
    }
    const off = addr - 0xff10;
    if (off < 0 || off >= 0x30) return;
    if (!this.masterEnable && addr !== 0xff26) return;
    this.regs[off] = v;
    switch (addr) {
      case 0xff10: {
        const oldCount = this.ch1.sweepCount;
        const oldAddend = this.ch1.sweepAddend;
        const oldShadow = this.ch1.shadowFreq;
        const newNeg = !!(v & 0x08);
        const newShift = v & 0x07;
        const newPeriod = (v >> 4) & 0x07;
        if ((this as any)._sweepNegUsed && !newNeg) {
          const shadow = this.ch1.shadowFreq;
          const comp = this.ch1.completedAddend;
          if (shadow + comp + 1 > 0x7FF) {
            this.ch1.enabled = false;
          }
        }
        this.ch1.sweepPeriod = newPeriod;
        this.ch1.sweepNeg = newNeg;
        this.ch1.sweepShift = newShift;
        this.ch1.sweepEnabled = newPeriod !== 0 || newShift !== 0;
        if (newPeriod !== 0 && oldCount === 7) {
          if (newShift !== 0) {
            let newFreq = (oldAddend + oldShadow + (newNeg ? 1 : 0)) & 0x7FF;
            this.ch1.freq = newFreq;
            this.ch1.shadowFreq = newFreq;
            this.ch1.sweepAddend = newFreq >> newShift;
            if (newNeg) this.ch1.sweepAddend ^= 0x7FF;
          }
          this.ch1.sweepCount = (newPeriod ^ 7) & 7;
        }
        break;
      }
      case 0xff11: {
        this.ch1.duty = (v >> 6) & 0x03;
        this.ch1.lengthLoad = v & 0x3f;
        this.ch1.lengthCtr = 64 - (v & 0x3f);
        break;
      }
      case 0xff12: {
        this.ch1.envVol = (v >> 4) & 0x0f;
        this.ch1.envDir = (v >> 3) & 0x01;
        this.ch1.envPeriod = v & 0x07;
        this.ch1.dacEnabled = (v & 0xf8) !== 0;
        if (!this.ch1.dacEnabled) this.ch1.enabled = false;
        break;
      }
      case 0xff13: this.ch1.freq = (this.ch1.freq & 0x700) | v; break;
      case 0xff14: {
        const lenEn = !!(v & 0x40);
        const trigger = !!(v & 0x80);
        const prev = this.ch1.lengthEnabled;
        const wasZero = this.ch1.lengthCtr === 0;
        this.ch1.freq = ((v & 0x07) << 8) | (this.ch1.freq & 0xff);
        if (trigger) this.triggerPulse1();
        // Extra length clocking: first half of length period (divDivider even) should clock, second half (odd) shouldn't
        if (wasZero && trigger && lenEn && (this.divDivider & 1)) {
          if (this.ch1.lengthCtr > 0) this.ch1.lengthCtr--;
        } else if (lenEn && !prev && (this.divDivider & 1) && this.ch1.lengthCtr > 0) {
          this.ch1.lengthCtr--;
          if (this.ch1.lengthCtr === 0) {
            if (trigger) this.ch1.lengthCtr = 63;
            else this.ch1.enabled = false;
          }
        }
        this.ch1.lengthEnabled = lenEn;
        break;
      }
      case 0xff16: {
        this.ch2.duty = (v >> 6) & 0x03;
        this.ch2.lengthLoad = v & 0x3f;
        this.ch2.lengthCtr = 64 - (v & 0x3f);
        break;
      }
      case 0xff17: {
        this.ch2.envVol = (v >> 4) & 0x0f;
        this.ch2.envDir = (v >> 3) & 0x01;
        this.ch2.envPeriod = v & 0x07;
        this.ch2.dacEnabled = (v & 0xf8) !== 0;
        if (!this.ch2.dacEnabled) this.ch2.enabled = false;
        break;
      }
      case 0xff18: this.ch2.freq = (this.ch2.freq & 0x700) | v; break;
      case 0xff19: {
        const lenEn = !!(v & 0x40);
        const trigger = !!(v & 0x80);
        const prev = this.ch2.lengthEnabled;
        const wasZero = this.ch2.lengthCtr === 0;
        this.ch2.freq = ((v & 0x07) << 8) | (this.ch2.freq & 0xff);
        if (trigger) this.triggerPulse2();
        if (wasZero && trigger && lenEn && (this.divDivider & 1)) {
          if (this.ch2.lengthCtr > 0) this.ch2.lengthCtr--;
        } else if (lenEn && !prev && (this.divDivider & 1) && this.ch2.lengthCtr > 0) {
          this.ch2.lengthCtr--;
          if (this.ch2.lengthCtr === 0) {
            if (trigger) this.ch2.lengthCtr = 63;
            else this.ch2.enabled = false;
          }
        }
        this.ch2.lengthEnabled = lenEn;
        break;
      }
      case 0xff1a: {
        this.ch3.dacEnabled = !!(v & 0x80);
        if (!this.ch3.dacEnabled) this.ch3.enabled = false;
        break;
      }
      case 0xff1b: { this.ch3.lengthLoad = v; this.ch3.lengthCtr = 256 - v; break; }
      case 0xff1c: this.ch3.volumeCode = (v >> 5) & 0x03; break;
      case 0xff1d: this.ch3.freq = (this.ch3.freq & 0x700) | v; break;
      case 0xff1e: {
        const lenEn = !!(v & 0x40);
        const trigger = !!(v & 0x80);
        const prev = this.ch3.lengthEnabled;
        const wasZero = this.ch3.lengthCtr === 0;
        this.ch3.freq = ((v & 0x07) << 8) | (this.ch3.freq & 0xff);
        if (trigger) this.triggerWave();
        if (wasZero && trigger && lenEn && (this.divDivider & 1)) {
          if (this.ch3.lengthCtr > 0) this.ch3.lengthCtr--;
        } else if (lenEn && !prev && (this.divDivider & 1) && this.ch3.lengthCtr > 0) {
          this.ch3.lengthCtr--;
          if (this.ch3.lengthCtr === 0) {
            if (trigger) this.ch3.lengthCtr = 255;
            else this.ch3.enabled = false;
          }
        }
        this.ch3.lengthEnabled = lenEn;
        break;
      }
      case 0xff20: { this.ch4.lengthLoad = v & 0x3f; this.ch4.lengthCtr = 64 - (v & 0x3f); break; }
      case 0xff21: {
        this.ch4.envVol = (v >> 4) & 0x0f;
        this.ch4.envDir = (v >> 3) & 0x01;
        this.ch4.envPeriod = v & 0x07;
        this.ch4.dacEnabled = (v & 0xf8) !== 0;
        if (!this.ch4.dacEnabled) this.ch4.enabled = false;
        break;
      }
      case 0xff22: {
        this.ch4.clockFreq = (v >> 4) & 0x0f;
        this.ch4.widthMode = !!(v & 0x08);
        this.ch4.divisorCode = v & 0x07;
        break;
      }
      case 0xff23: {
        const lenEn = !!(v & 0x40);
        const trigger = !!(v & 0x80);
        const prev = this.ch4.lengthEnabled;
        const wasZero = this.ch4.lengthCtr === 0;
        if (trigger) this.triggerNoise();
        if (wasZero && trigger && lenEn && (this.divDivider & 1)) {
          if (this.ch4.lengthCtr > 0) this.ch4.lengthCtr--;
        } else if (lenEn && !prev && (this.divDivider & 1) && this.ch4.lengthCtr > 0) {
          this.ch4.lengthCtr--;
          if (this.ch4.lengthCtr === 0) {
            if (trigger) this.ch4.lengthCtr = 63;
            else this.ch4.enabled = false;
          }
        }
        this.ch4.lengthEnabled = lenEn;
        break;
      }
      case 0xff24: {
        this.volL = (v >> 4) & 0x07;
        this.vinL = (v >> 7) & 0x01;
        this.volR = v & 0x07;
        this.vinR = (v >> 3) & 0x01;
        break;
      }
      case 0xff25: break;
      case 0xff26: {
        const en = !!(v & 0x80);
        if (!en) {
          this.masterEnable = false;
          this.ch1.enabled = false; this.ch2.enabled = false; this.ch3.enabled = false; this.ch4.enabled = false;
          this.regs.fill(0);
          this.frameSeqStep = 0; this.frameSeqCycles = 0; this.divDivider = 0;
        } else if (!this.masterEnable) {
          this.masterEnable = true;
          this.frameSeqStep = 0; this.frameSeqCycles = 0; this.divDivider = 0;
          this.ch1.dutyPos = 0; this.ch2.dutyPos = 0; this.ch3.sampleIdx = 0; this.ch4.lfsr = 0x7fff;
        }
        break;
      }
    }
  }

  private triggerPulse1(): void {
    const ch = this.ch1;
    if (ch.lengthCtr === 0) ch.lengthCtr = 64;
    if (!ch.dacEnabled) { ch.enabled = false; return; }
    ch.enabled = true;
    ch.freqTimer = (2048 - ch.freq) * 4;
    ch.envTimer = ch.envPeriod === 0 ? 8 : ch.envPeriod;
    ch.volume = ch.envVol;
    ch.shadowFreq = ch.freq;
    ch.sweepTimer = ch.sweepPeriod === 0 ? 8 : ch.sweepPeriod;
    ch.sweepCount = (ch.sweepPeriod ^ 7) & 7;
    ch.sweepAddend = 0;
    ch.completedAddend = 0;
    ch.restartHold = 0;
    ch.calcCount = 0;
    if (ch.sweepPeriod === 0 && ch.sweepShift === 0 && ch.freq === 1023) ch.deferDisable = 16;
    else ch.deferDisable = 0;
    ch.sweepEnabled = ch.sweepPeriod !== 0 || ch.sweepShift !== 0;
    (this as any)._sweepNegUsed = false;
    if (ch.sweepShift > 0) {
      let delta = ch.shadowFreq >> ch.sweepShift;
      if (ch.sweepNeg) {
        (this as any)._sweepNegUsed = true;
        ch.sweepAddend = delta ^ 0x7FF;
        ch.completedAddend = ch.sweepAddend;
        ch.calcCount = 1;
      } else {
        ch.sweepAddend = delta;
        ch.completedAddend = delta;
        ch.calcCount = 1;
        if (ch.shadowFreq + delta > 2047) ch.enabled = false;
      }
    } else {
      ch.sweepAddend = 0;
      ch.completedAddend = 0;
    }
  }
  private triggerPulse2(): void {
    const ch = this.ch2;
    if (ch.lengthCtr === 0) ch.lengthCtr = 64;
    if (!ch.dacEnabled) { ch.enabled = false; return; }
    ch.enabled = true;
    ch.freqTimer = (2048 - ch.freq) * 4;
    ch.envTimer = ch.envPeriod === 0 ? 8 : ch.envPeriod;
    ch.volume = ch.envVol;
    ch.dutyPos = 0;
  }
  private triggerWave(): void {
    const w = this.ch3;
    if (w.lengthCtr === 0) w.lengthCtr = 256;
    if (!w.dacEnabled) { w.enabled = false; return; }
    w.enabled = true;
    w.freqTimer = (2048 - w.freq) * 2;
    w.sampleIdx = 0;
  }
  private triggerNoise(): void {
    const n = this.ch4;
    if (n.lengthCtr === 0) n.lengthCtr = 64;
    if (!n.dacEnabled) { n.enabled = false; return; }
    n.enabled = true;
    n.envTimer = n.envPeriod === 0 ? 8 : n.envPeriod;
    n.volume = n.envVol;
    n.lfsr = 0x7fff;
  }

  getChannelDebug(channel: 1|2|3|4): any {
    switch(channel) {
      case 1: return { enabled: this.ch1.enabled, freq: this.ch1.freq, vol: this.ch1.volume, dutyPos: this.ch1.dutyPos };
      case 2: return { enabled: this.ch2.enabled, freq: this.ch2.freq, vol: this.ch2.volume };
      case 3: return { enabled: this.ch3.enabled, freq: this.ch3.freq, sampleIdx: this.ch3.sampleIdx };
      case 4: return { enabled: this.ch4.enabled, lfsr: this.ch4.lfsr, vol: this.ch4.volume };
    }
  }
  serialize(): unknown {
    return {
      regs: Array.from(this.regs), waveRam: Array.from(this.waveRam),
      frameSeqStep: this.frameSeqStep, frameSeqCycles: this.frameSeqCycles, divDivider: this.divDivider,
      ch1: { ...this.ch1 }, ch2: { ...this.ch2 },
      ch3: { enabled: this.ch3.enabled, dacEnabled: this.ch3.dacEnabled, lengthLoad: this.ch3.lengthLoad, lengthCtr: this.ch3.lengthCtr, lengthEnabled: this.ch3.lengthEnabled, volumeCode: this.ch3.volumeCode, freq: this.ch3.freq, freqTimer: this.ch3.freqTimer, sampleIdx: this.ch3.sampleIdx, waveRam: Array.from(this.ch3.waveRam) },
      ch4: { ...this.ch4 }, masterEnable: this.masterEnable,
    };
  }
  deserialize(s: any): void {
    if (s.regs) this.regs.set(s.regs);
    if (s.waveRam) this.waveRam.set(s.waveRam);
    this.frameSeqStep = s.frameSeqStep ?? 0;
    this.frameSeqCycles = s.frameSeqCycles ?? 0;
    this.divDivider = s.divDivider ?? 0;
    if (s.ch1) Object.assign(this.ch1, s.ch1);
    if (s.ch2) Object.assign(this.ch2, s.ch2);
    if (s.ch3) {
      this.ch3.enabled = s.ch3.enabled; this.ch3.dacEnabled = s.ch3.dacEnabled;
      this.ch3.lengthLoad = s.ch3.lengthLoad; this.ch3.lengthCtr = s.ch3.lengthCtr;
      this.ch3.lengthEnabled = s.ch3.lengthEnabled; this.ch3.volumeCode = s.ch3.volumeCode;
      this.ch3.freq = s.ch3.freq; this.ch3.freqTimer = s.ch3.freqTimer;
      this.ch3.sampleIdx = s.ch3.sampleIdx;
      if (s.ch3.waveRam) this.ch3.waveRam.set(s.ch3.waveRam);
    }
    if (s.ch4) Object.assign(this.ch4, s.ch4);
    this.masterEnable = s.masterEnable ?? true;
  }
}
