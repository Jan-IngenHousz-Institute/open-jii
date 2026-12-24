import type { PhaseResult } from "@/hooks/iot/useCalibrationCapture/useCalibrationCapture";
import type { ApiErrorText } from "@/util/apiError";

import type {
  CalibrationDefinitionVersion,
  CalibrationRun,
  CalibrationRunPayload,
  CreateCalibrationRunBody,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import type { CalibrationWriteResults } from "@repo/iot";

import type { BootRead } from "./calibration-sitting-boot-read";
import type { SpotRegistration } from "./calibration-spot-registration";
import type { UnitFacts } from "./session-unit";

/** How a check after the write fell short. The write it followed stands whichever it is. */
export interface CheckFailure {
  end: "stopped" | "disconnected" | "failed";
  detail?: ApiErrorText;
}

/** What the bench runs, whether that is a released version or the open draft. */
export type RunnableCalibration = Pick<
  CalibrationDefinitionVersion,
  "version" | "captureProcedure" | "outputSchema"
>;

/** Why a run that could have started did not, short of a draft it may not run. */
export type StartHold = { kind: "rigChanged" } | { kind: "unanswered"; error: ApiErrorText };

/**
 * Readings with everything their record needs, as it was while the bench measured. Sending them
 * again asks nothing of what is still connected.
 */
export interface CapturedRun {
  request: CreateCalibrationRunBody;
  /** What the readings' row in the tray says of their unit. */
  facts: UnitFacts;
  /** The device the sitting measured, which its calibration belongs to. */
  device: IotDevice | null;
}

/** The unit a capture started on, which its port no longer tells once it is unplugged. */
export interface CapturedUnit {
  turn: number;
  /** What the unit's row in the tray says of it. */
  facts: UnitFacts;
  /** A unit plugged in again comes on a connection of its own. */
  connectionId: string | undefined;
  reportedSerial: string | undefined;
}

/** What is on the port after a capture broke off, held against the unit it was measuring. */
export type UnitAfterCapture =
  | "gone"
  /** It reports the same serial, and what a run of it needs is still being read. */
  | "reading"
  | "same"
  /** Another unit, one that does not say, or one that may not be measured as it is now. */
  | "unsettled";

/** Why the readings are not on record yet, and whether sending the same ones again can help. */
export interface SubmitFailure {
  error: ApiErrorText;
  canSendAgain: boolean;
}

/** What one write of the coefficients left behind, which the next write does not take over. */
interface UnitWriteState {
  writeResults: CalibrationWriteResults | null;
  /** Names the write to the unit, so every report of it, a retry included, is logged once. */
  writeId: string | null;
  postInfo: Record<string, unknown> | undefined;
  writeError: string | null;
  /** The unit that took the write, so a retried report names it and not the unit on the port now. */
  writtenSerial: string | undefined;
  reportError: ApiErrorText | null;
  isReported: boolean;
  verification: CalibrationRunPayload | null;
  /** How the check has just ended, until the page has read it beside what is still connected. */
  checkOutcome: PhaseResult | null;
  checkFailure: CheckFailure | null;
  hasChecked: boolean;
}

/** One unit's run and write. The rig, the procedure and the tray's rows outlive it. */
export interface UnitRunState extends UnitWriteState {
  registration: SpotRegistration | null;
  /** The device a unit whose port does not name it was said to be, picked or registered by hand. */
  chosenDevice: IotDevice | null;
  /**
   * The unit was flashed as the device chosen for it, which stays its device whatever serial its
   * new firmware reports.
   */
  isFlashedAsChosen: boolean;
  bootRead: BootRead | null;
  /** The unit handed to the flasher, which its result names whatever is on the port by then. */
  flashTarget: IotDevice | null;
  /**
   * What the bench started on, kept until the next start. A release or an edit the page learns of
   * meanwhile changes neither the steps, the rig nor the version on record.
   */
  started: RunnableCalibration | null;
  startHold: StartHold | null;
  /** The unit whose capture started last. */
  capturedUnit: CapturedUnit | null;
  captured: CapturedRun | null;
  submitFailure: SubmitFailure | null;
  isSubmitting: boolean;
  run: CalibrationRun | null;
  /** The approved calibration as the platform answered it last, with what was replaced of it since. */
  applied: DeviceCalibration | null;
  isConfirmOpen: boolean;
  isWriting: boolean;
  /** The calibration is being read again before a write, which the results on screen are not of. */
  isReadingBeforeWrite: boolean;
  /** What every write of the session together left of each block on the unit. */
  standing: CalibrationWriteResults | null;
}

export const NOTHING_WRITTEN: UnitWriteState = {
  writeResults: null,
  writeId: null,
  postInfo: undefined,
  writeError: null,
  writtenSerial: undefined,
  reportError: null,
  isReported: false,
  verification: null,
  checkOutcome: null,
  checkFailure: null,
  hasChecked: false,
};

export const INITIAL_UNIT_RUN: UnitRunState = {
  ...NOTHING_WRITTEN,
  registration: null,
  chosenDevice: null,
  isFlashedAsChosen: false,
  bootRead: null,
  flashTarget: null,
  started: null,
  startHold: null,
  capturedUnit: null,
  captured: null,
  submitFailure: null,
  isSubmitting: false,
  run: null,
  applied: null,
  isConfirmOpen: false,
  isWriting: false,
  isReadingBeforeWrite: false,
  standing: null,
};
