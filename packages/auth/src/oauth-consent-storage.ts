import type { DBAdapter } from "better-auth";
import { z } from "zod";

import type { DatabaseInstance } from "@repo/database";
import { and, eq, gt, inArray, like, oauthConsents, sql, verifications } from "@repo/database";

const authorizationCodeIdentifier = "^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$";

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

function jsonFieldPattern(field: string, value: string) {
  const fragment = `${JSON.stringify(field)}:${JSON.stringify(value)}`;
  return `%${fragment.replace(/[\\%_]/g, "\\$&")}%`;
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
      // Consent and token removal: drop it when Better Auth 1.8 lands (better-auth/better-auth#10386).
      await database.transaction(async (tx) => {
        const removed = await tx
          .delete(oauthConsents)
          .where(eq(oauthConsents.id, id))
          .returning({ userId: oauthConsents.userId, clientId: oauthConsents.clientId });
        if (!removed.length) return;
        const [{ userId, clientId }] = removed;
        if (!userId) return;

        // Code removal: keep until upstream drops codes with consent (better-auth/better-auth#11318).
        const candidates = await tx
          .select({ id: verifications.id, value: verifications.value })
          .from(verifications)
          .where(
            and(
              gt(verifications.expiresAt, new Date()),
              sql`${verifications.identifier} ~ ${authorizationCodeIdentifier}`,
              like(verifications.value, jsonFieldPattern("userId", userId)),
              like(verifications.value, jsonFieldPattern("client_id", clientId)),
            ),
          );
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
