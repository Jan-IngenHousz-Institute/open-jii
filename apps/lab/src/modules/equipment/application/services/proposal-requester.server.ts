import { and, eq, isNull, sql } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import * as s from "../../../../db/schema.ts";
import { personalScope } from "../../../privacy/infrastructure/repositories/personal-data.repository.server.ts";
import { requireOpenBorrower } from "./borrower.server.ts";
import { writeEvent } from "./register-events.server.ts";

export async function resolveProposalRequester(
  tx: Transaction,
  user: Pick<typeof s.user.$inferSelect, "id" | "name" | "email" | "emailVerified">,
  actorId: string,
) {
  const [linked] = await tx.select().from(s.people).where(eq(s.people.userId, user.id));
  if (linked) {
    await requireOpenBorrower(tx, linked.id);
    return linked.id;
  }
  if (!user.emailVerified)
    throw new Error("A verified account email is needed to submit a proposal");

  const contacts = await tx
    .select()
    .from(s.people)
    .where(sql`lower(${s.people.email}) = lower(${user.email})`);
  if (contacts.length) {
    const contact = contacts[0];
    const scope = await personalScope(tx, user.id);
    if (
      contacts.length !== 1 ||
      contact.userId !== null ||
      scope.conflictingLinkedPeople.length ||
      !scope.people.some((person) => person.id === contact.id)
    )
      throw new Error(
        "A borrower record already uses your email. Ask an administrator to check its ownership before linking it.",
      );
    await requireOpenBorrower(tx, contact.id);
    const [linked] = await tx
      .update(s.people)
      .set({ userId: user.id })
      .where(and(eq(s.people.id, contact.id), isNull(s.people.userId)))
      .returning();
    if (!linked)
      throw new Error("The borrower record changed. Ask an administrator to check its ownership.");
    await writeEvent(tx, actorId, "contact_linked", null, {
      personId: linked.id,
      userId: user.id,
      method: "verified_email",
    });
    return linked.id;
  }

  const [person] = await tx
    .insert(s.people)
    .values({
      name: user.name || user.email,
      email: user.email,
      userId: user.id,
    })
    .returning();
  await writeEvent(tx, actorId, "person_created", null, {
    personId: person.id,
    userId: user.id,
    reason: "proposal",
  });
  return person.id;
}
