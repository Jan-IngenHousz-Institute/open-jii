import { ambitStoredCoefficients } from "./device-info.ts";
import type { AmbitDeviceInfo } from "./device-info.ts";
import type { AmbitSpectralCalibration } from "./response-parsers.ts";

/** Firmware that predates `get_spec_cal` answers it as an unknown command. */
export type AmbitSpectralCalibrationRead =
  | { reported: true; values: AmbitSpectralCalibration }
  | { reported: false };

/**
 * An Ambit's stored configuration at one moment, as a run records it: the boot dump's
 * fields as printed and the spectral calibration `get_spec_cal` adds. The MAC is the dump's
 * hex word, byte-reversed against the serial `INFO` reports, so it is evidence and never
 * the unit's identity.
 */
export interface AmbitDeviceState {
  family: "ambit";
  mac?: string;
  firmwareVersion?: string;
  firmwareDate?: string;
  name?: string;
  coefficients: Record<string, number>;
  mlxCoefficients?: number[];
  actinicCurve?: Record<string, number>;
  baseline?: number[];
  /** Absent when the read failed, which leaves the snapshot incomplete. */
  spectralCalibration?: AmbitSpectralCalibrationRead;
  isComplete: boolean;
}

const STORED_COEFFICIENT_COUNT = 6;

export function ambitDeviceState(
  info: AmbitDeviceInfo,
  spectralCalibration: AmbitSpectralCalibrationRead | undefined,
): AmbitDeviceState {
  const coefficients = ambitStoredCoefficients(info);

  // The dump is read on a timeout, so a unit that stopped early printed only some lines.
  const isDumpWhole =
    info.mac !== undefined &&
    info.firmwareVersion !== undefined &&
    info.name !== undefined &&
    Object.keys(coefficients).length === STORED_COEFFICIENT_COUNT &&
    info.mlxCalibration !== undefined &&
    info.actinicCurve !== undefined &&
    info.adpdCalibration !== undefined;

  return {
    family: "ambit",
    ...(info.mac !== undefined ? { mac: info.mac } : {}),
    ...(info.firmwareVersion !== undefined ? { firmwareVersion: info.firmwareVersion } : {}),
    ...(info.firmwareDate !== undefined ? { firmwareDate: info.firmwareDate } : {}),
    ...(info.name !== undefined ? { name: info.name } : {}),
    coefficients,
    ...(info.mlxCalibration !== undefined ? { mlxCoefficients: info.mlxCalibration } : {}),
    ...(info.actinicCurve !== undefined
      ? { actinicCurve: Object.fromEntries(Object.entries(info.actinicCurve)) }
      : {}),
    ...(info.adpdCalibration !== undefined ? { baseline: info.adpdCalibration } : {}),
    ...(spectralCalibration !== undefined ? { spectralCalibration } : {}),
    isComplete: isDumpWhole && spectralCalibration !== undefined,
  };
}
