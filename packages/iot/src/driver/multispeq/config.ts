/**
 * MultispeQ Driver Configuration
 *
 * MultispeQ devices communicate via Bluetooth Classic or USB Serial only (no BLE support).
 * Commands are sent as strings terminated with \r\n.
 * Responses are newline-terminated, with an 8-character checksum appended before the newline.
 */

/** MultispeQ serial port defaults (for USB Serial connections) */
export const MULTISPEQ_SERIAL_DEFAULTS = {
  baudRate: 115200,
  dataBits: 8 as const,
  stopBits: 1 as const,
  parity: "none" as const,
} as const;

/** MultispeQ transport configuration */
export interface MultispeqTransportConfig {
  /** Serial port settings (for USB Serial connections) */
  serial?: {
    baudRate: number;
    dataBits?: 7 | 8;
    stopBits?: 1 | 2;
    parity?: "none" | "even" | "odd";
  };

  /** Response timeout in milliseconds (default: 60000 — 1 min) */
  timeout?: number;
}

/** MultispeQ framing constants */
export const MULTISPEQ_FRAMING = {
  /** Command line ending */
  LINE_ENDING: "\r\n",

  /** Length of checksum appended to responses */
  CHECKSUM_LENGTH: 8,

  DEFAULT_TIMEOUT: 60_000,

  /**
   * What one identity question may take during connect. The console default is sized for
   * a measurement; the firmware answers `device_info` without a line ending, so that
   * question always runs to its deadline and the fallback must not run to the default's.
   */
  IDENTITY_TIMEOUT: 5_000,

  /**
   * What a reply that ends on its closing brace may take when the caller sets no deadline.
   * It completes as soon as its JSON does, so this only bounds a reply that never finishes.
   */
  BRACE_ENDED_TIMEOUT: 5_000,

  /** Settle after a write the firmware does not answer, so the next one is not sent on top of it. */
  SILENT_WRITE_SETTLE_MS: 50,
} as const;

/** Supported MultispeQ transport types */
export type MultispeqTransportType = "bluetooth-classic" | "usb";

/**
 * Shared transport-support registry for all device types.
 * Re-exported for convenience; see core/types.ts for per-device entries.
 */
export { DEVICE_TRANSPORT_SUPPORT } from "../../core/types.ts";
