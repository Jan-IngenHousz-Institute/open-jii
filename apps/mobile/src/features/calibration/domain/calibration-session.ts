import type {
  CalibrationDefinitionVersion,
  CalibrationRun,
  CalibrationRunPayload,
  DeviceCalibration,
  SkippedSeriesList,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { isWorthWritingAgain, mayBeOnDevice, standingWrites, writeReach } from "@repo/iot";
import type { CalibrationWriteResults, WriteReach } from "@repo/iot";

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

export type SessionEnd =
  | { kind: "cancelled" }
  | { kind: "disconnected" }
  | { kind: "failed"; message: string }
  | { kind: "refused"; refusal: CalibrationRefusal }
  /** The server never answered or could not, so the kept readings can be sent again. */
  | { kind: "unsubmitted"; refusal: CalibrationRefusal }
  | { kind: "rejected" }
  | { kind: WriteReach }
  /**
   * On record, with a block on the sensor that a later approval replaced since. `reach` is how far
   * the blocks still in force got, or null when none is.
   */
  | { kind: "replaced"; reach: WriteReach | null }
  /** Something was sent to the unit and the platform did not record it. */
  | { kind: "unrecorded"; refusal: CalibrationRefusal; reach: WriteReach };

export interface CalibrationSessionState {
  phase: SessionPhase;
  /** The version the operator started with, whatever is released since; null until Start. */
  version: CalibrationDefinitionVersion | null;
  readings: CapturedReadings | null;
  run: CalibrationRun | null;
  /** Why the last decision on the run went unanswered, while it can be made again. */
  decisionFailure: CalibrationRefusal | null;
  calibration: DeviceCalibration | null;
  /** The last write's results, which its report carries. */
  writeResults: CalibrationWriteResults | null;
  /** What every write of this session together left of each block on the sensor. */
  standing: CalibrationWriteResults | null;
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
  /** The operator closed the run, which waits until its sensor is let go. */
  isClosing: boolean;
  end: SessionEnd | null;
}

export const INITIAL_SESSION: CalibrationSessionState = {
  phase: "capturing",
  version: null,
  readings: null,
  run: null,
  decisionFailure: null,
  calibration: null,
  writeResults: null,
  standing: null,
  postInfo: null,
  verification: null,
  writeId: null,
  writtenSerial: undefined,
  writeObstacle: null,
  lastWriteEnd: null,
  isClosing: false,
  end: null,
};

/** Holds the version for the whole run, since its readings, its fit and its check belong together. */
export function started(version: CalibrationDefinitionVersion): Partial<CalibrationSessionState> {
  return { version };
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

export function closing(): Partial<CalibrationSessionState> {
  return { isClosing: true };
}

/** The run ended with something the operator has to read, so its screen stays. */
export function keptOpen(): Partial<CalibrationSessionState> {
  return { isClosing: false };
}

/** Left unwritten. What an earlier write may have left on the unit stands. */
export function leftUnwritten(state: CalibrationSessionState): Partial<CalibrationSessionState> {
  return { phase: "ended", end: state.lastWriteEnd ?? { kind: "notWritten" } };
}

/** The calibration as the server answered it last, with what later approvals replaced of it. */
export function calibrationRead(calibration: DeviceCalibration): Partial<CalibrationSessionState> {
  return { calibration };
}

function isReplaced(calibration: DeviceCalibration | null, block: string): boolean {
  return (calibration?.blockSupersededAt[block] ?? null) !== null;
}

function standingInForce({
  standing,
  calibration,
}: CalibrationSessionState): CalibrationWriteResults {
  return Object.fromEntries(
    Object.entries(standing ?? {}).filter(([block]) => !isReplaced(calibration, block)),
  );
}

/** The blocks this session put on the sensor, in part or in full, that a later approval replaced. */
export function replacedOnSensor({
  standing,
  calibration,
  end,
}: CalibrationSessionState): string[] {
  // That refusal is only given once every block is replaced.
  const isEveryBlockReplaced = end?.kind === "unrecorded" && isSuperseded(end.refusal);
  return Object.entries(standing ?? {})
    .filter(([, result]) => mayBeOnDevice(result))
    .map(([block]) => block)
    .filter((block) => isEveryBlockReplaced || isReplaced(calibration, block));
}

/** The blocks a write left out because a later approval had replaced them by then. */
export function replacedBeforeWriting(state: CalibrationSessionState): string[] {
  const { calibration, writeResults } = state;
  if (calibration === null || writeResults === null) {
    return [];
  }
  const onSensor = replacedOnSensor(state);
  return Object.keys(calibration.blocks).filter(
    (block) => isReplaced(calibration, block) && !onSensor.includes(block),
  );
}

/** How a session whose writes are on record ends, held against what is still in force. */
function endOnRecord(state: CalibrationSessionState): SessionEnd {
  const { calibration } = state;
  const inForce = standingInForce(state);

  if (replacedOnSensor(state).length > 0) {
    const isAnyInForce = Object.keys(inForce).length > 0;
    return { kind: "replaced", reach: isAnyInForce ? writeReach(inForce) : null };
  }

  const supersededAt = calibration?.supersededAt ?? null;
  return supersededAt === null
    ? { kind: writeReach(inForce) }
    : { kind: "refused", refusal: supersededRefusal(supersededAt) };
}

/** Every block was replaced before the first byte of a write, so nothing of it is sent. */
export function nothingInForce(state: CalibrationSessionState): Partial<CalibrationSessionState> {
  return { phase: "ended", end: endOnRecord(state) };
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
    return { lastWriteEnd: endOnRecord(state) };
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

/** The write is on record; what it and those before it left on the unit is the session's end. */
export function writeRecorded(
  state: CalibrationSessionState,
  outcome: WriteOutcome,
): Partial<CalibrationSessionState> {
  const standing = standingWrites(state.standing, outcome.results);
  return {
    phase: "ended",
    ...written(outcome),
    standing,
    end: endOnRecord({ ...state, standing, end: null }),
  };
}

export function writeUnrecorded(
  state: CalibrationSessionState,
  outcome: WriteOutcome,
  refusal: CalibrationRefusal,
): Partial<CalibrationSessionState> {
  const standing = standingWrites(state.standing, outcome.results);
  return {
    phase: "ended",
    ...written(outcome),
    standing,
    end: { kind: "unrecorded", refusal, reach: writeReach(standing) },
  };
}

/**
 * Whether another write may get further, on record or not: a block without a way onto the sensor
 * would have none again, and one a later approval replaced is no longer in force.
 */
export function canWriteAgain(state: CalibrationSessionState): boolean {
  const { end } = state;
  const isReplacedForGood = end?.kind === "unrecorded" && isSuperseded(end.refusal);
  return end !== null && !isReplacedForGood && isWorthWritingAgain(standingInForce(state));
}

/** Only a run written in full and on record is complete; nothing short of that reads as done. */
export function isSessionComplete(state: CalibrationSessionState): boolean {
  return state.end?.kind === "written";
}

/** A computed run of a released version is the only one approval may apply. */
export function isApprovable(run: CalibrationRun): boolean {
  return run.status === "computed" && run.definitionVersionId !== null;
}
