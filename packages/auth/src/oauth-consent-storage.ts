import type { DBAdapter } from "better-auth";

import type { DatabaseInstance, DbOrTx } from "@repo/database";
import { eq, inArray, oauthConsents, verifications } from "@repo/database";

import {
  authorizationCodeCandidates,
  consentDeletionId,
  isAuthorizationCodeOf,
} from "./oauth-consent-removal.ts";

export async function removeAuthorizationCodes(tx: DbOrTx, userId: string, clientId?: string) {
  const candidates = await tx
    .select({ id: verifications.id, value: verifications.value })
    .from(verifications)
    .where(authorizationCodeCandidates(userId, clientId, new Date()));
  const codeIds = candidates
    .filter(({ value }) => isAuthorizationCodeOf(value, userId, clientId))
    .map(({ id }) => id);
  if (codeIds.length) {
    await tx.delete(verifications).where(inArray(verifications.id, codeIds));
  }
}

export function withOAuthConsentStorage(adapter: DBAdapter, database: DatabaseInstance): DBAdapter {
  return {
    ...adapter,
    async delete(input) {
      const id = consentDeletionId(input);
      if (id === undefined) return adapter.delete(input);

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
        await removeAuthorizationCodes(tx, userId, clientId);
      });
    },
  };
}
