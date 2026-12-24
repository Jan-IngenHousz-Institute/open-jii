import type { DeviceIdentity, IDeviceDriver } from "@repo/iot";

/** Options shared by callers of any connected-device command executor. */
export interface DeviceCommandExecuteOptions {
  /** Override the response timeout (ms) for this command. */
  timeoutMs?: number;
  /**
   * Background/maintenance commands stay out of measurement-facing UI state.
   * Implementations may otherwise treat them like normal commands.
   */
  background?: boolean;
}

/** Transport-level progress for an in-flight device command. */
export interface DeviceCommandProgress {
  phase: "sent" | "receiving";
  chunks: number;
  bytes: number;
  elapsedMs: number;
  lastEventAt: number;
}

export type DeviceCommandProgressListener = (progress: DeviceCommandProgress) => void;

/** Device-level command boundary consumed by connection and measurement state. */
export interface DeviceCommandExecutor {
  execute(
    command: string | object,
    options?: DeviceCommandExecuteOptions,
  ): Promise<string | object>;
  cancel(): Promise<void>;
  /** Best-effort identification; callers must tolerate rejection. */
  getIdentity(): Promise<DeviceIdentity>;
  /** The serial a unit names only when asked over INFO; undefined for a family that cannot answer. */
  readSerialOverInfo(): Promise<string | undefined>;
  onProgress(listener: DeviceCommandProgressListener): () => void;
  /**
   * The driver the handshake bound, for the shared calibration engine, which speaks the
   * driver's own results and options. Rejects for a unit that is not a real device.
   */
  calibrationDriver(): Promise<IDeviceDriver>;
  destroy(): Promise<void>;
}
