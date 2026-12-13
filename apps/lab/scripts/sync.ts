import { database } from "../src/db/client.server.ts";
import { syncConfiguredTelemetry } from "../src/modules/telemetry/application/services/telemetry-runtime.server.ts";
import { telemetryAvailability } from "../src/modules/telemetry/core/rules/telemetry-config.ts";
import {
  syncCommandSummary,
  syncWindowArgument,
} from "../src/modules/telemetry/presentation/sync-cli.server.ts";

try {
  // Reject malformed or extra options before constructing a database/source.
  const windowDays = syncWindowArgument(process.argv.slice(2));
  const availability = telemetryAvailability(process.env);
  if (!availability.enabled) {
    console.info(
      JSON.stringify({
        mode: "disabled",
        status: "disabled",
        message: availability.message,
      }),
    );
    process.exitCode = 1;
  } else {
    const store = database();
    try {
      const run = await syncConfiguredTelemetry(store, process.env, {
        windowDays,
      });
      const mode = process.env.TELEMETRY_SOURCE === "fixtures" ? "fixtures" : "databricks";
      console.info(JSON.stringify(syncCommandSummary(run, mode)));
      // A lock-skipped task has not proved either read or reconciliation.
      if (run.status !== "success") process.exitCode = 1;
    } finally {
      await store.client.end();
    }
  }
} catch {
  console.info(
    JSON.stringify({
      status: "failed",
      message: "Telemetry command failed; check arguments, configuration and sync history",
    }),
  );
  process.exitCode = 1;
}
