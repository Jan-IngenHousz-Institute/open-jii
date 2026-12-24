import type { CalibrationRunPayload } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CapturePayload } from "@repo/iot";

/** The interpreter never yields null cells in practice; the contract has no room for them. */
export function toRunPayload(payload: CapturePayload): CalibrationRunPayload {
  const result: CalibrationRunPayload = {};
  for (const [series, rows] of Object.entries(payload)) {
    result[series] = rows.map((row) =>
      Object.fromEntries(Object.entries(row).filter(([, cell]) => cell !== null)),
    );
  }
  return result;
}
