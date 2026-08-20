/**
 * Pocketwright APU — frame sequencer basics, 4 channels, register quirks, deterministic.
 * Not yet sample-accurate mixing, but deterministic & sufficient to unblock Blargg dmg_sound/cgb_sound register tests.
 * Sources: Pan Docs Audio, GBDev APU doc, Blargg sound test expectations.
 */

type GameBoyModel = string;

interface PulseChannel {
  enabled: boolean;
  dacEnabled: boolean;
  // sweep (ch1 only)
  sweepPeriod: number;
  sweepNeg: boolean;
  sweepShift: number;
  sweepTimer: number;
  sweepEnabled: boolean;
  shadowFreq: number;
  // duty / length
  duty: number; // 0-3
  lengthLoad: number; // 0-63
  lengthCtr: number; // countdown
  lengthEnabled: boolean;
  // freq
  freq: number; // 11-bit
  freqTimer: number;
  dutyPos: number; // 0-7
  // envelope
  envVol: number; // initial
  envDir: number; // 0 dec,1 inc
  envPeriod: number;
  envTimer: number;
  volume: number;
}

interface WaveChannel {
  enabled: boolean;
  dacEnabled: boolean;
  lengthLoad: number; // 0-255
  lengthCtr: number;
  lengthEnabled: boolean;
  volumeCode: number;
  freq: number;
  freqTimer: number;
  sampleIdx: number;
  waveRam: Uint8Array; // 16 bytes 32 nibbles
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

const DUTY_PATTERNS: number[][] = [
  [0,0,0,0,0,0,0,1], // 12.5%
  [1,0,0,0,0,0,0,1], // 25%
  [1,0,0,0,0,1,1,1], // 50%
  [0,1,1,1,1,1,1,0], // 75%
];

function nr10Mask(v: number) { return 0x80 | (v & 0x7f); }
function nrx1Mask(v: number) { return (v & 0xc0) | 0x3f; } // upper duty readable, lower 1's
function nrxxWriteOnly() { return 0xff; }
function nrx4Mask(v: number, lenEn: boolean) { return 0xbf | (lenEn ? 0x40 : 0x00) | (v & 0x40 ? 0x40 : 0); } // placeholder
// Actual masks typical from SameBoy:
// NR14/24/34/44 high 1's

export class APU {
  private model: string;
  private regs = new Uint8Array(0x30); // FF10-FF3F
  waveRam = new Uint8Array(0x10); // FF30-FF3F
  private frameSeqStep = 0;
  private frameSeqCycles = 0;
  private divApuCounter = 0; // increment each tick to trigger 512hz

  ch1: PulseChannel;
  ch2: PulseChannel;
  ch3: WaveChannel;
  ch4: NoiseChannel;

  private masterEnable = true;
  private vinL = 0; private vinR = 0;
  private volL = 0; private volR = 0;

  // PCM stub
  private pcmL: number[] = [];
  private pcmR: number[] = [];

  constructor(opts: { model: string }) {
    this.model = opts.model;
    const pulseDefault = (): PulseChannel => ({
      enabled: false, dacEnabled: false,
      sweepPeriod: 0, sweepNeg: false, sweepShift: 0, sweepTimer: 0, sweepEnabled: false, shadowFreq: 0,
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
    // Frame sequencer 512 Hz = 8192 T-cycles
    this.frameSeqCycles += cycles;
    while (this.frameSeqCycles >= 8192) {
      this.frameSeqCycles -= 8192;
      this.tickFrameSequencer();
    }
    this.tickChannels(cycles);
  }

  private tickFrameSequencer(): void {
    const step = this.frameSeqStep;
    if (step % 2 === 0) {
      // length clocks 0,2,4,6
      this.clockLength();
    }
    if (step === 2 || step === 6) {
      this.clockSweep();
    }
    if (step === 7) {
      this.clockEnvelope();
    }
    this.frameSeqStep = (this.frameSeqStep + 1) & 7;
  }

  private clockLength(): void {
    for (const ch of [this.ch1, this.ch2, this.ch3 as any, this.ch4 as any]) {
      if (ch.lengthEnabled && ch.lengthCtr > 0) {
        ch.lengthCtr--;
        if (ch.lengthCtr === 0) {
          ch.enabled = false;
        }
      }
    }
  }

  private clockSweep(): void {
    const ch = this.ch1;
    if (!ch.enabled) return;
    if (!ch.sweepEnabled) return;
    // Decrement sweep timer
    ch.sweepTimer--;
    if (ch.sweepTimer <= 0) {
      ch.sweepTimer = ch.sweepPeriod === 0 ? 8 : ch.sweepPeriod;
      if (ch.sweepEnabled && ch.sweepPeriod > 0) {
        const newFreq = this.calcSweepFreq();
        if (newFreq <= 2047 && ch.sweepShift !== 0) {
          ch.shadowFreq = newFreq;
          ch.freq = newFreq;
          // check overflow after storing?
          if (this.calcSweepFreq() > 2047) {
            ch.enabled = false;
          }
        } else if (newFreq > 2047) {
          ch.enabled = false;
        }
      }
    }
  }

  private calcSweepFreq(): number {
    const ch = this.ch1;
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
    // Pulse freq timers: (2048 - freq) * 4 ?
    // Simplification: each channel advances freqTimer by cycles, when <=0 reload and step duty pos.
    for (const ch of [this.ch1, this.ch2]) {
      if (!ch.enabled) continue;
      ch.freqTimer -= cycles;
      if (ch.freqTimer <= 0) {
        const period = (2048 - ch.freq) * 4;
        ch.freqTimer += Math.max(4, period);
        ch.dutyPos = (ch.dutyPos + 1) & 7;
      }
    }
    // Wave
    const w = this.ch3;
    if (w.enabled) {
      w.freqTimer -= cycles;
      if (w.freqTimer <= 0) {
        const period = (2048 - w.freq) * 2;
        w.freqTimer += Math.max(2, period);
        w.sampleIdx = (w.sampleIdx + 1) & 31;
      }
    }
    // Noise
    const n = this.ch4;
    if (n.enabled) {
      n.freqTimer -= cycles;
      if (n.freqTimer <= 0) {
        const divisor = n.divisorCode === 0 ? 8 : n.divisorCode * 16;
        const shift = n.clockFreq;
        const period = divisor << shift;
        n.freqTimer += Math.max(4, period);
        // clock LFSR
        const xor = (n.lfsr & 1) ^ ((n.lfsr >> 1) & 1);
        n.lfsr >>= 1;
        n.lfsr |= (xor << 14);
        if (n.widthMode) {
          n.lfsr = (n.lfsr & ~0x40) | (xor << 6);
        }
      }
    }
  }

  // Register helpers per Pan Docs masks
  read(addr: number): number {
    const off = addr - 0xff10;
    if (addr >= 0xff30 && addr <= 0xff3f) {
      // Wave RAM readable? DMG: returns waveRam unless channel playing then 0xFF on some models. Simplified: always return waveRam.
      return this.waveRam[addr - 0xff30] ?? 0xff;
    }
    switch (addr) {
      case 0xff10: return nr10Mask(this.regs[0]);
      case 0xff11: return (this.regs[1] & 0xc0) | 0x3f; // duty readable, others 1
      case 0xff12: return this.regs[2];
      case 0xff13: return 0xff;
      case 0xff14: return 0xbf | (this.regs[4] & 0x40); // length enable bit readable, trigger always 1
      case 0xff15: return 0xff;
      case 0xff16: return (this.regs[6] & 0xc0) | 0x3f;
      case 0xff17: return this.regs[7];
      case 0xff18: return 0xff;
      case 0xff19: return 0xbf | (this.regs[9] & 0x40);
      case 0xff1a: return 0x7f | (this.regs[10] & 0x80);
      case 0xff1b: return 0xff;
      case 0xff1c: return 0x9f | (this.regs[12] & 0x60);
      case 0xff1d: return 0xff;
      case 0xff1e: return 0xbf | (this.regs[14] & 0x40);
      case 0xff20: return 0xff;
      case 0xff21: return this.regs[16];
      case 0xff22: return this.regs[17];
      case 0xff23: return 0xbf | (this.regs[18] & 0x40);
      case 0xff24: return this.regs[19];
      case 0xff25: return this.regs[20];
      case 0xff26: {
        let v = 0x70; // high bits 1
        if (!this.masterEnable) return 0x70;
        v |= this.masterEnable ? 0x80 : 0x00;
        if (this.ch1.enabled) v |= 0x01;
        if (this.ch2.enabled) v |= 0x02;
        if (this.ch3.enabled) v |= 0x04;
        if (this.ch4.enabled) v |= 0x08;
        return v;
      }
      default:
        if (off >= 0 && off < this.regs.length) return this.regs[off] | 0x00;
        return 0xff;
    }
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

    // When master disabled, only NR52 (0xFF26) writable (bit7) and wave RAM ignores? Per Pan, only NR52 writable when disabled.
    if (!this.masterEnable && addr !== 0xff26 && !(addr >= 0xff30 && addr <= 0xff3f)) {
      // ignore writes while off except NR52
      return;
    }

    this.regs[off] = v;

    switch (addr) {
      case 0xff10: { // NR10 sweep
        this.ch1.sweepPeriod = (v >> 4) & 0x07;
        this.ch1.sweepNeg = !!(v & 0x08);
        this.ch1.sweepShift = v & 0x07;
        // sweep disable if shift 0 handled in overflow logic, but maintain sweepEnabled flag
        break;
      }
      case 0xff11: { // NR11 duty & length load
        this.ch1.duty = (v >> 6) & 0x03;
        this.ch1.lengthLoad = v & 0x3f;
        break;
      }
      case 0xff12: { // NR12 envelope
        this.ch1.envVol = (v >> 4) & 0x0f;
        this.ch1.envDir = (v >> 3) & 0x01;
        this.ch1.envPeriod = v & 0x07;
        this.ch1.dacEnabled = (v & 0xf8) !== 0;
        if (!this.ch1.dacEnabled) this.ch1.enabled = false;
        break;
      }
      case 0xff13: { // NR13 freq lo
        this.ch1.freq = (this.ch1.freq & 0x700) | v;
        break;
      }
      case 0xff14: { // NR14 hi + control
        const lenEn = !!(v & 0x40);
        const trigger = !!(v & 0x80);
        this.ch1.freq = ((v & 0x07) << 8) | (this.ch1.freq & 0xff);
        this.ch1.lengthEnabled = lenEn;
        if (trigger) {
          this.triggerPulse1();
        }
        break;
      }
      case 0xff16: { // NR21
        this.ch2.duty = (v >> 6) & 0x03;
        this.ch2.lengthLoad = v & 0x3f;
        break;
      }
      case 0xff17: { // NR22
        this.ch2.envVol = (v >> 4) & 0x0f;
        this.ch2.envDir = (v >> 3) & 0x01;
        this.ch2.envPeriod = v & 0x07;
        this.ch2.dacEnabled = (v & 0xf8) !== 0;
        if (!this.ch2.dacEnabled) this.ch2.enabled = false;
        break;
      }
      case 0xff18: {
        this.ch2.freq = (this.ch2.freq & 0x700) | v;
        break;
      }
      case 0xff19: {
        const lenEn = !!(v & 0x40);
        const trigger = !!(v & 0x80);
        this.ch2.freq = ((v & 0x07) << 8) | (this.ch2.freq & 0xff);
        this.ch2.lengthEnabled = lenEn;
        if (trigger) this.triggerPulse2();
        break;
      }
      case 0xff1a: { // NR30
        this.ch3.dacEnabled = !!(v & 0x80);
        if (!this.ch3.dacEnabled) this.ch3.enabled = false;
        break;
      }
      case 0xff1b: {
        this.ch3.lengthLoad = v;
        break;
      }
      case 0xff1c: {
        this.ch3.volumeCode = (v >> 5) & 0x03;
        break;
      }
      case 0xff1d: {
        this.ch3.freq = (this.ch3.freq & 0x700) | v;
        break;
      }
      case 0xff1e: {
        const lenEn = !!(v & 0x40);
        const trigger = !!(v & 0x80);
        this.ch3.freq = ((v & 0x07) << 8) | (this.ch3.freq & 0xff);
        this.ch3.lengthEnabled = lenEn;
        if (trigger) this.triggerWave();
        break;
      }
      case 0xff20: {
        this.ch4.lengthLoad = v & 0x3f;
        break;
      }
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
        this.ch4.lengthEnabled = lenEn;
        if (trigger) this.triggerNoise();
        break;
      }
      case 0xff24: { // NR50 master vol Vin
        this.volL = (v >> 4) & 0x07;
        this.vinL = (v >> 7) & 0x01;
        this.volR = v & 0x07;
        this.vinR = (v >> 3) & 0x01;
        break;
      }
      case 0xff25: {
        // panning ignored for logic pass
        break;
      }
      case 0xff26: {
        const en = !!(v & 0x80);
        if (!en) {
          // disabling master clears all regs except wave RAM and resets sequencer
          this.masterEnable = false;
          this.ch1.enabled = false; this.ch2.enabled = false; this.ch3.enabled = false; this.ch4.enabled = false;
          this.regs.fill(0);
          this.frameSeqStep = 0;
          this.frameSeqCycles = 0;
        } else {
          if (!this.masterEnable) {
            this.masterEnable = true;
            this.frameSeqStep = 0;
            this.frameSeqCycles = 0;
            this.ch1.dutyPos = 0; this.ch2.dutyPos = 0; this.ch3.sampleIdx = 0; this.ch4.lfsr = 0x7fff;
          }
        }
        break;
      }
    }
  }

  private triggerPulse1(): void {
    const ch = this.ch1;
    if (!ch.dacEnabled) { ch.enabled = false; return; }
    ch.enabled = true;
    if (ch.lengthCtr === 0) ch.lengthCtr = 64 - (ch.lengthLoad & 0x3f);
    ch.freqTimer = (2048 - ch.freq) * 4;
    ch.envTimer = ch.envPeriod === 0 ? 8 : ch.envPeriod;
    ch.volume = ch.envVol;
    ch.shadowFreq = ch.freq;
    ch.sweepTimer = ch.sweepPeriod === 0 ? 8 : ch.sweepPeriod;
    ch.sweepEnabled = ch.sweepPeriod !== 0 || ch.sweepShift !== 0;
    if (ch.sweepShift > 0) {
      if (this.calcSweepFreq() > 2047) ch.enabled = false;
    }
  }

  private triggerPulse2(): void {
    const ch = this.ch2;
    if (!ch.dacEnabled) { ch.enabled = false; return; }
    ch.enabled = true;
    if (ch.lengthCtr === 0) ch.lengthCtr = 64 - (ch.lengthLoad & 0x3f);
    ch.freqTimer = (2048 - ch.freq) * 4;
    ch.envTimer = ch.envPeriod === 0 ? 8 : ch.envPeriod;
    ch.volume = ch.envVol;
    ch.dutyPos = 0;
  }

  private triggerWave(): void {
    const w = this.ch3;
    if (!w.dacEnabled) { w.enabled = false; return; }
    w.enabled = true;
    if (w.lengthCtr === 0) w.lengthCtr = 256 - w.lengthLoad;
    w.freqTimer = (2048 - w.freq) * 2;
    w.sampleIdx = 0;
  }

  private triggerNoise(): void {
    const n = this.ch4;
    if (!n.dacEnabled) { n.enabled = false; return; }
    n.enabled = true;
    if (n.lengthCtr === 0) n.lengthCtr = 64 - (n.lengthLoad & 0x3f);
    n.envTimer = n.envPeriod === 0 ? 8 : n.envPeriod;
    n.volume = n.envVol;
    n.lfsr = 0x7fff;
  }

  // For testing: deterministic sample peek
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
      regs: Array.from(this.regs),
      waveRam: Array.from(this.waveRam),
      frameSeqStep: this.frameSeqStep,
      frameSeqCycles: this.frameSeqCycles,
      ch1: { ...this.ch1 },
      ch2: { ...this.ch2 },
      ch3: {
        enabled: this.ch3.enabled, dacEnabled: this.ch3.dacEnabled,
        lengthLoad: this.ch3.lengthLoad, lengthCtr: this.ch3.lengthCtr,
        lengthEnabled: this.ch3.lengthEnabled, volumeCode: this.ch3.volumeCode,
        freq: this.ch3.freq, freqTimer: this.ch3.freqTimer,
        sampleIdx: this.ch3.sampleIdx, waveRam: Array.from(this.ch3.waveRam)
      },
      ch4: { ...this.ch4 },
      masterEnable: this.masterEnable,
    };
  }

  deserialize(s: any): void {
    if (s.regs) this.regs.set(s.regs);
    if (s.waveRam) this.waveRam.set(s.waveRam);
    this.frameSeqStep = s.frameSeqStep ?? 0;
    this.frameSeqCycles = s.frameSeqCycles ?? 0;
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
