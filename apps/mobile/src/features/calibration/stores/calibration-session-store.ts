import { createStore } from "zustand";
import type { CalibrationRefusal } from "~/features/calibration/domain/calibration-refusal";
import {
  INITIAL_SESSION,
  approved,
  calibrationRead,
  cancelled,
  captureEnded,
  captured,
  checking,
  closing,
  decisionFailed,
  keptOpen,
  lastWriteReported,
  leftUnwritten,
  nothingInForce,
  recorded,
  rejected,
  started,
  submitFailed,
  writeAgain,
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

interface CalibrationSessionActions {
  started: (version: CalibrationDefinitionVersion) => void;
  captured: (readings: CapturedReadings) => void;
  captureEnded: (failure: CaptureFailure) => void;
  recorded: (run: CalibrationRun) => void;
  submitFailed: (refusal: CalibrationRefusal) => void;
  decisionFailed: (refusal: CalibrationRefusal) => void;
  approved: (calibration: DeviceCalibration) => void;
  rejected: () => void;
  cancelled: () => void;
  closing: () => void;
  keptOpen: () => void;
  leftUnwritten: () => void;
  calibrationRead: (calibration: DeviceCalibration) => void;
  nothingInForce: () => void;
  writeRequested: () => void;
  lastWriteReported: (refusal: CalibrationRefusal | null) => void;
  writeStarted: (writeId: string, writtenSerial: string | undefined) => void;
  writeUnsent: (obstacle: WriteObstacle) => void;
  writeAgain: () => void;
  checking: (results: CalibrationWriteResults) => void;
  writeRecorded: (outcome: WriteOutcome) => void;
  writeUnrecorded: (outcome: WriteOutcome, refusal: CalibrationRefusal) => void;
}

/**
 * One for each run: a run whose screen went away while it wrote still reports the write, and by
 * then another sensor's run may be open. Not persisted: a run the phone was killed in stays on the server as it
 * was left.
 */
export function createCalibrationSessionStore() {
  return createStore<CalibrationSessionState & CalibrationSessionActions>((set) => ({
    ...INITIAL_SESSION,
    started: (version) => set(started(version)),
    captured: (readings) => set(captured(readings)),
    captureEnded: (failure) => set(captureEnded(failure)),
    recorded: (run) => set(recorded(run)),
    submitFailed: (refusal) => set(submitFailed(refusal)),
    decisionFailed: (refusal) => set(decisionFailed(refusal)),
    approved: (calibration) => set(approved(calibration)),
    rejected: () => set(rejected()),
    cancelled: () => set(cancelled()),
    closing: () => set(closing()),
    keptOpen: () => set(keptOpen()),
    leftUnwritten: () => set(leftUnwritten),
    calibrationRead: (calibration) => set(calibrationRead(calibration)),
    nothingInForce: () => set(nothingInForce),
    writeRequested: () => set(writeRequested()),
    lastWriteReported: (refusal) => set((state) => lastWriteReported(state, refusal)),
    writeStarted: (writeId, writtenSerial) => set(writeStarted(writeId, writtenSerial)),
    writeUnsent: (obstacle) => set(writeUnsent(obstacle)),
    writeAgain: () => set(writeAgain),
    checking: (results) => set(checking(results)),
    writeRecorded: (outcome) => set((state) => writeRecorded(state, outcome)),
    writeUnrecorded: (outcome, refusal) => set((state) => writeUnrecorded(state, outcome, refusal)),
  }));
}
