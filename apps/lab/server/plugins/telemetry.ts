import { definePlugin } from "nitro";
import { database } from "../../src/db/client.server";
import { startAdministrationRefusalSummary } from "../../src/modules/identity/infrastructure/better-auth/admin-membership.server";
import { auth } from "../../src/modules/identity/infrastructure/better-auth/auth.server";
import { startNotificationWorker } from "../../src/modules/notifications/application/services/notification-worker.server";
import { startAuthRetention } from "../../src/modules/privacy/application/services/auth-retention-worker.server";
import {
	startConfiguredTelemetryScheduler,
	syncConfiguredTelemetry,
} from "../../src/modules/telemetry/application/services/telemetry-runtime.server";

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
});
