import type { createDatabase } from "../../../../db/client.server.ts";
import {
  fleetScope,
  fleetStaleMinutes,
  telemetryAvailability,
} from "../../core/rules/telemetry-config.ts";
import { createTelemetrySource } from "../../infrastructure/adapters/telemetry-source.server.ts";
import { runTelemetrySync } from "../use-cases/run-telemetry-sync/run-telemetry-sync.server.ts";
import { startTelemetryScheduler } from "./telemetry-scheduler.server.ts";

export async function syncConfiguredTelemetry(
  store: ReturnType<typeof createDatabase>,
  environment: Record<string, string | undefined>,
  options: { windowDays?: 2 | 90 } = {},
) {
  const availability = telemetryAvailability(environment);
  if (!availability.enabled) throw new Error(availability.message ?? "Telemetry is unavailable");
  const source = createTelemetrySource(environment);
  const result = await runTelemetrySync(store, source, {
    batteryLowV: Number(environment.BATTERY_LOW_V ?? "3.5"),
    windowDays: options.windowDays,
  });
  // Fixed fields only: no driver errors, identities, query text or credentials.
  console.info(
    JSON.stringify({
      event: "equipment.telemetry.sync",
      status: result.status,
    }),
  );
  return result;
}

export function startConfiguredTelemetryScheduler(
  environment: Record<string, string | undefined>,
  job: () => Promise<unknown>,
) {
  if (!telemetryAvailability(environment).enabled) return () => {};
  fleetScope(environment);
  fleetStaleMinutes(environment);
  return startTelemetryScheduler(job, Number(environment.SYNC_INTERVAL_MINUTES ?? "10"));
}
