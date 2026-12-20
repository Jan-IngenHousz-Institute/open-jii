import type { DeviceNameRule } from "./device-name.ts";
import type { CaptureResult, SeriesCell, SeriesRow, SetpointValue } from "./types.ts";

/** How a procedure reaches the person at the bench; the interpreter never draws anything. */

/**
 * Raised when a procedure stops early, carrying everything it captured: a rig fault
 * twenty minutes in must not discard the sweeps that already succeeded.
 */
export class ProcedureAborted extends Error {
  constructor(
    readonly reason: Error,
    readonly partial: CaptureResult,
  ) {
    super(`Procedure aborted: ${reason.message}`);
    this.name = "ProcedureAborted";
  }
}

/** Raised when the operator declines a gated step. */
export class ProcedureDeclined extends Error {
  constructor(readonly prompt: string) {
    super(`Operator declined: ${prompt}`);
    this.name = "ProcedureDeclined";
  }
}

/** Raised when a rig cannot satisfy a step the procedure requires. */
export class ProcedureRigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProcedureRigError";
  }
}

/** Raised when the caller's signal stops a run between two things it was about to do. */
export class ProcedureStopped extends Error {
  constructor() {
    super("The run was stopped");
    this.name = "ProcedureStopped";
  }
}

/** Raised before anything reaches the bench when the device's name cannot be written as it is. */
export class DeviceNameRefused extends Error {
  constructor(
    readonly rule: DeviceNameRule,
    readonly maxLength: number,
  ) {
    super(`The device's name cannot be written to the unit: ${rule}`);
    this.name = "DeviceNameRefused";
  }
}

/** The values of a `UNIT_NAME_MISMATCH`: the name written and the one the unit read back. */
export interface UnitNameMismatchDetails {
  registeredName: string;
  unitName: string;
}

/** The unit read back another name than the one written; carries its reason code and values. */
export class UnitNameMismatch extends Error {
  readonly code = "UNIT_NAME_MISMATCH";

  constructor(readonly details: UnitNameMismatchDetails) {
    super(`The unit holds the name "${details.unitName}", not "${details.registeredName}"`);
    this.name = "UnitNameMismatch";
  }
}

/** A name about to be written onto the unit, beside the one it holds now. */
export interface NameChange {
  name: string;
  /** Undefined when the unit reported none. */
  current: string | undefined;
}

/**
 * What the run does by itself the moment a prompt is answered: the columns it reads from
 * instruments next, in order, up to the next thing it has to ask for. An operator who
 * cannot see this assumes the device is read at some later prompt and sets up too late.
 */
export interface PromptNext {
  reads: string[];
}

export interface OperatorPort {
  /** When `confirm` is set the operator must type that exact token; returning false declines the step. */
  acknowledge(prompt: string, confirm?: string, next?: PromptNext): Promise<boolean>;

  /** Ask for a value the rig cannot measure, such as a handheld meter reading. */
  readValue(prompt: string, type: "number" | "text", next?: PromptNext): Promise<number | string>;

  /**
   * Offer a reading the operator just produced by hand. Returning false takes the point
   * again, which is what someone at a manual bench does when a filter slipped or the
   * reference had not settled. Only points the operator drives are offered: nobody is
   * standing over an automated sweep.
   */
  confirmReading(reading: OperatorReading): Promise<boolean>;

  /** Returning false ends the run with nothing written. */
  confirmName(change: NameChange): Promise<boolean>;
}

/** One captured point, offered back to the operator who produced it. */
export interface OperatorReading {
  series: string;
  /** The setpoint this point was taken at; a read step outside a sweep has none. */
  stimulus: SeriesCell | undefined;
  row: SeriesRow;
}

/** Progress a wizard renders while a procedure runs. */
export type ProcedureProgress =
  | { kind: "step"; index: number; total: number; description: string }
  | { kind: "setpoint"; series: string; index: number; total: number; value: SetpointValue }
  /**
   * One point, the moment it is kept. `series` only reports a count once the whole series is
   * in, which is too late to watch a sweep take shape; a caller drawing the curve as it is
   * measured needs the reading itself.
   */
  | { kind: "row"; series: string; index: number; row: SeriesRow }
  | { kind: "series"; series: string; rows: number }
  | { kind: "skipped"; series: string; reason: string }
  | { kind: "retake"; series: string; index: number; attempt: number };
