import type { APIRequestContext } from "@playwright/test";

import {
  zCalibrationDefinitionList,
  zCalibrationRunList,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type {
  CalibrationBlock,
  CalibrationRun,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3020";

/** The calibration records behind the wizard, read through the API as a user would. */
export class CalibrationApi {
  constructor(private readonly request: APIRequestContext) {}

  /** The line the device's latest bench session fitted for its PAR block, as the run records it. */
  latestParFit(deviceId: string): Promise<{ slope: number; intercept: number }> {
    return this.latestFit(deviceId, "par");
  }

  /** The line the device's latest bench session fitted for one block, as the run records it. */
  async latestFit(deviceId: string, block: string): Promise<{ slope: number; intercept: number }> {
    const fitted = await this.latestBlock(deviceId, block);
    const slope = fitted?.coefficients?.slope;
    const intercept = fitted?.coefficients?.intercept;
    if (typeof slope !== "number" || typeof intercept !== "number") {
      throw new Error(`The latest bench session on ${deviceId} recorded no fitted ${block} line`);
    }

    return { slope, intercept };
  }

  /** The SPAD coefficients the device's latest bench session fitted, as the run records them. */
  async latestSpadFit(deviceId: string): Promise<{ offset: number; scale: number; yint: number }> {
    const fitted = await this.latestBlock(deviceId, "spad");
    const offset = fitted?.coefficients?.offset;
    const scale = fitted?.coefficients?.scale;
    const yint = fitted?.coefficients?.yint;
    if (typeof offset !== "number" || typeof scale !== "number" || typeof yint !== "number") {
      throw new Error(
        `The latest bench session on ${deviceId} recorded no fitted SPAD coefficients`,
      );
    }

    return { offset, scale, yint };
  }

  private async latestBlock(
    deviceId: string,
    block: string,
  ): Promise<CalibrationBlock | undefined> {
    const runs = await this.runs(deviceId);
    const latest = runs.reduce<CalibrationRun | undefined>(
      (newest, run) => (newest === undefined || run.createdAt > newest.createdAt ? run : newest),
      undefined,
    );

    return latest?.blocks?.[block];
  }

  /** How many of the device's bench sessions of one procedure were approved. */
  async approvedRuns(deviceId: string, definitionId: string): Promise<number> {
    const runs = await this.runs(deviceId);
    return runs.filter((run) => run.definitionId === definitionId && run.status === "approved")
      .length;
  }

  /** The sitting each of the device's runs was recorded in, by run id. */
  async sittingsByRun(deviceId: string): Promise<Map<string, string | null>> {
    const runs = await this.runs(deviceId);
    return new Map(runs.map((run) => [run.id, run.sittingId]));
  }

  /** The id of the one definition whose name the pattern matches. */
  async definitionId(name: RegExp): Promise<string> {
    const definitions = zCalibrationDefinitionList.parse(
      await this.json(`${apiUrl}/api/v1/calibration-definitions`),
    );
    const matching = definitions.filter((definition) => name.test(definition.name));
    const only = matching.at(0);
    if (only === undefined || matching.length > 1) {
      throw new Error(`${String(matching.length)} calibration definitions match ${String(name)}`);
    }

    return only.id;
  }

  private async runs(deviceId: string): Promise<CalibrationRun[]> {
    return zCalibrationRunList.parse(
      await this.json(`${apiUrl}/api/v1/devices/${deviceId}/calibration-runs`),
    );
  }

  private async json(url: string): Promise<unknown> {
    const response = await this.request.get(url);
    if (!response.ok()) throw new Error(`GET ${url} answered ${response.status()}`);

    return response.json();
  }
}
