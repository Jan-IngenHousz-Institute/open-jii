import { database } from "../src/db/client.server";
import { maintainProposals } from "../src/modules/equipment/application/use-cases/maintain-proposals/maintain-proposals.server";
import { deliverOutbox } from "../src/modules/notifications/application/use-cases/deliver-outbox/deliver-outbox.server";
import {
	notificationRetentionDays,
	pruneNotifications,
} from "../src/modules/notifications/application/use-cases/prune-notifications/prune-notifications.server";
import { configuredDelivery } from "../src/modules/notifications/infrastructure/adapters/notification-delivery.server";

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
