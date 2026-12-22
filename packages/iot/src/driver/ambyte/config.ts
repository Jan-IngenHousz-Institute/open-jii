/** Ambyte serial defaults (ESP32-S3 USB-Serial-JTAG console; the baud rate is nominal). */
export const AMBYTE_SERIAL_DEFAULTS = {
  baudRate: 115200,
  dataBits: 8,
  stopBits: 1,
  parity: "none",
} as const;

/** Console v1 and framed service v1 of the firmware's docs/usb-maintenance.md. */
export const AMBYTE_FRAMING = {
  PROMPT: "ambyte> ",
  /** The flash GUI ends every console line, and every nudge, with CRLF. */
  CONSOLE_LINE_ENDING: "\r\n",
  /** Service entry and every frame end with a bare LF; CR is a framing error in service. */
  SERVICE_LINE_ENDING: "\n",
  /** A whole console request, newline included, that the 256-byte USB RX buffer takes safely. */
  CONSOLE_LINE_MAX: 224,
  /** Request frame bound, LF included. */
  SERVICE_LINE_MAX: 248,
  /** Response frame bound, LF included. */
  SERVICE_FRAME_MAX: 1043,
  SERVICE_JSON_MAX: 1024,
  /** Plain output tolerated between `svc` and its ready frame. */
  SERVICE_ENTRY_MAX_BYTES: 8192,
  /** After an open or reset the console can take 20 to 35 s to print its prompt. */
  CONSOLE_READY_TIMEOUT: 45_000,
  /** Empty-line nudge interval while waiting for the prompt. */
  NUDGE_INTERVAL_MS: 1_000,
  /** Quiet the line must keep before a console command, so a late prompt cannot end its reply. */
  SETTLE_MS: 100,
  SETTLE_MAX_MS: 1_000,
  /** Per-command wait for the prompt that follows a reply. */
  DEFAULT_TIMEOUT: 5_000,
  /** Client wait for one service response; past it the outcome is unknown. */
  SERVICE_TIMEOUT: 5_000,
  /** Printed by the ESP-IDF console after a handler that returned nonzero. */
  FAILURE_MARK: "Command returned non-zero error code",
  /** The whole reply of an image that does not know the command. */
  UNRECOGNIZED: "Unrecognized command",
} as const;

/** linenoise's refresh and hint sequences, removed before a reply is read. */
export const AMBYTE_ESCAPE_SEQUENCE = new RegExp(
  `${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`,
  "g",
);

export interface AmbyteDriverConfig {
  /** Per-command wait for the prompt in ms (default 5000). */
  timeoutMs?: number;
  /** Wait for one service response in ms (default 5000). */
  serviceTimeoutMs?: number;
  /** How long `waitForConsole()` waits for the prompt by default, in ms (default 45000). */
  consoleReadyTimeoutMs?: number;
  /** Empty-line nudge interval while waiting for the prompt, in ms (default 1000). */
  nudgeIntervalMs?: number;
  /** Quiet the line keeps before each console command, in ms (default 100). */
  settleMs?: number;
}
