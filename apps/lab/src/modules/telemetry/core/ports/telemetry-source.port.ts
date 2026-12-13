import type { TelemetryBatch } from "../models/telemetry.ts";

export interface TelemetrySource {
  read(windowDays: 2 | 90): Promise<TelemetryBatch>;
}
