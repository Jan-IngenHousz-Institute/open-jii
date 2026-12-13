import { database } from "../src/db/client.server.ts";
import { maintainProposals } from "../src/modules/equipment/application/use-cases/maintain-proposals/maintain-proposals.server.ts";
import { configuredAuthProviders } from "../src/modules/identity/core/rules/auth-config.server.ts";
import { deliverOutbox } from "../src/modules/notifications/application/use-cases/deliver-outbox/deliver-outbox.server.ts";
import {
	notificationRetentionDays,
	pruneNotifications,
} from "../src/modules/notifications/application/use-cases/prune-notifications/prune-notifications.server.ts";
import { configuredDelivery } from "../src/modules/notifications/infrastructure/adapters/notification-delivery.server.ts";

configuredAuthProviders(process.env);
if (process.env.NOTIFICATIONS_DELIVERY === "disabled") {
	console.info(JSON.stringify({ status: "disabled" }));
	process.exit(0);
}
const store = database();
try {
	await maintainProposals(store.db, process.env);
	await pruneNotifications(store.db, notificationRetentionDays(process.env));
	const count = await deliverOutbox(
		store,
		configuredDelivery(store.db, process.env),
	);
	console.info(JSON.stringify({ processed: count }));
} catch {
	console.error(
		"Notification worker failed. Check database connectivity and configuration.",
	);
	process.exitCode = 1;
} finally {
	await store.client.end();
}
