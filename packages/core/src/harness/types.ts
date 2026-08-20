/**
 * Harness types — SuiteRunner plugin interface per Phase 2b spec.
 */
export type GameBoyModel = "DMG" | "CGB" | "SGB" | "MGB";

export interface SuiteRunResult {
  passed: boolean;
  details?: string;
  cycles?: number;
  frames?: number;
  serial?: string;
  registers?: Record<string, number>;
  framebufferHash?: string;
  reason?: string;
  skipped?: boolean;
  skipReason?: string;
}

export interface SuiteRunner {
  name: string;
  models: GameBoyModel[]; // which models this suite supports
  detect(romPath: string): boolean;
  run(romBytes: Uint8Array, model: GameBoyModel, romPath: string): Promise<SuiteRunResult>;
}

export interface DiscoveredRom {
  path: string; // absolute
  rel: string; // relative for display
  suite: string; // inferred from runner or folder
  model: GameBoyModel;
  bytes: Uint8Array;
}
