import { eq } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { SeedError } from "../../../core/models/seed-error";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server";
import type { SeedAuthorization } from "../../services/seed-authorization.server";
import { seedRead } from "../../services/seed-store.server";

export function getPacketRecord(
	db: Database,
	authorize: SeedAuthorization,
	labelCode: string,
) {
	return seedRead(authorize, async (scope) => {
		const [row] = await db
			.select()
			.from(s.seedPackets)
			.where(
				seedWhere(scope, s.seedPackets, eq(s.seedPackets.labelCode, labelCode)),
			);
		if (!row) throw new SeedError("Seed record was not found");
		return row;
	});
}
