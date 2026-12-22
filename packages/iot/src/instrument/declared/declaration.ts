/**
 * A bench instrument a lab declares as data instead of a class. Mirrors the calibration
 * contract's declaration revision, which this package cannot import.
 */
import type { InstrumentReading, InstrumentSetpoint } from "../interface.ts";

export type DeclaredLineEnding = "lf" | "crlf" | "cr";

export const DECLARED_LINE_ENDINGS: Readonly<Record<DeclaredLineEnding, string>> = {
  lf: "\n",
  crlf: "\r\n",
  cr: "\r",
};

/**
 * The identity command on a line of its own. A probe before it can leave a partial line in the
 * instrument's input, as the MicroPython raw-REPL byte does, and the command would be read fused
 * onto it; the line ending sent first closes that line.
 */
export function declaredIdentityPayload(command: string, lineEnding: DeclaredLineEnding): string {
  const ending = DECLARED_LINE_ENDINGS[lineEnding];
  return `${ending}${command}${ending}`;
}

/** The slot a setpoint's command fills with the value, formatted to its decimals. */
export const DECLARED_VALUE_PLACEHOLDER = "{value}";

export const DECLARED_MODEL_PREFIX = "declared:";

/** How long a port stays silent after a complete line before its answer counts as whole. */
export const DECLARED_REPLY_QUIET_MS = 150;

/**
 * The complete lines of what a port sent back, trimmed, without blank lines or an echo of the
 * command. A line still arriving is left out.
 */
export function declaredReplyLines(transcript: string, command: string): string[] {
  const sent = command.trim();
  return transcript
    .split(/\r\n|\r|\n/)
    .slice(0, -1)
    .map((line) => line.trim())
    .filter((line) => line !== "" && line !== sent);
}

export interface DeclaredSetpoint extends InstrumentSetpoint {
  readonly command: string;
  readonly decimals: number;
}

export interface DeclaredReading extends InstrumentReading {
  readonly command: string;

  /** A regular expression whose one capture group holds the number in the reply. */
  readonly pattern: string;
}

export interface BenchInstrumentDeclaration {
  readonly declarationId: string;
  readonly name: string;
  readonly identityCommand: string;
  readonly identityText: string;
  readonly baudRate: number;
  readonly lineEnding: DeclaredLineEnding;
  readonly setpoints: readonly DeclaredSetpoint[];
  readonly readings: readonly DeclaredReading[];
  readonly safeCommand: string;
}
