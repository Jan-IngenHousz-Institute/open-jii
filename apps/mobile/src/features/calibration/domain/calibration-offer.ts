import { zReportedFirmwareVersion } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type {
  CalibrationDefinitionSummary,
  CalibrationFamily,
  CalibrationFit,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { ReasonRefusal } from "@repo/api/shared/errors";
import type { DeviceIdentity } from "@repo/iot";
import { DUT_ROLE } from "@repo/iot";

type FittingVersion = Extract<CalibrationFit, { fits: true }>;

export interface OfferedCalibration {
  definition: CalibrationDefinitionSummary;
  /** The released version the sensor's firmware runs. */
  version: number;
}

export interface RefusedCalibration {
  definition: CalibrationDefinitionSummary;
  reason: ReasonRefusal;
}

export interface CalibrationOffer {
  offered: OfferedCalibration[];
  /** Refused before any run starts, such as for firmware outside every released range. */
  refused: RefusedCalibration[];
  /** Released and fitting, and left to the web bench since they need more than the phone has. */
  benchOnly: CalibrationDefinitionSummary[];
  /** The list has answered, so an empty offer means the phone has none to run. */
  isSettled: boolean;
}

/** What the sensor reported, less a version the contract would refuse, as the run leaves it out. */
export function reportedFirmware(identity: DeviceIdentity | undefined): string | undefined {
  return zReportedFirmwareVersion.safeParse(identity?.firmwareVersion).data;
}

/** A sensor that named no firmware fits only a version open at both ends. A query string is text. */
function firmwareQuery(firmware: string | undefined) {
  return firmware === undefined ? { firmwareUnreported: "true" } : { firmware };
}

/** What the version route is asked, as the run will be checked. */
export function versionQuery(definitionId: string, firmware: string | undefined) {
  return { definitionId, ...firmwareQuery(firmware) };
}

/**
 * What the list route is asked for one sensor: the family's released calibrations, each with
 * the version its firmware runs. The gate and the sheet ask the same, so they share one answer.
 */
export function offerQuery(family: CalibrationFamily, firmware: string | undefined) {
  return { family, released: "true", ...firmwareQuery(firmware) };
}

/**
 * The phone runs a calibration only when its one instrument is the sensor under test, and only
 * when it leaves the sensor's name alone: a name write is confirmed on the web bench.
 */
export function needsNoBench({ instruments, writesDeviceName }: FittingVersion): boolean {
  const isSensorAlone = instruments.every((instrument) => instrument.role === DUT_ROLE);
  return isSensorAlone && !writesDeviceName;
}

/**
 * The released calibrations of the family the operator can open, as the list route answers them
 * for this sensor, kept when the version its firmware runs needs no bench instrument. Until the
 * route answers, nothing is settled.
 */
export function calibrationOffer(
  definitions: readonly CalibrationDefinitionSummary[] | undefined,
): CalibrationOffer {
  const offered: OfferedCalibration[] = [];
  const refused: RefusedCalibration[] = [];
  const benchOnly: CalibrationDefinitionSummary[] = [];

  for (const definition of definitions ?? []) {
    const { fit } = definition;
    if (fit === undefined) {
      continue;
    }

    if (!fit.fits) {
      refused.push({ definition, reason: fit.reason });
      continue;
    }

    if (needsNoBench(fit)) {
      offered.push({ definition, version: fit.version });
    } else {
      benchOnly.push(definition);
    }
  }

  return { offered, refused, benchOnly, isSettled: definitions !== undefined };
}
