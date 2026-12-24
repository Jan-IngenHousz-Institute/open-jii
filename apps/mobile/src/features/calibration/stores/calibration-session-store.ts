import { createStore } from "zustand";
import type { CalibrationRefusal } from "~/features/calibration/domain/calibration-refusal";
import {
  approved,
  cancelled,
  captureEnded,
  captured,
  checking,
  disconnected,
  leftUnwritten,
  recorded,
  refused,
  rejected,
  startSession,
  submitFailed,
  writeRecorded,
  writeStarted,
  writeUnrecorded,
} from "~/features/calibration/domain/calibration-session";
import type {
  CalibrationSessionState,
  CaptureFailure,
  CapturedReadings,
  WriteOutcome,
} from "~/features/calibration/domain/calibration-session";

import type {
  CalibrationRun,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationWriteResults } from "@repo/iot";

interface CalibrationSessionActions {
  start: () => void;
  captured: (readings: CapturedReadings) => void;
  captureEnded: (failure: CaptureFailure) => void;
  recorded: (run: CalibrationRun) => void;
  refused: (refusal: CalibrationRefusal) => void;
  submitFailed: (refusal: CalibrationRefusal) => void;
  approved: (calibration: DeviceCalibration) => void;
  rejected: () => void;
  cancelled: () => void;
  disconnected: () => void;
  leftUnwritten: () => void;
  writeStarted: (writeId: string) => void;
  checking: (results: CalibrationWriteResults) => void;
  writeRecorded: (outcome: WriteOutcome) => void;
  writeUnrecorded: (outcome: WriteOutcome, refusal: CalibrationRefusal) => void;
}

/**
 * One for each run: a run closed while it writes still reports the write, and by then another
 * sensor's run may be open. Not persisted: a run the phone was killed in stays on the server as it
 * was left.
 */
export function createCalibrationSessionStore() {
  return createStore<CalibrationSessionState & CalibrationSessionActions>((set) => ({
    ...startSession(),
    start: () => set(startSession()),
    captured: (readings) => set(captured(readings)),
    captureEnded: (failure) => set(captureEnded(failure)),
    recorded: (run) => set(recorded(run)),
    refused: (refusal) => set(refused(refusal)),
    submitFailed: (refusal) => set(submitFailed(refusal)),
    approved: (calibration) => set(approved(calibration)),
    rejected: () => set(rejected()),
    cancelled: () => set(cancelled()),
    disconnected: () => set(disconnected()),
    leftUnwritten: () => set(leftUnwritten()),
    writeStarted: (writeId) => set(writeStarted(writeId)),
    checking: (results) => set(checking(results)),
    writeRecorded: (outcome) => set(writeRecorded(outcome)),
    writeUnrecorded: (outcome, refusal) => set(writeUnrecorded(outcome, refusal)),
  }));
}
