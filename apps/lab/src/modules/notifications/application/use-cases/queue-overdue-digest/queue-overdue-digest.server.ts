import { and, eq, sql } from "drizzle-orm";

import type { Transaction } from "../../../../../common/transaction.server.ts";
import * as s from "../../../../../db/schema.ts";
import { writeEvent } from "../../../../equipment/application/services/register-events.server.ts";
import { readOverdueAllocations } from "../../../infrastructure/repositories/overdue-allocations.repository.server.ts";

// Called only under the domain transaction and privacy locks held by maintenance.
// The append-only event is the durable week marker across workers/restarts.
export async function enqueueOverdueDigest(tx: Transaction, now: Date) {
  if (now.getUTCDay() !== 1) return 0;
  const weekOf = now.toISOString().slice(0, 10);
  const [setting] = await tx
    .select()
    .from(s.notificationSettings)
    .where(eq(s.notificationSettings.channel, "email"));
  if (!setting?.enabled || !setting.events.includes("allocation_overdue")) return 0;
  const [recorded] = await tx
    .select({ id: s.events.id })
    .from(s.events)
    .where(
      and(
        eq(s.events.kind, "allocation_overdue_digest"),
        sql`${s.events.payload}->>'weekOf' = ${weekOf}`,
      ),
    );
  if (recorded) return 0;
  const overdue = await readOverdueAllocations(tx, now);
  if (!overdue.length) return 0;
  const admins = await tx
    .select({ id: s.user.id })
    .from(s.user)
    .where(
      and(
        sql`'admin' = any(string_to_array(${s.user.role}, ','))`,
        eq(s.user.emailVerified, true),
        sql`coalesce(${s.user.banned},false) = false`,
        eq(s.user.accessStatus, "approved"),
        sql`not exists (select 1 from ${s.accountClosures} where ${s.accountClosures.userId} = ${s.user.id})`,
      ),
    );
  if (!admins.length) return 0;
  const event = await writeEvent(tx, "system:proposals", "allocation_overdue_digest", null, {
    weekOf,
    allocations: overdue.length,
  });
  for (const admin of admins)
    await tx.insert(s.notificationOutbox).values({
      eventId: event.id,
      channel: "email",
      recipientUserId: admin.id,
      message: { event: "allocation_overdue", weekOf },
    });
  return 1;
}
