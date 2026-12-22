import type {
  CalibrationDefinitionSummary,
  CalibrationDefinitionVersion,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CaptureProcedure } from "@repo/iot";
import { DUT_ROLE } from "@repo/iot";

/** What the version route answered for one calibration, asked with the firmware the sensor reported. */
export type VersionAnswer =
  | { kind: "pending" }
  | { kind: "fits"; version: CalibrationDefinitionVersion }
  | { kind: "refused"; error: unknown };

export interface OfferedCalibration {
  definition: CalibrationDefinitionSummary;
  version: CalibrationDefinitionVersion;
}

export interface RefusedCalibration {
  definition: CalibrationDefinitionSummary;
  error: unknown;
}

export interface CalibrationOffer {
  offered: OfferedCalibration[];
  /** Refused before any run starts, such as for firmware outside every released range. */
  refused: RefusedCalibration[];
  /** Every calibration has its answer, so an empty offer means the phone has none to run. */
  isSettled: boolean;
}

/** The phone runs a calibration only when its one instrument is the sensor under test. */
export function needsNoBench(procedure: CaptureProcedure): boolean {
  return procedure.instruments.every((instrument) => instrument.role === DUT_ROLE);
}

/**
 * The released calibrations of the family the operator can open, as the list route answers
 * them, kept when the version fitting the sensor's firmware needs no bench instrument.
 */
export function calibrationOffer(
  definitions: readonly CalibrationDefinitionSummary[],
  answers: ReadonlyMap<string, VersionAnswer>,
): CalibrationOffer {
  const offered: OfferedCalibration[] = [];
  const refused: RefusedCalibration[] = [];
  let isSettled = true;

  for (const definition of definitions) {
    const answer = answers.get(definition.id) ?? { kind: "pending" };

    if (answer.kind === "pending") {
      isSettled = false;
      continue;
    }

    if (answer.kind === "refused") {
      refused.push({ definition, error: answer.error });
      continue;
    }

    if (needsNoBench(answer.version.captureProcedure)) {
      offered.push({ definition, version: answer.version });
    }
  }

  return { offered, refused, isSettled };
}
