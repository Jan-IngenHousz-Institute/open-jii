import type {
  CalibrationRun,
  CalibrationRunPayload,
  DeviceCalibration,
  SkippedSeriesList,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationWriteResults } from "@repo/iot";

import { canSendAgain } from "./calibration-refusal";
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
  /** What the unit that was read reported itself as, whichever one is connected by now. */
  reportedSerial: string | undefined;
}

/** A write to the unit and what followed it, all of which its report carries. */
export interface WriteOutcome {
  results: CalibrationWriteResults;
  /** What the unit reported about itself after the write, when it answered. */
  postInfo: Record<string, unknown> | undefined;
  /** What the procedure's check read with the new coefficients, cut short or not. */
  verification: CalibrationRunPayload | undefined;
}

/**
 * How far a write got on the sensor. Nothing is rolled back, so a block that was sent and not
 * verified may be on it in part; a block no command was sent for is on record only.
 */
export type WriteReach =
  | "written"
  /** Some blocks are verified, and another was sent and is not. */
  | "partlyWritten"
  /** Something was sent and no block is verified. */
  | "unverified"
  /** Every block that was sent is verified, and another was never sent. */
  | "partlySent"
  | "notWritten";

export type SessionEnd =
  | { kind: "cancelled" }
  | { kind: "disconnected" }
  | { kind: "failed"; message: string }
  | { kind: "refused"; refusal: CalibrationRefusal }
  /** The server never answered or could not, so the kept readings can be sent again. */
  | { kind: "unsubmitted"; refusal: CalibrationRefusal }
  | { kind: "rejected" }
  | { kind: WriteReach }
  /** Something was sent to the unit and the platform did not record it. */
  | { kind: "unrecorded"; refusal: CalibrationRefusal; reach: WriteReach };

export interface CalibrationSessionState {
  phase: SessionPhase;
  readings: CapturedReadings | null;
  run: CalibrationRun | null;
  /** Why the last decision on the run did not arrive, while it can be made again. */
  decisionFailure: CalibrationRefusal | null;
  calibration: DeviceCalibration | null;
  writeResults: CalibrationWriteResults | null;
  postInfo: Record<string, unknown> | null;
  verification: CalibrationRunPayload | null;
  /** Names the write to the unit, so every report of it, a retry included, is logged once. */
  writeId: string | null;
  /** What the unit that took the write reported itself as. */
  writtenSerial: string | undefined;
  /** How the last write ended while the next one waits on the operator. */
  lastWriteEnd: SessionEnd | null;
  end: SessionEnd | null;
}

export const INITIAL_SESSION: CalibrationSessionState = {
  phase: "capturing",
  readings: null,
  run: null,
  decisionFailure: null,
  calibration: null,
  writeResults: null,
  postInfo: null,
  verification: null,
  writeId: null,
  writtenSerial: undefined,
  lastWriteEnd: null,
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
  return { phase: "reviewing", run, decisionFailure: null };
}

export function submitFailed(refusal: CalibrationRefusal): Partial<CalibrationSessionState> {
  const kind = canSendAgain(refusal) ? "unsubmitted" : "refused";
  return { phase: "ended", end: { kind, refusal } };
}

/** A decision that never arrived leaves the run open to approve or reject again. */
export function decisionFailed(refusal: CalibrationRefusal): Partial<CalibrationSessionState> {
  return canSendAgain(refusal)
    ? { decisionFailure: refusal }
    : { phase: "ended", end: { kind: "refused", refusal } };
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

/** Left unwritten. What an earlier write may have left on the unit stands. */
export function leftUnwritten(state: CalibrationSessionState): Partial<CalibrationSessionState> {
  return { phase: "ended", end: state.lastWriteEnd ?? { kind: "notWritten" } };
}

export function writeStarted(
  writeId: string,
  writtenSerial: string | undefined,
): Partial<CalibrationSessionState> {
  return {
    phase: "writing",
    writeId,
    writtenSerial,
    writeResults: null,
    postInfo: null,
    verification: null,
  };
}

/** The write failed before its first command, so it changed nothing on the unit. */
export function writeUnsent(
  state: CalibrationSessionState,
  failure: CaptureFailure,
): Partial<CalibrationSessionState> {
  return { phase: "ended", end: state.lastWriteEnd ?? captureEnd(failure) };
}

/** The write broke off with commands on their way and no word on what became of them. */
export function writeBrokenOff(): Partial<CalibrationSessionState> {
  return { phase: "ended", end: { kind: "unverified" } };
}

/** Back to confirming the sensor, since another one may be connected by now. */
export function writeAgain(state: CalibrationSessionState): Partial<CalibrationSessionState> {
  return { phase: "confirming", lastWriteEnd: state.end, end: null };
}

export function checking(results: CalibrationWriteResults): Partial<CalibrationSessionState> {
  return { phase: "checking", writeResults: results };
}

function written({ results, postInfo, verification }: WriteOutcome) {
  return { writeResults: results, postInfo: postInfo ?? null, verification: verification ?? null };
}

/** The write is on record; how far it reached the unit is the session's end. */
export function writeRecorded(outcome: WriteOutcome): Partial<CalibrationSessionState> {
  return { phase: "ended", ...written(outcome), end: { kind: writeReach(outcome.results) } };
}

export function writeUnrecorded(
  outcome: WriteOutcome,
  refusal: CalibrationRefusal,
): Partial<CalibrationSessionState> {
  return {
    phase: "ended",
    ...written(outcome),
    end: { kind: "unrecorded", refusal, reach: writeReach(outcome.results) },
  };
}

function writeReach(results: CalibrationWriteResults): WriteReach {
  const outcomes = Object.values(results);
  const unverified = outcomes.filter((outcome) => !outcome.verified);
  const hasVerified = unverified.length < outcomes.length;
  const mayHoldPart = unverified.some((outcome) => outcome.exchanges.length > 0);

  if (mayHoldPart) {
    return hasVerified ? "partlyWritten" : "unverified";
  }
  if (!hasVerified) {
    return "notWritten";
  }
  return unverified.length > 0 ? "partlySent" : "written";
}

/** Only a write that may be on the sensor in part is worth sending again. */
export function canWriteAgain(end: SessionEnd | null): boolean {
  return end?.kind === "unverified" || end?.kind === "partlyWritten";
}

/** Only a run written in full and on record is complete; nothing short of that reads as done. */
export function isSessionComplete(state: CalibrationSessionState): boolean {
  return state.end?.kind === "written";
}

/** A computed run of a released version is the only one approval may apply. */
export function isApprovable(run: CalibrationRun): boolean {
  return run.status === "computed" && run.definitionVersionId !== null;
}
