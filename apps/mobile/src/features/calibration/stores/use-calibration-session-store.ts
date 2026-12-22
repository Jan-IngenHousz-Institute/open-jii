import { create } from "zustand";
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
  writeRecorded,
  writeStarted,
  writeUnrecorded,
} from "~/features/calibration/domain/calibration-session";
import type {
  CalibrationSessionState,
  CaptureFailure,
} from "~/features/calibration/domain/calibration-session";

import type {
  CalibrationRun,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationWriteResults } from "@repo/iot";

interface CalibrationSessionActions {
  start: () => void;
  captured: () => void;
  captureEnded: (failure: CaptureFailure) => void;
  recorded: (run: CalibrationRun) => void;
  refused: (refusal: CalibrationRefusal) => void;
  approved: (calibration: DeviceCalibration) => void;
  rejected: () => void;
  cancelled: () => void;
  disconnected: () => void;
  leftUnwritten: () => void;
  writeStarted: (writeId: string) => void;
  checking: (results: CalibrationWriteResults) => void;
  writeRecorded: (results: CalibrationWriteResults) => void;
  writeUnrecorded: (results: CalibrationWriteResults, refusal: CalibrationRefusal) => void;
}

/** Not persisted: a run the phone was killed in stays on the server as it was left. */
export const useCalibrationSessionStore = create<
  CalibrationSessionState & CalibrationSessionActions
>((set) => ({
  ...startSession(),
  start: () => set(startSession()),
  captured: () => set(captured()),
  captureEnded: (failure) => set(captureEnded(failure)),
  recorded: (run) => set(recorded(run)),
  refused: (refusal) => set(refused(refusal)),
  approved: (calibration) => set(approved(calibration)),
  rejected: () => set(rejected()),
  cancelled: () => set(cancelled()),
  disconnected: () => set(disconnected()),
  leftUnwritten: () => set(leftUnwritten()),
  writeStarted: (writeId) => set(writeStarted(writeId)),
  checking: (results) => set(checking(results)),
  writeRecorded: (results) => set(writeRecorded(results)),
  writeUnrecorded: (results, refusal) => set(writeUnrecorded(results, refusal)),
}));
