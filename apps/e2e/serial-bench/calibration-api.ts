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

  /** The line the device's latest bench session fitted for its PAR block, as the run records it. */
  async latestParFit(deviceId: string): Promise<{ slope: number; intercept: number }> {
    const runs = zCalibrationRunList.parse(
      await this.json(`${apiUrl}/api/v1/devices/${deviceId}/calibration-runs`),
    );
    const latest = runs.reduce<CalibrationRun | undefined>(
      (newest, run) => (newest === undefined || run.createdAt > newest.createdAt ? run : newest),
      undefined,
    );
    const par: CalibrationBlock | undefined = latest?.blocks?.par;
    const slope = par?.coefficients?.slope;
    const intercept = par?.coefficients?.intercept;
    if (typeof slope !== "number" || typeof intercept !== "number") {
      throw new Error(`The latest bench session on ${deviceId} recorded no fitted PAR line`);
    }

    return { slope, intercept };
  }

  private async json(url: string): Promise<unknown> {
    const response = await this.request.get(url);
    if (!response.ok()) throw new Error(`GET ${url} answered ${response.status()}`);

    return response.json();
  }
}
