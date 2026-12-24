import type {
  CalibrationDefinitionSummary,
  CalibrationDefinitionVersion,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CaptureProcedure } from "@repo/iot";
import { DUT_ROLE, writesDeviceName } from "@repo/iot";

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
  /** Released and fitting, and left to the web bench since they need more than the phone has. */
  benchOnly: CalibrationDefinitionSummary[];
  /** Every calibration has its answer, so an empty offer means the phone has none to run. */
  isSettled: boolean;
}

/**
 * What the version route is asked, as the run will be checked: a sensor that named no firmware
 * fits only a version open at both ends. The flag travels in a query string, so it is text.
 */
export function versionQuery(definitionId: string, firmware: string | undefined) {
  return firmware === undefined
    ? { definitionId, firmwareUnreported: "true" }
    : { definitionId, firmware };
}

/**
 * The phone runs a calibration only when its one instrument is the sensor under test, and only
 * when it leaves the sensor's name alone: a name write is confirmed on the web bench.
 */
export function needsNoBench(procedure: CaptureProcedure): boolean {
  const isSensorAlone = procedure.instruments.every((instrument) => instrument.role === DUT_ROLE);
  return isSensorAlone && !writesDeviceName(procedure, false);
}

/**
 * The released calibrations of the family the operator can open, as the list route answers
 * them, kept when the version fitting the sensor's firmware needs no bench instrument. Until
 * the list route answers, nothing is settled.
 */
export function calibrationOffer(
  definitions: readonly CalibrationDefinitionSummary[] | undefined,
  answers: ReadonlyMap<string, VersionAnswer>,
): CalibrationOffer {
  const offered: OfferedCalibration[] = [];
  const refused: RefusedCalibration[] = [];
  const benchOnly: CalibrationDefinitionSummary[] = [];
  if (definitions === undefined) {
    return { offered, refused, benchOnly, isSettled: false };
  }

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
    } else {
      benchOnly.push(definition);
    }
  }

  return { offered, refused, benchOnly, isSettled };
}
