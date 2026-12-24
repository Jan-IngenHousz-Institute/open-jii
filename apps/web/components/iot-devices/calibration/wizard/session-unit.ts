import type {
  GroupFlashEndRow,
  GroupFlashFailure,
} from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import type { ApiErrorText } from "@/util/apiError";

import type { CalibrationRun } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import type { UnitRefusal } from "./unit-admission";

/** What a sitting does for each unit, in the order it does it. */
export const SESSION_STEPS = ["registered", "flashed", "recorded", "written"] as const;
export type SessionStep = (typeof SESSION_STEPS)[number];

/**
 * Why a step failed: the platform's refusal, what the bench ran into, already in words, how a
 * flash ended, as a reason code the page translates and what the unit printed, why the unit was
 * not measured at all, or what the platform kept of a fit that produced no coefficients.
 */
export type StepReason =
  | { source: "platform"; error: ApiErrorText }
  | { source: "bench"; headline: string; detail?: ApiErrorText }
  | ({ source: "flash" } & GroupFlashFailure)
  | { source: "refused"; refusal: UnitRefusal }
  | { source: "fit"; message: string | null };

/** One step's outcome, in the per-row shape bulk registration reports: done, or failed and why. */
export type StepOutcome =
  | { status: "done" }
  // The step's work was in place before the sitting, such as a unit registered elsewhere.
  | { status: "already"; reason?: StepReason }
  // The step was left out, and the unit went on without it.
  | { status: "skipped"; reason: StepReason }
  | { status: "failed"; reason: StepReason };

/** One unit's turn on the bench. A batch is measured first and decided at review. */
export interface SessionUnit {
  /** The unit's place in the tray, counted from 1. */
  turn: number;
  serial: string;
  deviceId: string | null;
  deviceName: string | null;
  runId: string | null;
  /** A step the turn never reached is absent. */
  steps: Partial<Record<SessionStep, StepOutcome>>;
  /** Whether the unit joined the tray's group; absent when the sitting picked none. */
  joined?: StepOutcome;
}

/** What a step learnt about the unit: whatever it names replaces what the row held. */
export type UnitFacts = Partial<
  Pick<SessionUnit, "serial" | "deviceId" | "deviceName" | "runId" | "joined">
>;

/** The tray with one turn's steps set, its row made on the turn's first step. */
export function withSteps(
  units: SessionUnit[],
  turn: number,
  facts: UnitFacts,
  steps: SessionUnit["steps"],
): SessionUnit[] {
  const hasRow = units.some((unit) => unit.turn === turn);
  if (!hasRow) {
    const row: SessionUnit = {
      turn,
      serial: "",
      deviceId: null,
      deviceName: null,
      runId: null,
      ...facts,
      steps,
    };
    return [...units, row];
  }

  return units.map((unit) =>
    unit.turn === turn ? { ...unit, ...facts, steps: { ...unit.steps, ...steps } } : unit,
  );
}

/** By device once the row has one, and until then by the serial its unit reported. */
export function isRowOfAnother(
  row: SessionUnit | undefined,
  unit: { serial: string | null; deviceId: string | null },
): boolean {
  if (row === undefined) return false;
  return row.deviceId === null ? row.serial !== unit.serial : row.deviceId !== unit.deviceId;
}

export function isRecorded(unit: SessionUnit): boolean {
  return unit.steps.recorded?.status === "done";
}

/** By device, not by serial: a unit the operator names by hand has no serial of its own to match. */
export function unitAlreadyDone(units: SessionUnit[], deviceId: string): SessionUnit | undefined {
  return units.find((unit) => unit.deviceId === deviceId && isRecorded(unit));
}

/** Whether another turn of the sitting already holds a device's refusal. */
export function wasRefused(units: SessionUnit[], deviceId: string, turn: number): boolean {
  return units.some((unit) => {
    const { recorded } = unit.steps;
    const isRefused = recorded?.status === "failed" && recorded.reason.source === "refused";
    return unit.deviceId === deviceId && unit.turn !== turn && isRefused;
  });
}

/** The platform keeps a run it could not fit, which leaves the unit without coefficients. */
export function recordedOutcome({
  status,
  errorMessage,
}: Pick<CalibrationRun, "status" | "errorMessage">): StepOutcome {
  return status === "computed"
    ? { status: "done" }
    : { status: "failed", reason: { source: "fit", message: errorMessage } };
}

/**
 * A run on record counts its unit as registered: on the spot when the sitting registered it,
 * otherwise before the sitting.
 */
export function withRecorded(
  units: SessionUnit[],
  turn: number,
  facts: UnitFacts,
  recorded: StepOutcome,
): SessionUnit[] {
  const isRegisteredHere = units.some(
    (unit) => unit.turn === turn && unit.steps.registered?.status === "done",
  );
  const registered: StepOutcome = isRegisteredHere ? { status: "done" } : { status: "already" };
  return withSteps(units, turn, facts, { registered, recorded });
}

/** The write follows the review, so it lands on whichever turn recorded the reviewed run. */
export function withWritten(
  units: SessionUnit[],
  runId: string,
  written: StepOutcome,
): SessionUnit[] {
  const row = units.find((unit) => unit.runId === runId);
  return row === undefined ? units : withSteps(units, row.turn, {}, { written });
}

/** The units that could not join the tray's group, which the review names. */
export function unitsNotJoined(units: SessionUnit[]): SessionUnit[] {
  return units.filter((unit) => unit.joined?.status === "failed");
}

/**
 * A unit already on the picked release was not flashed again, and one the flash passed over is
 * measured on its own firmware; only a unit gone from its port failed.
 */
export function flashOutcome(end: GroupFlashEndRow): StepOutcome {
  switch (end.kind) {
    case "succeeded":
      return { status: "done" };
    case "skipped": {
      const reason: StepReason = { source: "flash", reason: end.reason };
      switch (end.reason.code) {
        case "ALREADY_ON_RELEASE":
          return { status: "already", reason };
        case "UNIT_NOT_CONNECTED":
          return { status: "failed", reason };
        default:
          return { status: "skipped", reason };
      }
    }
    case "failed":
      return {
        status: "failed",
        reason: {
          source: "flash",
          reason: end.reason,
          step: end.step,
          deviceMessage: end.deviceMessage,
          isUnrecorded: end.isUnrecorded,
        },
      };
  }
}
