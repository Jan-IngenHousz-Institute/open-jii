import type {
  CalibrationRun,
  CalibrationRunPayload,
  DeviceCalibration,
  SkippedSeriesList,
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

/** What a capture read, kept until the server records it so a failed upload never costs a rerun. */
export interface CapturedReadings {
  payload: CalibrationRunPayload;
  skipped: SkippedSeriesList;
  /** What the unit reported about itself before the run. */
  preInfo: Record<string, unknown>;
}

/** A write to the unit and what followed it, all of which its report carries. */
export interface WriteOutcome {
  results: CalibrationWriteResults;
  /** What the unit reported about itself after the write, when it answered. */
  postInfo: Record<string, unknown> | undefined;
  /** What the procedure's check read with the new coefficients, cut short or not. */
  verification: CalibrationRunPayload | undefined;
}

export type SessionEnd =
  | { kind: "cancelled" }
  | { kind: "disconnected" }
  | { kind: "failed"; message: string }
  | { kind: "refused"; refusal: CalibrationRefusal }
  /** The readings are kept and only recording them failed, so they can be sent again. */
  | { kind: "unsubmitted"; refusal: CalibrationRefusal }
  | { kind: "rejected" }
  | { kind: "written" }
  | { kind: "partlyWritten" }
  | { kind: "notWritten" }
  /** The unit took the write and the platform did not record it, so it can be reported again. */
  | { kind: "unrecorded"; refusal: CalibrationRefusal };

export interface CalibrationSessionState {
  phase: SessionPhase;
  readings: CapturedReadings | null;
  run: CalibrationRun | null;
  calibration: DeviceCalibration | null;
  writeResults: CalibrationWriteResults | null;
  postInfo: Record<string, unknown> | null;
  verification: CalibrationRunPayload | null;
  /** Names the write to the unit, so every report of it, a retry included, is logged once. */
  writeId: string | null;
  end: SessionEnd | null;
}

export const INITIAL_SESSION: CalibrationSessionState = {
  phase: "capturing",
  readings: null,
  run: null,
  calibration: null,
  writeResults: null,
  postInfo: null,
  verification: null,
  writeId: null,
  end: null,
};

export function startSession(): CalibrationSessionState {
  return INITIAL_SESSION;
}

export function captured(readings: CapturedReadings): Partial<CalibrationSessionState> {
  return { phase: "recording", readings, end: null };
}

export function captureEnded(failure: CaptureFailure): Partial<CalibrationSessionState> {
  return { phase: "ended", end: captureEnd(failure) };
}

function captureEnd(failure: CaptureFailure): SessionEnd {
  switch (failure.kind) {
    case "stopped":
      return { kind: "cancelled" };
    case "disconnected":
      return { kind: "disconnected" };
    case "failed":
      return { kind: "failed", message: failure.message };
  }
}

export function recorded(run: CalibrationRun): Partial<CalibrationSessionState> {
  return { phase: "reviewing", run };
}

export function refused(refusal: CalibrationRefusal): Partial<CalibrationSessionState> {
  return { phase: "ended", end: { kind: "refused", refusal } };
}

export function submitFailed(refusal: CalibrationRefusal): Partial<CalibrationSessionState> {
  return { phase: "ended", end: { kind: "unsubmitted", refusal } };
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

function written({ results, postInfo, verification }: WriteOutcome) {
  return { writeResults: results, postInfo: postInfo ?? null, verification: verification ?? null };
}

/** The write is on record; how far it reached the unit is the session's end. */
export function writeRecorded(outcome: WriteOutcome): Partial<CalibrationSessionState> {
  return { phase: "ended", ...written(outcome), end: writeEnd(outcome.results) };
}

export function writeUnrecorded(
  outcome: WriteOutcome,
  refusal: CalibrationRefusal,
): Partial<CalibrationSessionState> {
  return { phase: "ended", ...written(outcome), end: { kind: "unrecorded", refusal } };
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
