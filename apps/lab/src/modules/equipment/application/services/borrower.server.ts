import { eq } from "drizzle-orm";
import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
// Returns and corrections still work for deactivated contacts.
export async function requireOpenBorrower(tx: Transaction, personId: string) {
	const [person] = await tx
		.select()
		.from(s.people)
		.where(eq(s.people.id, personId));
	if (!person) throw new Error("Borrower was not found");
	const [closed] = person.userId
		? await tx
				.select()
				.from(s.accountClosures)
				.where(eq(s.accountClosures.userId, person.userId))
		: [];
	if (person.deactivatedAt || closed)
		throw new Error("This borrower is no longer accepting loans");
}
