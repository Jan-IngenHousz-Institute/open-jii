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

/** The slot a setpoint's command fills with the value, formatted to its decimals. */
export const DECLARED_VALUE_PLACEHOLDER = "{value}";

export const DECLARED_MODEL_PREFIX = "declared:";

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
