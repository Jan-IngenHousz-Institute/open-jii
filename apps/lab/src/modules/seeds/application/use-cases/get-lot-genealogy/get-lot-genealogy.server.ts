import { asc, eq } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { seedWhere } from "../../../infrastructure/repositories/seed-scope.server.ts";
import { requireHarvestLot } from "../../services/harvest.server.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { seedRead } from "../../services/seed-store.server.ts";

export function getLotGenealogy(
	db: Database,
	authorize: SeedAuthorization,
	lotId: string,
) {
	return seedRead(authorize, async (scope) => {
		const root = await requireHarvestLot(db, scope, lotId);
		const parents = await db
			.select({
				role: s.seedLotParents.role,
				lotId: s.seedLots.id,
				code: s.seedLots.code,
			})
			.from(s.seedLotParents)
			.leftJoin(
				s.seedLots,
				seedWhere(
					scope,
					s.seedLots,
					eq(s.seedLots.id, s.seedLotParents.parentLotId),
				),
			)
			.where(
				seedWhere(
					scope,
					s.seedLotParents,
					eq(s.seedLotParents.childLotId, root.id),
				),
			)
			.orderBy(asc(s.seedLotParents.role));
		const children = await db
			.select({
				role: s.seedLotParents.role,
				lotId: s.seedLots.id,
				code: s.seedLots.code,
			})
			.from(s.seedLotParents)
			.innerJoin(
				s.seedLots,
				seedWhere(
					scope,
					s.seedLots,
					eq(s.seedLots.id, s.seedLotParents.childLotId),
				),
			)
			.where(
				seedWhere(
					scope,
					s.seedLotParents,
					eq(s.seedLotParents.parentLotId, root.id),
				),
			)
			.orderBy(asc(s.seedLots.code));
		return { lot: { id: root.id, code: root.code }, parents, children };
	});
}
