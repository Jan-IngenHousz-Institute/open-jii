/**
 * The capture procedure as this package executes it: a structural mirror of the
 * contract's zCaptureProcedure, since this package has no dependencies. Shared fixtures guard the two.
 */

export const DUT_ROLE = "dut";

/** Reserved column carrying the setpoint on every sweep row. */
export const SWEEP_STIMULUS_COLUMN = "stimulus";

/** Filled from the device's record, in a command sent to the device under test. */
export const DEVICE_NAME_PLACEHOLDER = "{device.name}";

export interface RigInstrument {
  role: string;
  /** Substring the instrument's identity reply must contain. Absent for the dut. */
  handshake?: string;
  /** The bench instrument expected here; absent means any that answers the handshake. */
  model?: string;
  /** A lab's declared instrument in place of a model, at the revision whose commands a run sends. */
  declaration?: { id: string; revision: number };
}

/** A sweep setpoint: a scalar, a label, or a compound of several axes. */
export type SetpointValue = number | string | Record<string, number | string>;

/** An instrument takes numbers; labels and compound setpoints are for the operator. */
export interface InstrumentStimulus {
  instrument: string;
  set: string;
  values: number[];
}

export interface OperatorStimulus {
  /** Prompt shown per setpoint; `{value}` interpolates it. */
  operator: string;
  values: SetpointValue[];
}

export type Stimulus = InstrumentStimulus | OperatorStimulus;

export interface InstrumentRead {
  instrument: string;
  command?: string;
  protocol?: string;
  as: string;
  /** Samples to take at this point; more than one yields an array. */
  repeat?: number;
  intervalMs?: number;
  timeoutMs?: number;
}

export interface OperatorRead {
  operator: string;
  as: string;
  type: "number" | "text";
}

export type ProcedureRead = InstrumentRead | OperatorRead;

export interface OperatorStep {
  kind: "operator";
  prompt: string;
  /** Token the operator must type for the run to continue. */
  confirm?: string;
}

export interface SettleStep {
  kind: "settle";
  ms: number;
}

/** One setpoint applied on its own, with nothing read. */
export interface SetStep {
  kind: "set";
  instrument: string;
  set: string;
  value: number;
}

export interface ReadStep {
  kind: "read";
  series: string;
  prompt?: string;
  read: ProcedureRead[];
  optional?: boolean;
}

export interface SweepStep {
  kind: "sweep";
  series: string;
  stimulus: Stimulus;
  settleMs?: number;
  read: ProcedureRead[];
  optional?: boolean;
}

export type ProcedureStep = OperatorStep | SettleStep | SetStep | ReadStep | SweepStep;

/** One protocol object, or the list of them a MultispeQ takes. */
export type MeasurementProtocol = Record<string, unknown> | Record<string, unknown>[];

export interface CaptureProcedure {
  instruments: RigInstrument[];
  /** Declared once by name; an instrument read refers to one by that name. */
  protocols?: Partial<Record<string, MeasurementProtocol>>;
  steps: ProcedureStep[];
  /** Runs after the approved coefficients are written; what it reads is kept with the calibration. */
  verify?: ProcedureStep[];
}

/** One captured value. Matches the contract's series cell union. */
export type SeriesCell = number | string | boolean | number[] | Record<string, number | string>;

export type SeriesRow = Record<string, SeriesCell | null>;

export type CapturePayload = Record<string, SeriesRow[]>;

export interface SkippedSeries {
  series: string;
  reason: string;
}

/** What the unit was called before a name write, and what it read back after it. */
export interface UnitNameWrite {
  /** Null when the unit reported no name. */
  before: string | null;
  after: string;
}

export interface CaptureResult {
  payload: CapturePayload;
  /** Optional steps that did not run, and why, for the run record. */
  skipped: SkippedSeries[];
  /** Present when the run wrote the device's name onto the unit. */
  unitName?: UnitNameWrite;
}

export function isInstrumentStimulus(stimulus: Stimulus): stimulus is InstrumentStimulus {
  return "instrument" in stimulus;
}

export function isInstrumentRead(read: ProcedureRead): read is InstrumentRead {
  return "instrument" in read;
}

export function commandWritesDeviceName(command: string | undefined): boolean {
  return command?.includes(DEVICE_NAME_PLACEHOLDER) ?? false;
}

/** Whether a run of these steps writes the device's name onto the unit. */
export function stepsWriteDeviceName(steps: ProcedureStep[]): boolean {
  return steps.some(
    (step) =>
      (step.kind === "read" || step.kind === "sweep") &&
      step.read.some((read) => isInstrumentRead(read) && commandWritesDeviceName(read.command)),
  );
}

/** Whether a session sends the name: one that only writes runs the verify phase alone. */
export function writesDeviceName(procedure: CaptureProcedure, isWriteOnly: boolean): boolean {
  const verify = procedure.verify ?? [];
  return stepsWriteDeviceName(isWriteOnly ? verify : [...procedure.steps, ...verify]);
}

export function requiredSeriesNames(procedure: CaptureProcedure): string[] {
  return procedure.steps
    .filter(
      (step): step is ReadStep | SweepStep =>
        (step.kind === "read" || step.kind === "sweep") && !step.optional,
    )
    .map((step) => step.series);
}

/** Roles a run cannot proceed without, in the order the steps name them; an optional step's role is not one. */
export function requiredRoles(procedure: CaptureProcedure): string[] {
  const roles: string[] = [];

  for (const step of [...procedure.steps, ...(procedure.verify ?? [])]) {
    if (step.kind === "set") {
      roles.push(step.instrument);
      continue;
    }

    if (step.kind !== "read" && step.kind !== "sweep") {
      continue;
    }

    if (step.optional) {
      continue;
    }

    if (step.kind === "sweep" && isInstrumentStimulus(step.stimulus)) {
      roles.push(step.stimulus.instrument);
    }

    roles.push(...step.read.filter(isInstrumentRead).map((read) => read.instrument));
  }

  return [...new Set(roles)];
}
