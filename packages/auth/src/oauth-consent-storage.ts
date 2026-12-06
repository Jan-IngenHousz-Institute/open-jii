import type { DBAdapter } from "better-auth";
import { APIError } from "better-auth/api";

import type { DatabaseInstance, DbOrTx } from "@repo/database";
import {
  and,
  eq,
  inArray,
  isLivingUser,
  lockUserAccount,
  oauthConsents,
  verifications,
} from "@repo/database";

import {
  authorizationCodeCandidates,
  consentDeletionId,
  isAuthorizationCodeOf,
  readCodeOwner,
} from "./oauth-consent-removal.ts";

type AdapterOver = (database: DbOrTx) => DBAdapter;

type CreateInput<T> = Parameters<DBAdapter["create"]>[0] & { data: Omit<T, "id"> };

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

function textField(data: object, field: string) {
  const value: unknown = (data as Record<string, unknown>)[field];
  return typeof value === "string" ? value : undefined;
}

function approvalUserId({ model, data }: CreateInput<unknown>) {
  return model === "oauthConsent" ? textField(data, "userId") : undefined;
}

function codeOwner({ model, data }: CreateInput<unknown>) {
  const value = model === "verification" ? textField(data, "value") : undefined;
  return value === undefined ? undefined : readCodeOwner(value);
}

export function withOAuthConsentStorage(
  adapterOver: AdapterOver,
  database: DatabaseInstance,
): DBAdapter {
  const adapter = adapterOver(database);
  return {
    ...adapter,
    async create<T extends Record<string, unknown>, R = T>(input: CreateInput<T>): Promise<R> {
      const userId = approvalUserId(input);
      if (userId !== undefined) {
        // Account closure takes this lock in update mode and removes approvals before it commits.
        return database.transaction(async (tx) => {
          if (!(await lockUserAccount(tx, userId)) || !(await isLivingUser(tx, userId))) {
            throw new APIError("FORBIDDEN", {
              error: "access_denied",
              error_description: "The account is closed.",
            });
          }
          return adapterOver(tx).create<T, R>(input);
        });
      }

      const code = codeOwner(input);
      if (code === undefined) return adapter.create<T, R>(input);
      // Removing an approval deletes it before sweeping its codes, so a code inserted while
      // the approval row is held here is swept, and one that finds the row gone is refused.
      return database.transaction(async (tx) => {
        const approval = await tx
          .select({ id: oauthConsents.id })
          .from(oauthConsents)
          .where(
            and(
              eq(oauthConsents.userId, code.userId),
              eq(oauthConsents.clientId, code.query.client_id),
            ),
          )
          .for("key share");
        if (!approval.length) return null as R;
        return adapterOver(tx).create<T, R>(input);
      });
    },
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
