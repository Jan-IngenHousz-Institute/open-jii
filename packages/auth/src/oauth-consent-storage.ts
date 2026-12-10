import type { BetterAuthOptions, DBAdapter } from "better-auth";
import { APIError } from "better-auth/api";
import { z } from "zod";

import type { DatabaseInstance, DbOrTx, Transaction } from "@repo/database";
import {
  and,
  eq,
  inArray,
  isLivingUser,
  lockUserAccount,
  oauthConsents,
  sql,
  verifications,
} from "@repo/database";

import type { OAuthApprovalWrite } from "./oauth-approval-write.ts";
import { recordOAuthApprovalWrite } from "./oauth-approval-write.ts";
import {
  authorizationCodeCandidates,
  authorizationCodeOwner,
  approvalTargetId,
  isAuthorizationCodeOf,
  readCodeOwner,
} from "./oauth-consent-removal.ts";

type AdapterOver = (database: DbOrTx) => DBAdapter;

const codeGrant = authorizationCodeOwner.extend({
  query: authorizationCodeOwner.shape.query.extend({
    scope: z.string().optional(),
    claims: z.string().optional(),
  }),
  resource: z.array(z.string()).optional(),
});

type CodeGrant = z.infer<typeof codeGrant>;

const userInfoRequest = z.object({ userinfo: z.record(z.string(), z.unknown()) });

const providerClaims = z.object({
  claims: z.array(z.string()).optional(),
  advertisedMetadata: z.object({ claims_supported: z.array(z.string()).optional() }).optional(),
});

const writtenApproval = z.object({
  id: z.string(),
  userId: z.string(),
  clientId: z.string(),
  scopes: z.array(z.string()),
  updatedAt: z.date(),
});

interface ApprovalGrant {
  scopes: string[];
  resources: string[] | null;
  requestedUserInfoClaims: string[] | null;
}

// The claims the provider matches userinfo requests against.
function supportedClaims(options: BetterAuthOptions) {
  const provider = options.plugins?.find((plugin) => plugin.id === "oauth-provider");
  const parsed = providerClaims.safeParse(provider?.options).data;
  return parsed?.advertisedMetadata?.claims_supported ?? parsed?.claims ?? [];
}

function requestedUserInfoClaims(claims: string | undefined, supported: readonly string[]) {
  if (claims === undefined) return [];
  let request: unknown;
  try {
    request = JSON.parse(claims);
  } catch {
    return [];
  }
  const userinfo = userInfoRequest.safeParse(request).data?.userinfo ?? {};
  return Object.keys(userinfo).filter((name) => supported.includes(name));
}

// The provider's own check before it issues a code: scopes, userinfo claims, then resources.
function approvalCovers(approval: ApprovalGrant, code: CodeGrant, supported: readonly string[]) {
  const within = (requested: string[], granted: string[] | null) =>
    requested.every((entry) => (granted ?? []).includes(entry));
  return (
    within(code.query.scope?.split(" ").filter(Boolean) ?? [], approval.scopes) &&
    within(
      requestedUserInfoClaims(code.query.claims, supported),
      approval.requestedUserInfoClaims,
    ) &&
    within(code.resource ?? [], approval.resources)
  );
}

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

function firstRow<Row>(rows: Row[]): Row | undefined {
  return rows[0];
}

function textField(data: object, field: string) {
  const value: unknown = (data as Record<string, unknown>)[field];
  return typeof value === "string" ? value : undefined;
}

function approvalUserId({ model, data }: CreateInput<unknown>) {
  return model === "oauthConsent" ? textField(data, "userId") : undefined;
}

// Account closure takes this lock in update mode and removes approvals before it commits.
async function assertOpenAccount(tx: Transaction, userId: string) {
  if (!(await lockUserAccount(tx, userId)) || !(await isLivingUser(tx, userId))) {
    throw new APIError("FORBIDDEN", {
      error: "access_denied",
      error_description: "The account is closed.",
    });
  }
}

// The transaction id never repeats, and each transaction here writes one approval.
async function committedWrite(
  tx: Transaction,
  row: unknown,
  before?: { scopes: string[] },
): Promise<OAuthApprovalWrite> {
  const approval = writtenApproval.parse(row);
  const [{ writeId }] = await tx.execute<{ writeId: string }>(
    sql`select pg_current_xact_id()::text as "writeId"`,
  );
  return {
    writeId,
    approvalId: approval.id,
    userId: approval.userId,
    clientId: approval.clientId,
    created: before === undefined,
    scopesBefore: before?.scopes ?? [],
    scopesAfter: approval.scopes,
    savedAt: approval.updatedAt,
  };
}

function storedCode({ model, data }: CreateInput<unknown>) {
  const value = model === "verification" ? textField(data, "value") : undefined;
  if (value === undefined || readCodeOwner(value) === undefined) return undefined;
  return codeGrant.safeParse(JSON.parse(value)).data ?? null;
}

export function withOAuthConsentStorage(
  adapterOver: AdapterOver,
  database: DatabaseInstance,
  options: BetterAuthOptions,
): DBAdapter {
  const adapter = adapterOver(database);
  const claims = supportedClaims(options);
  return {
    ...adapter,
    async create<T extends Record<string, unknown>, R = T>(input: CreateInput<T>): Promise<R> {
      const userId = approvalUserId(input);
      if (userId !== undefined) {
        const { row, write } = await database.transaction(async (tx) => {
          await assertOpenAccount(tx, userId);
          const created = await adapterOver(tx).create<T, R>(input);
          return { row: created, write: await committedWrite(tx, created) };
        });
        await recordOAuthApprovalWrite(write);
        return row;
      }

      const code = storedCode(input);
      if (code === undefined) return adapter.create<T, R>(input);
      if (code === null) return null as R;
      // Removal deletes an approval before sweeping its codes, and re-approval updates it, so
      // a code stored while the row is held here is swept or predates the change, and one that
      // waits reads the approval as it now stands.
      return database.transaction(async (tx) => {
        const approval = firstRow(
          await tx
            .select({
              scopes: oauthConsents.scopes,
              resources: oauthConsents.resources,
              requestedUserInfoClaims: oauthConsents.requestedUserInfoClaims,
            })
            .from(oauthConsents)
            .where(
              and(
                eq(oauthConsents.userId, code.userId),
                eq(oauthConsents.clientId, code.query.client_id),
              ),
            )
            .for("share"),
        );
        if (!approval || !approvalCovers(approval, code, claims)) return null as R;
        return adapterOver(tx).create<T, R>(input);
      });
    },
    async update<T>(input: Parameters<DBAdapter["update"]>[0]): Promise<T | null> {
      const id = approvalTargetId(input);
      if (id === undefined) return adapter.update<T>(input);

      const { row, write } = await database.transaction(async (tx) => {
        const owner = firstRow(
          await tx
            .select({ userId: oauthConsents.userId })
            .from(oauthConsents)
            .where(eq(oauthConsents.id, id)),
        );
        // The account before the approval row: the order account closure locks them in.
        if (owner?.userId) await assertOpenAccount(tx, owner.userId);
        const before = firstRow(
          await tx
            .select({ scopes: oauthConsents.scopes })
            .from(oauthConsents)
            .where(eq(oauthConsents.id, id))
            .for("update"),
        );
        if (!before) return { row: null, write: undefined };
        const updated = await adapterOver(tx).update<T>(input);
        const write = owner?.userId ? await committedWrite(tx, updated, before) : undefined;
        return { row: updated, write };
      });
      if (write) await recordOAuthApprovalWrite(write);
      return row;
    },
    async delete(input) {
      const id = approvalTargetId(input);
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
