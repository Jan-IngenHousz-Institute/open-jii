import type { DBAdapter } from "better-auth";
import { z } from "zod";

import type { DatabaseInstance } from "@repo/database";
import { and, eq, gt, inArray, like, oauthConsents, verifications } from "@repo/database";

const authorizationCodeOwner = z.object({
  type: z.literal("authorization_code"),
  userId: z.string(),
  query: z.object({ client_id: z.string() }),
});

function readCodeOwner(value: string) {
  try {
    const parsed: unknown = JSON.parse(value);
    return authorizationCodeOwner.safeParse(parsed).data;
  } catch {
    return undefined;
  }
}

export function withOAuthConsentStorage(adapter: DBAdapter, database: DatabaseInstance): DBAdapter {
  return {
    ...adapter,
    async delete(input) {
      const [filter] = input.where;
      if (
        input.model !== "oauthConsent" ||
        input.where.length !== 1 ||
        filter.field !== "id" ||
        typeof filter.value !== "string" ||
        (filter.operator !== undefined && filter.operator !== "eq")
      ) {
        return adapter.delete(input);
      }

      const id = filter.value;
      await database.transaction(async (tx) => {
        const removed = await tx
          .delete(oauthConsents)
          .where(eq(oauthConsents.id, id))
          .returning({ userId: oauthConsents.userId, clientId: oauthConsents.clientId });
        if (!removed.length) return;
        const [{ userId, clientId }] = removed;
        if (!userId) return;

        const candidates = await tx
          .select({ id: verifications.id, value: verifications.value })
          .from(verifications)
          .where(and(gt(verifications.expiresAt, new Date()), like(verifications.value, "{%")));
        const codeIds = candidates
          .filter(({ value }) => {
            const code = readCodeOwner(value);
            return code?.userId === userId && code.query.client_id === clientId;
          })
          .map(({ id: codeId }) => codeId);
        if (codeIds.length) {
          await tx.delete(verifications).where(inArray(verifications.id, codeIds));
        }
      });
    },
  };
}
