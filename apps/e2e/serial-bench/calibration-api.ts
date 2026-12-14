import type { APIRequestContext } from "@playwright/test";

import { zCalibrationRunList } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type {
  CalibrationBlock,
  CalibrationRun,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3020";

/** The calibration records behind the wizard, read through the API as a user would. */
export class CalibrationApi {
  constructor(private readonly request: APIRequestContext) {}

  /** The condition number the fit script reported for the spectral block of the device's latest session. */
  async latestConditionNumber(deviceId: string): Promise<unknown> {
    const runs = zCalibrationRunList.parse(
      await this.json(`${apiUrl}/api/v1/devices/${deviceId}/calibration-runs`),
    );
    const latest = runs.reduce<CalibrationRun | undefined>(
      (newest, run) => (newest === undefined || run.createdAt > newest.createdAt ? run : newest),
      undefined,
    );
    const spec: CalibrationBlock | undefined = latest?.blocks?.spec;

    return spec?.quality?.condition_number;
  }

  private async json(url: string): Promise<unknown> {
    const response = await this.request.get(url);
    if (!response.ok()) throw new Error(`GET ${url} answered ${response.status()}`);

    return response.json();
  }
}
