import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";

export function listOpenDiscoveries(db: Database) {
	return db
		.select()
		.from(s.unregisteredDevices)
		.where(isNull(s.unregisteredDevices.dismissedAt))
		.orderBy(desc(s.unregisteredDevices.lastSeenAt));
}

export function listRegisteredSerials(db: Database) {
	return db
		.select({ serial: s.assets.serialNumber, kind: s.assetTypes.key })
		.from(s.assets)
		.innerJoin(s.assetTypes, eq(s.assets.typeId, s.assetTypes.id));
}

export function findOpenDiscoveries(db: Database, ids: string[]) {
	return db
		.select()
		.from(s.unregisteredDevices)
		.where(
			and(
				inArray(s.unregisteredDevices.id, ids),
				isNull(s.unregisteredDevices.dismissedAt),
			),
		);
}

export function dismissOpenDiscoveries(tx: Transaction, ids: string[]) {
	return tx
		.update(s.unregisteredDevices)
		.set({ dismissedAt: new Date() })
		.where(
			and(
				inArray(s.unregisteredDevices.id, ids),
				isNull(s.unregisteredDevices.dismissedAt),
			),
		)
		.returning();
}
