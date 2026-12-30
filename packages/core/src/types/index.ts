export type GameBoyModel = "DMG" | "CGB" | "SGB";

export interface SerializedState {
  version: number;
  model: GameBoyModel;
  cpu: unknown;
  bus: unknown;
  ppu: unknown;
  timer: unknown;
  apu: unknown;
  cartridge: unknown;
  joypad: unknown;
  sgb?: unknown;
  cycles: number;
}

export interface AccuracyResult {
  suite: string;
  rom: string;
  model: GameBoyModel;
  passed: boolean;
  reason?: string;
  cycles?: number;
  details?: Record<string, unknown>;
}

export interface AccuracySummary {
  date: string;
  commit: string;
  model: GameBoyModel;
  totals: Record<string, { passed: number; failed: number; total: number }>;
  overall: { passed: number; failed: number; total: number; accuracy: number };
  results: AccuracyResult[];
}

export interface InputRecording {
  seed: number;
  model: GameBoyModel;
  romHash: string;
  frames: Array<{
    frameIndex: number;
    inputs: Array<{ type: "press" | "release"; button: string; durationFrames?: number }>;
  }>;
}

/** Joypad buttons accepted by GameBoy.press/release (case-insensitive). */
export type Button = "a" | "b" | "start" | "select" | "up" | "down" | "left" | "right";
