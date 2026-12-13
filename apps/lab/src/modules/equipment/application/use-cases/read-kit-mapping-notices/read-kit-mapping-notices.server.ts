import { isNotNull } from "drizzle-orm";
import type { Transaction } from "../../../../../common/transaction.server";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
export async function readKitMappingNotices(db: Database | Transaction) {
	return db
		.select({
			key: s.kitRules.key,
			expectedTypeKey: s.kitRules.unmappedTypeKey,
			notice: s.kitRules.mappingIssue,
		})
		.from(s.kitRules)
		.where(isNotNull(s.kitRules.mappingIssue))
		.orderBy(s.kitRules.order);
}
