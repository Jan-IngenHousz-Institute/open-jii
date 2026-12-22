import type { ApiErrorText } from "@/util/apiError";

/** What a sitting does for each unit, in the order it does it. */
export const SESSION_STEPS = ["registered", "recorded", "written"] as const;
export type SessionStep = (typeof SESSION_STEPS)[number];

/** Why a step failed: the platform's refusal, or what the bench ran into, already in words. */
export type StepReason =
  | { source: "platform"; error: ApiErrorText }
  | { source: "bench"; headline: string; detail?: string };

/** One step's outcome, in the per-row shape bulk registration reports: done, or failed and why. */
export type StepOutcome =
  | { status: "done" }
  // The step's work was in place before the sitting, such as a unit registered elsewhere.
  | { status: "already" }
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
}

/** What a step learnt about the unit: whatever it names replaces what the row held. */
export type UnitFacts = Partial<Pick<SessionUnit, "serial" | "deviceId" | "deviceName" | "runId">>;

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

export function isRecorded(unit: SessionUnit): boolean {
  return unit.steps.recorded?.status === "done";
}

/** By device, not by serial: a unit the operator names by hand has no serial of its own to match. */
export function unitAlreadyDone(units: SessionUnit[], deviceId: string): SessionUnit | undefined {
  return units.find((unit) => unit.deviceId === deviceId && isRecorded(unit));
}

/**
 * A run recorded counts its unit as registered: on the spot when the sitting registered it,
 * otherwise before the sitting.
 */
export function withRecorded(units: SessionUnit[], turn: number, facts: UnitFacts): SessionUnit[] {
  const isRegisteredHere = units.some(
    (unit) => unit.turn === turn && unit.steps.registered?.status === "done",
  );
  const registered: StepOutcome = isRegisteredHere ? { status: "done" } : { status: "already" };
  return withSteps(units, turn, facts, { registered, recorded: { status: "done" } });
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
