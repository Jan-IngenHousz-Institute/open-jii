import { eq } from "drizzle-orm";
import type { Database } from "../../../../../db/client.server";
import * as s from "../../../../../db/schema";
export async function readEmailPreference(db: Database, userId: string) {
	const [row] = await db
		.select()
		.from(s.notificationPreferences)
		.where(eq(s.notificationPreferences.userId, userId));
	return row?.emailEnabled ?? true;
}
