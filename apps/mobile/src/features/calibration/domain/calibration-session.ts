import type {
  CalibrationRun,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationWriteResults } from "@repo/iot";

import type { CalibrationRefusal } from "./calibration-refusal";

/**
 * One calibration of one sensor on the phone: the sensor is read, the server records the run and
 * computes its fit, the operator approves or rejects it, then confirms the sensor and writes.
 */
export type SessionPhase =
  | "capturing"
  | "recording"
  | "reviewing"
  | "confirming"
  | "writing"
  /** The write is on record, and the procedure's check reads the unit with what it now holds. */
  | "checking"
  | "ended";

/** How a capture on the sensor ended short of its readings. */
export type CaptureFailure =
  | { kind: "stopped" }
  | { kind: "disconnected" }
  | { kind: "failed"; message: string };

export type SessionEnd =
  | { kind: "cancelled" }
  | { kind: "disconnected" }
  | { kind: "failed"; message: string }
  | { kind: "refused"; refusal: CalibrationRefusal }
  | { kind: "rejected" }
  | { kind: "written" }
  | { kind: "partlyWritten" }
  | { kind: "notWritten" }
  /** The unit took the write and the platform did not record it, so it can be reported again. */
  | { kind: "unrecorded"; refusal: CalibrationRefusal };

export interface CalibrationSessionState {
  phase: SessionPhase;
  run: CalibrationRun | null;
  calibration: DeviceCalibration | null;
  writeResults: CalibrationWriteResults | null;
  /** Names the write to the unit, so every report of it, a retry included, is logged once. */
  writeId: string | null;
  end: SessionEnd | null;
}

export const INITIAL_SESSION: CalibrationSessionState = {
  phase: "capturing",
  run: null,
  calibration: null,
  writeResults: null,
  writeId: null,
  end: null,
};

export function startSession(): CalibrationSessionState {
  return INITIAL_SESSION;
}

export function captured(): Partial<CalibrationSessionState> {
  return { phase: "recording" };
}

export function captureEnded(failure: CaptureFailure): Partial<CalibrationSessionState> {
  const end: SessionEnd = failure.kind === "stopped" ? { kind: "cancelled" } : failure;
  return { phase: "ended", end };
}

export function recorded(run: CalibrationRun): Partial<CalibrationSessionState> {
  return { phase: "reviewing", run };
}

export function refused(refusal: CalibrationRefusal): Partial<CalibrationSessionState> {
  return { phase: "ended", end: { kind: "refused", refusal } };
}

export function approved(calibration: DeviceCalibration): Partial<CalibrationSessionState> {
  return { phase: "confirming", calibration };
}

export function rejected(): Partial<CalibrationSessionState> {
  return { phase: "ended", end: { kind: "rejected" } };
}

export function cancelled(): Partial<CalibrationSessionState> {
  return { phase: "ended", end: { kind: "cancelled" } };
}

export function disconnected(): Partial<CalibrationSessionState> {
  return { phase: "ended", end: { kind: "disconnected" } };
}

/** Approved and left on record, with nothing sent to the unit. */
export function leftUnwritten(): Partial<CalibrationSessionState> {
  return { phase: "ended", end: { kind: "notWritten" } };
}

export function writeStarted(writeId: string): Partial<CalibrationSessionState> {
  return { phase: "writing", writeId };
}

export function checking(results: CalibrationWriteResults): Partial<CalibrationSessionState> {
  return { phase: "checking", writeResults: results };
}

/** The write is on record; how far it reached the unit is the session's end. */
export function writeRecorded(results: CalibrationWriteResults): Partial<CalibrationSessionState> {
  return { phase: "ended", writeResults: results, end: writeEnd(results) };
}

export function writeUnrecorded(
  results: CalibrationWriteResults,
  refusal: CalibrationRefusal,
): Partial<CalibrationSessionState> {
  return { phase: "ended", writeResults: results, end: { kind: "unrecorded", refusal } };
}

function writeEnd(results: CalibrationWriteResults): SessionEnd {
  const outcomes = Object.values(results);
  const verified = outcomes.filter((outcome) => outcome.verified).length;

  if (outcomes.length > 0 && verified === outcomes.length) {
    return { kind: "written" };
  }
  return verified > 0 ? { kind: "partlyWritten" } : { kind: "notWritten" };
}

/** Only a run written in full and on record is complete; nothing short of that reads as done. */
export function isSessionComplete(state: CalibrationSessionState): boolean {
  return state.end?.kind === "written";
}

/** A computed run of a released version is the only one approval may apply. */
export function isApprovable(run: CalibrationRun): boolean {
  return run.status === "computed" && run.definitionVersionId !== null;
}
