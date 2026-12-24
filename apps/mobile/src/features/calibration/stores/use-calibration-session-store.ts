import { create } from "zustand";
import type { CalibrationRefusal } from "~/features/calibration/domain/calibration-refusal";
import {
  INITIAL_SESSION,
  approved,
  cancelled,
  captureEnded,
  captured,
  checking,
  decisionFailed,
  lastWriteReported,
  leftUnwritten,
  recorded,
  rejected,
  startSession,
  started,
  submitFailed,
  writeAgain,
  writeBrokenOff,
  writeRecorded,
  writeRequested,
  writeStarted,
  writeUnrecorded,
  writeUnsent,
} from "~/features/calibration/domain/calibration-session";
import type {
  CalibrationSessionState,
  CaptureFailure,
  CapturedReadings,
  WriteObstacle,
  WriteOutcome,
} from "~/features/calibration/domain/calibration-session";

import type {
  CalibrationDefinitionVersion,
  CalibrationRun,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationWriteResults } from "@repo/iot";

/** Every action names the run it belongs to, since a write outlives the screen that started it. */
interface CalibrationSessionActions {
  open: (sessionId: string) => void;
  close: (sessionId: string) => void;
  started: (sessionId: string, version: CalibrationDefinitionVersion) => void;
  captured: (sessionId: string, readings: CapturedReadings) => void;
  captureEnded: (sessionId: string, failure: CaptureFailure) => void;
  recorded: (sessionId: string, run: CalibrationRun) => void;
  submitFailed: (sessionId: string, refusal: CalibrationRefusal) => void;
  decisionFailed: (sessionId: string, refusal: CalibrationRefusal) => void;
  approved: (sessionId: string, calibration: DeviceCalibration) => void;
  rejected: (sessionId: string) => void;
  cancelled: (sessionId: string) => void;
  leftUnwritten: (sessionId: string) => void;
  writeRequested: (sessionId: string) => void;
  lastWriteReported: (sessionId: string, refusal: CalibrationRefusal | null) => void;
  writeStarted: (sessionId: string, writeId: string, writtenSerial: string | undefined) => void;
  writeUnsent: (sessionId: string, obstacle: WriteObstacle) => void;
  writeBrokenOff: (sessionId: string) => void;
  writeAgain: (sessionId: string) => void;
  checking: (sessionId: string, results: CalibrationWriteResults) => void;
  writeRecorded: (sessionId: string, outcome: WriteOutcome) => void;
  writeUnrecorded: (sessionId: string, outcome: WriteOutcome, refusal: CalibrationRefusal) => void;
}

/** Not persisted: a run the phone was killed in stays on the server as it was left. */
export const useCalibrationSessionStore = create<
  CalibrationSessionState & CalibrationSessionActions
>((set) => {
  /** Moves the session on only while its own run is the one open. */
  function advance(
    sessionId: string,
    transition: (state: CalibrationSessionState) => Partial<CalibrationSessionState>,
  ) {
    set((state) => (state.sessionId === sessionId ? transition(state) : state));
  }

  return {
    ...INITIAL_SESSION,
    open: (sessionId) => set(startSession(sessionId)),
    close: (sessionId) => advance(sessionId, () => INITIAL_SESSION),
    started: (sessionId, version) => advance(sessionId, () => started(version)),
    captured: (sessionId, readings) => advance(sessionId, () => captured(readings)),
    captureEnded: (sessionId, failure) => advance(sessionId, () => captureEnded(failure)),
    recorded: (sessionId, run) => advance(sessionId, () => recorded(run)),
    submitFailed: (sessionId, refusal) => advance(sessionId, () => submitFailed(refusal)),
    decisionFailed: (sessionId, refusal) => advance(sessionId, () => decisionFailed(refusal)),
    approved: (sessionId, calibration) => advance(sessionId, () => approved(calibration)),
    rejected: (sessionId) => advance(sessionId, rejected),
    cancelled: (sessionId) => advance(sessionId, cancelled),
    leftUnwritten: (sessionId) => advance(sessionId, leftUnwritten),
    writeRequested: (sessionId) => advance(sessionId, writeRequested),
    lastWriteReported: (sessionId, refusal) =>
      advance(sessionId, (state) => lastWriteReported(state, refusal)),
    writeStarted: (sessionId, writeId, writtenSerial) =>
      advance(sessionId, () => writeStarted(writeId, writtenSerial)),
    writeUnsent: (sessionId, obstacle) => advance(sessionId, () => writeUnsent(obstacle)),
    writeBrokenOff: (sessionId) => advance(sessionId, writeBrokenOff),
    writeAgain: (sessionId) => advance(sessionId, writeAgain),
    checking: (sessionId, results) => advance(sessionId, () => checking(results)),
    writeRecorded: (sessionId, outcome) => advance(sessionId, () => writeRecorded(outcome)),
    writeUnrecorded: (sessionId, outcome, refusal) =>
      advance(sessionId, () => writeUnrecorded(outcome, refusal)),
  };
});
