import { definePlugin } from "nitro";

import { database } from "../../src/db/client.server.ts";
import { startAdministrationRefusalSummary } from "../../src/modules/identity/infrastructure/better-auth/admin-membership.server.ts";
import { auth } from "../../src/modules/identity/infrastructure/better-auth/auth.server.ts";
import { startNotificationWorker } from "../../src/modules/notifications/application/services/notification-worker.server.ts";
import { startAuthRetention } from "../../src/modules/privacy/application/services/auth-retention-worker.server.ts";
import {
  startConfiguredTelemetryScheduler,
  syncConfiguredTelemetry,
} from "../../src/modules/telemetry/application/services/telemetry-runtime.server.ts";

export default definePlugin((app) => {
  // Validate runtime credentials at server boot, while keeping builds independent of secrets.
  auth();
  app.hooks.hook("close", startAuthRetention(database().db));
  app.hooks.hook("close", startAdministrationRefusalSummary());
  const stop = startConfiguredTelemetryScheduler(process.env, () =>
    syncConfiguredTelemetry(database(), process.env),
  );
  app.hooks.hook("close", stop);
  app.hooks.hook("close", startNotificationWorker(database(), process.env));
  app.hooks.hook("close", () => database().client.end());
});
