import type { createDatabase } from "../../../../db/client.server.ts";
import { maintainProposals } from "../../../equipment/application/use-cases/maintain-proposals/maintain-proposals.server.ts";
import { configuredDelivery } from "../../infrastructure/adapters/notification-delivery.server.ts";
import { deliverOutbox } from "../use-cases/deliver-outbox/deliver-outbox.server.ts";
import {
  notificationRetentionDays,
  pruneNotifications,
} from "../use-cases/prune-notifications/prune-notifications.server.ts";
import { readOutboxHealth } from "../use-cases/read-outbox-health/read-outbox-health.server.ts";
export function startNotificationWorker(
  store: ReturnType<typeof createDatabase>,
  environment: Record<string, string | undefined>,
) {
  // Recovery copies may contain queued deliveries and encrypted destinations.
  // Return before configuration, pruning, leasing or creating a timer.
  if (environment.NOTIFICATIONS_DELIVERY === "disabled") return async () => {};
  const db = store.db;
  let active: Promise<unknown> | undefined;
  let stopped = false;
  let lastCleanup = 0;
  let lastHealth: number | undefined;
  const retentionDays = notificationRetentionDays(environment);
  const deliver = configuredDelivery(db, environment);
  const tick = () => {
    if (stopped || active) return;
    active = (async () => {
      const now = new Date();
      if (now.getTime() - lastCleanup >= 3600000) {
        await maintainProposals(db, environment, now);
        await pruneNotifications(db, retentionDays, now);
        lastCleanup = now.getTime();
      }
      const processed = await deliverOutbox(store, deliver);
      if (lastHealth === undefined || Date.now() - lastHealth >= 60000) {
        const health = await readOutboxHealth(db);
        console.info(
          JSON.stringify({
            event: "equipment.notifications.health",
            ...health,
          }),
        );
        lastHealth = Date.now();
      }
      return processed;
    })()
      .catch(() => {
        console.error("[notifications] Worker could not update the outbox");
      })
      .finally(() => {
        active = undefined;
      });
  };
  const timer = setInterval(tick, 15000);
  timer.unref();
  tick();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await active;
  };
}
