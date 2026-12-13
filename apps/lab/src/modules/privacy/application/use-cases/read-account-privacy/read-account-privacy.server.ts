import { desc, eq } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
import { personalScope } from "../../../infrastructure/repositories/personal-data.repository.server";
import { activeCustodyCount } from "../../services/personal-custody.server";
export async function accountPrivacy(db: Database, userId: string) {
	const scope = await personalScope(db, userId);
	return {
		activeCustody: activeCustodyCount(scope),
		conflictingContactLinks: scope.conflictingLinkedPeople.length,
		cases: await db
			.select()
			.from(s.privacyRequests)
			.where(eq(s.privacyRequests.userId, userId))
			.orderBy(desc(s.privacyRequests.requestedAt)),
		accepted: await db
			.select()
			.from(s.termsAcceptances)
			.where(eq(s.termsAcceptances.userId, userId)),
	};
}
