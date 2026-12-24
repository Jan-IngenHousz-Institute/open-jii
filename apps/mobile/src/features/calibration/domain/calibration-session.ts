import type {
  CalibrationDefinitionVersion,
  CalibrationRun,
  CalibrationRunPayload,
  DeviceCalibration,
  SkippedSeriesList,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationWriteResults } from "@repo/iot";

import { canSendAgain, isSuperseded, supersededRefusal } from "./calibration-refusal";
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

/** Why a write could not start. Nothing of it reached the unit, and the calibration still waits. */
export type WriteObstacle = Exclude<CaptureFailure, { kind: "stopped" }>;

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
  /** Names the run on screen, so a late answer is held against it; null while no run is open. */
  sessionId: string | null;
  phase: SessionPhase;
  /** The version the operator started with, whatever is released since; null until Start. */
  version: CalibrationDefinitionVersion | null;
  readings: CapturedReadings | null;
  run: CalibrationRun | null;
  /** Why the last decision on the run went unanswered, while it can be made again. */
  decisionFailure: CalibrationRefusal | null;
  calibration: DeviceCalibration | null;
  writeResults: CalibrationWriteResults | null;
  postInfo: Record<string, unknown> | null;
  verification: CalibrationRunPayload | null;
  /** Names the write to the unit, so every report of it, a retry included, is logged once. */
  writeId: string | null;
  /** What the unit that took the write reported itself as. */
  writtenSerial: string | undefined;
  /** Why the write asked for last could not start, while the calibration waits to be written. */
  writeObstacle: WriteObstacle | null;
  /** How the last write ended while the next one waits on the operator. */
  lastWriteEnd: SessionEnd | null;
  end: SessionEnd | null;
}

export const INITIAL_SESSION: CalibrationSessionState = {
  sessionId: null,
  phase: "capturing",
  version: null,
  readings: null,
  run: null,
  decisionFailure: null,
  calibration: null,
  writeResults: null,
  postInfo: null,
  verification: null,
  writeId: null,
  writtenSerial: undefined,
  writeObstacle: null,
  lastWriteEnd: null,
  end: null,
};

export function startSession(sessionId: string): CalibrationSessionState {
  return { ...INITIAL_SESSION, sessionId };
}

/** Holds the version for the whole run, since its readings, its fit and its check belong together. */
export function started(version: CalibrationDefinitionVersion): Partial<CalibrationSessionState> {
  return { version };
}

export function isRunOpen(state: CalibrationSessionState): boolean {
  return state.sessionId !== null;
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

/**
 * No answer does not say whether the decision landed, so the run stays open to make it again: the
 * server answers the same decision by the same person as it did the first time.
 */
export function decisionFailed(refusal: CalibrationRefusal): Partial<CalibrationSessionState> {
  return canSendAgain(refusal)
    ? { decisionFailure: refusal }
    : { phase: "ended", end: { kind: "refused", refusal } };
}

/** An approval made again may answer with a calibration replaced since, which nobody should write. */
export function approved(calibration: DeviceCalibration): Partial<CalibrationSessionState> {
  if (calibration.supersededAt !== null) {
    const refusal = supersededRefusal(calibration.supersededAt);
    return { phase: "ended", end: { kind: "refused", refusal } };
  }
  return { phase: "confirming", calibration };
}

export function rejected(): Partial<CalibrationSessionState> {
  return { phase: "ended", end: { kind: "rejected" } };
}

export function cancelled(): Partial<CalibrationSessionState> {
  return { phase: "ended", end: { kind: "cancelled" } };
}

/** Left unwritten. What an earlier write may have left on the unit stands. */
export function leftUnwritten(state: CalibrationSessionState): Partial<CalibrationSessionState> {
  return { phase: "ended", end: state.lastWriteEnd ?? { kind: "notWritten" } };
}

/** The operator asked for the write. What the last one left stands until this one starts. */
export function writeRequested(): Partial<CalibrationSessionState> {
  return { phase: "writing", writeObstacle: null };
}

/**
 * The last write's report, sent once more before the next write takes its place. One that finds
 * the calibration replaced ends the session, since what it would write is no longer in force.
 */
export function lastWriteReported(
  state: CalibrationSessionState,
  refusal: CalibrationRefusal | null,
): Partial<CalibrationSessionState> {
  const { lastWriteEnd } = state;
  if (lastWriteEnd?.kind !== "unrecorded") {
    return {};
  }
  if (refusal === null) {
    return { lastWriteEnd: { kind: lastWriteEnd.reach } };
  }

  const stillUnrecorded: SessionEnd = { ...lastWriteEnd, refusal };
  return isSuperseded(refusal)
    ? { phase: "ended", end: stillUnrecorded }
    : { lastWriteEnd: stillUnrecorded };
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

/** Nothing of the write was sent, so the approved calibration goes back to waiting for one. */
export function writeUnsent(obstacle: WriteObstacle): Partial<CalibrationSessionState> {
  return { phase: "confirming", writeObstacle: obstacle };
}

/** The write broke off with commands on their way and no word on what became of them. */
export function writeBrokenOff(): Partial<CalibrationSessionState> {
  return { phase: "ended", end: { kind: "unverified" } };
}

/** Back to confirming the sensor, since another one may be connected by now. */
export function writeAgain(state: CalibrationSessionState): Partial<CalibrationSessionState> {
  return { phase: "confirming", writeObstacle: null, lastWriteEnd: state.end, end: null };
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

/**
 * Only a write that may be on the sensor in part is worth sending again, on record or not. One a
 * later approval replaced is not: its coefficients are no longer in force.
 */
export function canWriteAgain(end: SessionEnd | null): boolean {
  if (end?.kind === "unrecorded") {
    return !isSuperseded(end.refusal) && canWriteAgain({ kind: end.reach });
  }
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
