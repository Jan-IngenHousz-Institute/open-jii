import { and, asc, eq } from "drizzle-orm";
import type { Transaction } from "../../../../../common/transaction.server";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import type { SeedScope } from "../../../core/models/seed-access";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";
import { storagePlaces } from "../../services/storage-places.server";

async function storageSnapshot(tx: Transaction, scope: SeedScope) {
	const places = await storagePlaces(tx, scope);
	const packets = await tx
		.select({
			id: s.seedPackets.id,
			code: s.seedPackets.code,
			lotId: s.seedPackets.lotId,
			lotCode: s.seedLots.code,
			placeId: s.seedPackets.placeId,
		})
		.from(s.seedPackets)
		.innerJoin(
			s.seedLots,
			and(eq(s.seedLots.id, s.seedPackets.lotId), seedWhere(scope, s.seedLots)),
		)
		.where(seedWhere(scope, s.seedPackets))
		.orderBy(asc(s.seedPackets.code));
	return {
		places: places.map((place) => ({
			...place,
			packets: packets.filter((packet) => packet.placeId === place.id),
		})),
		notStored: packets.filter((packet) => packet.placeId === null),
	};
}

export function listPlaces(db: Database, authorize: SeedAuthorization) {
	return seedRead(authorize, (scope) =>
		db.transaction((tx) => storageSnapshot(tx, scope), {
			isolationLevel: "repeatable read",
			accessMode: "read only",
		}),
	);
}
