import { eq } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { personalScope } from "../../../infrastructure/repositories/personal-data.repository.server";
import { activeCustodyCount } from "../../services/personal-custody.server";
export async function privacyQueue(db: Database) {
	const rows = await db
		.select({
			request: s.privacyRequests,
			name: s.user.name,
			email: s.user.email,
		})
		.from(s.privacyRequests)
		.innerJoin(s.user, eq(s.user.id, s.privacyRequests.userId))
		.orderBy(s.privacyRequests.requestedAt);
	return Promise.all(
		rows.map(async (r) => {
			const scope = await personalScope(db, r.request.userId);
			return {
				...r,
				activeCustody: activeCustodyCount(scope),
				conflictingContactLinks: scope.conflictingLinkedPeople.length,
			};
		}),
	);
}
