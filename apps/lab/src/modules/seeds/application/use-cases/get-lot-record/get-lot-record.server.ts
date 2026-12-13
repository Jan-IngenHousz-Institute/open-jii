import { eq } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { SeedError } from "../../../core/models/seed-error";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";

export function getLotRecord(
	db: Database,
	authorize: SeedAuthorization,
	code: string,
) {
	return seedRead(authorize, async (scope) => {
		const [row] = await db
			.select()
			.from(s.seedLots)
			.where(seedWhere(scope, s.seedLots, eq(s.seedLots.code, code)));
		if (!row) throw new SeedError("Seed record was not found");
		const packets = await db
			.select()
			.from(s.seedPackets)
			.where(seedWhere(scope, s.seedPackets, eq(s.seedPackets.lotId, row.id)));
		return { ...row, packets };
	});
}
