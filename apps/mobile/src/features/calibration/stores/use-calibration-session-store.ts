import { create } from "zustand";
import type { CalibrationRefusal } from "~/features/calibration/domain/calibration-refusal";
import {
  approved,
  cancelled,
  captureEnded,
  captured,
  checking,
  decisionFailed,
  disconnected,
  leftUnwritten,
  recorded,
  rejected,
  startSession,
  submitFailed,
  writeAgain,
  writeBrokenOff,
  writeRecorded,
  writeStarted,
  writeUnrecorded,
  writeUnsent,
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
  submitFailed: (refusal: CalibrationRefusal) => void;
  decisionFailed: (refusal: CalibrationRefusal) => void;
  approved: (calibration: DeviceCalibration) => void;
  rejected: () => void;
  cancelled: () => void;
  disconnected: () => void;
  leftUnwritten: () => void;
  writeStarted: (writeId: string, writtenSerial: string | undefined) => void;
  writeUnsent: (failure: CaptureFailure) => void;
  writeBrokenOff: () => void;
  writeAgain: () => void;
  checking: (results: CalibrationWriteResults) => void;
  writeRecorded: (outcome: WriteOutcome) => void;
  writeUnrecorded: (outcome: WriteOutcome, refusal: CalibrationRefusal) => void;
}

/** Not persisted: a run the phone was killed in stays on the server as it was left. */
export const useCalibrationSessionStore = create<
  CalibrationSessionState & CalibrationSessionActions
>((set) => ({
  ...startSession(),
  start: () => set(startSession()),
  captured: (readings) => set(captured(readings)),
  captureEnded: (failure) => set(captureEnded(failure)),
  recorded: (run) => set(recorded(run)),
  submitFailed: (refusal) => set(submitFailed(refusal)),
  decisionFailed: (refusal) => set(decisionFailed(refusal)),
  approved: (calibration) => set(approved(calibration)),
  rejected: () => set(rejected()),
  cancelled: () => set(cancelled()),
  disconnected: () => set(disconnected()),
  leftUnwritten: () => set(leftUnwritten),
  writeStarted: (writeId, writtenSerial) => set(writeStarted(writeId, writtenSerial)),
  writeUnsent: (failure) => set((state) => writeUnsent(state, failure)),
  writeBrokenOff: () => set(writeBrokenOff()),
  writeAgain: () => set(writeAgain),
  checking: (results) => set(checking(results)),
  writeRecorded: (outcome) => set(writeRecorded(outcome)),
  writeUnrecorded: (outcome, refusal) => set(writeUnrecorded(outcome, refusal)),
}));
