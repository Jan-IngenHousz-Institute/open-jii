import { tryGetCurrentAuthEndpointContext } from "@better-auth/core/context";
import type { BetterAuthOptions, DBAdapter } from "better-auth";
import { APIError } from "better-auth/api";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";

import type { DatabaseInstance, DbOrTx, Transaction } from "@repo/database";
import {
  agentWrites,
  and,
  gt,
  eq,
  inArray,
  isLivingUser,
  lockUserAccount,
  oauthAccessTokens,
  oauthConsents,
  oauthRefreshTokens,
  sql,
  verifications,
} from "@repo/database";
import { API_POLICY, API_READ } from "@repo/mcp/tool-registry";

import {
  agentWritesEnabled,
  validApiScopes,
  withoutWrites,
  mcpDispatchTimeoutMs,
  mcpResource,
  MCP_SCOPES,
} from "./mcp.ts";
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

const userInfoRequest = z.object({ userinfo: z.record(z.string(), z.unknown()) });

const providerClaims = z.object({
  claims: z.array(z.string()).optional(),
  advertisedMetadata: z.object({ claims_supported: z.array(z.string()).optional() }).optional(),
});

const approvalGrant = z.object({
  scopes: z.array(z.string()),
  resources: z.array(z.string()).nullish(),
  requestedUserInfoClaims: z.array(z.string()).nullish(),
});

const approvalInput = approvalGrant.extend({
  userId: z.string(),
  clientId: z.string(),
  updatedAt: z.date(),
});

const writtenApproval = approvalInput.extend({ id: z.string() });

type ApprovalGrant = z.infer<typeof approvalGrant>;
type ApprovalUpdate = Parameters<DBAdapter["update"]>[0];

const postgresUuid = /^[0-9a-f]{4}(?:-?[0-9a-f]{4}){7}$/i;

// PostgreSQL accepts braces and optional separators between four-digit groups.
export const oauthConsentId = z.string().refine((id) => {
  const digits = id.startsWith("{") && id.endsWith("}") ? id.slice(1, -1) : id;
  return postgresUuid.test(digits);
});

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

function approvalCovers(approval: ApprovalGrant, grant: ApprovalGrant) {
  const within = (requested: string[] | null | undefined, granted: string[] | null | undefined) =>
    (requested ?? []).every((entry) => granted?.includes(entry));
  return (
    within(grant.scopes, approval.scopes) &&
    within(grant.requestedUserInfoClaims, approval.requestedUserInfoClaims) &&
    within(grant.resources, approval.resources)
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

// Only a selection on the current consent form can add API access.
// A legacy approval remains narrow even if its client asks for more later.
function selectedPolicy(approval: ApprovalGrant) {
  const invalid = () => {
    throw new APIError("BAD_REQUEST", { error: "invalid_scope" });
  };
  if (!validApiScopes(approval.scopes)) return invalid();
  if (!approval.scopes.includes(API_READ)) return 1;
  const endpoint = tryGetCurrentAuthEndpointContext();
  const body = z
    .object({ accept: z.literal(true), oauth_query: z.string(), scope: z.string() })
    .safeParse(endpoint?.body).data;
  const requested = body && new URLSearchParams(body.oauth_query).get("scope")?.split(" ");
  const selected = body?.scope.split(" ");
  if (
    !approval.resources?.includes(mcpResource) ||
    endpoint?.headers?.get("x-openjii-write-policy") !== String(API_POLICY) ||
    approval.scopes.some((scope) => !requested?.includes(scope) || !selected?.includes(scope)) ||
    (!agentWritesEnabled && approval.scopes.includes(MCP_SCOPES.write))
  )
    return invalid();
  return API_POLICY;
}

function canIssue(scopes: string[], policy: number) {
  return (
    validApiScopes(scopes) &&
    (!scopes.includes(API_READ) || policy === API_POLICY) &&
    (agentWritesEnabled || !scopes.includes(MCP_SCOPES.write))
  );
}

function grantsWrites(grant: ApprovalGrant) {
  return (
    grant.scopes.includes(MCP_SCOPES.read) &&
    grant.scopes.includes(MCP_SCOPES.write) &&
    grant.resources?.includes(mcpResource) === true
  );
}

function writeReference(grant: { id: string; writeGrantVersion: number }) {
  return `${grant.id}:${grant.writeGrantVersion}`;
}

// Wait outside the revocation transaction so dispatch sees the new permission and can finish.
async function waitForPendingWrites(database: DatabaseInstance, userId: string, clientId: string) {
  const deadline = performance.now() + mcpDispatchTimeoutMs;
  const reservations = await database
    .select({ id: agentWrites.id })
    .from(agentWrites)
    .where(
      and(
        eq(agentWrites.userId, userId),
        eq(agentWrites.clientId, clientId),
        eq(agentWrites.outcome, "pending"),
        gt(
          agentWrites.createdAt,
          sql`statement_timestamp() - ${mcpDispatchTimeoutMs} * interval '1 millisecond'`,
        ),
      ),
    );
  if (!reservations.length) return;
  const ids = reservations.map(({ id }) => id);
  while (performance.now() < deadline) {
    await delay(50);
    const pending = await database
      .select({ id: agentWrites.id })
      .from(agentWrites)
      .where(and(inArray(agentWrites.id, ids), eq(agentWrites.outcome, "pending")))
      .limit(1);
    if (!pending.length) return;
  }
}

async function revokeNarrowedGrant(
  tx: Transaction,
  before: ApprovalGrant,
  after: z.infer<typeof writtenApproval>,
) {
  if (approvalCovers(after, before)) return;
  const { userId, clientId } = after;
  // The refresh-token delete also cascades to its access tokens. Some opaque tokens have no refresh token.
  await tx
    .delete(oauthRefreshTokens)
    .where(and(eq(oauthRefreshTokens.userId, userId), eq(oauthRefreshTokens.clientId, clientId)));
  await tx
    .delete(oauthAccessTokens)
    .where(and(eq(oauthAccessTokens.userId, userId), eq(oauthAccessTokens.clientId, clientId)));
  await removeAuthorizationCodes(tx, userId, clientId);
}

function firstRow<Row>(rows: Row[]): Row | undefined {
  return rows[0];
}

function textField(data: object, field: string) {
  const fields: Record<string, unknown> = { ...data };
  const value = fields[field];
  return typeof value === "string" ? value : undefined;
}

function unwrittenAdapterRow<Row>(): Row {
  // Better Auth accepts null when a write is refused, but DBAdapter.create types only a row.
  return null as Row;
}

function approvalUserId({ model, data }: CreateInput<unknown>) {
  return model === "oauthConsent" ? textField(data, "userId") : undefined;
}

function userToken({ model, data }: CreateInput<unknown>) {
  if (model !== "oauthAccessToken" && model !== "oauthRefreshToken") return undefined;
  const userId = textField(data, "userId");
  if (!userId) return undefined;
  return {
    userId,
    clientId: z.string().parse(textField(data, "clientId")),
    grant: approvalGrant.parse(data),
    reference: textField(data, "referenceId"),
  };
}

async function lockedApproval(
  tx: Transaction,
  userId: string,
  clientId: string,
  lock: "share" | "update",
) {
  return firstRow(
    await tx
      .select()
      .from(oauthConsents)
      .where(and(eq(oauthConsents.userId, userId), eq(oauthConsents.clientId, clientId)))
      .for(lock),
  );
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
  approval: z.infer<typeof writtenApproval>,
  before?: ApprovalGrant,
): Promise<OAuthApprovalWrite> {
  if (approval.scopes.includes(MCP_SCOPES.write)) {
    const endpoint = tryGetCurrentAuthEndpointContext();
    const selected = z.object({ scope: z.string() }).safeParse(endpoint?.body).data;
    if (
      !agentWritesEnabled ||
      !approval.scopes.includes(MCP_SCOPES.read) ||
      !selected?.scope.split(" ").includes(MCP_SCOPES.write)
    ) {
      throw new APIError("BAD_REQUEST", { error: "invalid_scope" });
    }
  }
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
  const raw = z.record(z.string(), z.unknown()).parse(JSON.parse(value));
  const parsed = codeGrant.safeParse(raw);
  return parsed.success ? { ...parsed.data, raw } : null;
}

function writeRequested() {
  const request = z
    .object({ oauth_query: z.string() })
    .safeParse(tryGetCurrentAuthEndpointContext()?.body).data;
  return (
    request &&
    new URLSearchParams(request.oauth_query).get("scope")?.split(" ").includes(MCP_SCOPES.write)
  );
}

async function updateApproval<T>(
  tx: Transaction,
  adapter: DBAdapter,
  input: ApprovalUpdate,
  before: ApprovalGrant & { writePolicyVersion: number },
) {
  const updated = await adapter.update<T>({
    ...input,
    update: {
      ...input.update,
      ...("resources" in input.update
        ? { resources: approvalGrant.shape.resources.parse(input.update.resources) ?? null }
        : {}),
    },
  });
  if (!updated) return { row: updated, write: undefined };
  const after = writtenApproval.parse(updated);
  const hadWrite = grantsWrites(before);
  const hasWrite = grantsWrites(after);
  const writePolicyVersion = selectedPolicy(after);
  const rotate =
    hadWrite !== hasWrite ||
    writePolicyVersion !== before.writePolicyVersion ||
    before.scopes.includes(API_READ) !== after.scopes.includes(API_READ);
  if (rotate || writeRequested()) {
    await tx
      .update(oauthConsents)
      .set({
        writePolicyVersion,
        writeGrantVersion: rotate ? sql`${oauthConsents.writeGrantVersion} + 1` : undefined,
        writeDeclined: !!writeRequested() && !hasWrite,
      })
      .where(eq(oauthConsents.id, after.id));
  }
  await revokeNarrowedGrant(tx, before, after);
  return {
    row: updated,
    write: await committedWrite(tx, after, before),
    revoked: hadWrite && rotate,
  };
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
    async findOne<T>(input: Parameters<DBAdapter["findOne"]>[0]): Promise<T | null> {
      const id = approvalTargetId(input);
      if (id !== undefined && !oauthConsentId.safeParse(id).success) return null;
      const row = await adapter.findOne<T>(input);
      if (
        !agentWritesEnabled &&
        input.model === "oauthRefreshToken" &&
        row &&
        typeof row === "object" &&
        "scopes" in row &&
        Array.isArray(row.scopes)
      ) {
        return {
          ...row,
          scopes: withoutWrites(z.array(z.string()).parse(row.scopes)),
          ...(!row.scopes.includes(API_READ) && { referenceId: null }),
        };
      }
      return row;
    },
    async create<T extends Record<string, unknown>, R = T>(input: CreateInput<T>): Promise<R> {
      const userId = approvalUserId(input);
      const clientId = userId === undefined ? undefined : textField(input.data, "clientId");
      if (userId !== undefined && clientId !== undefined) {
        const { row, write, revoked } = await database.transaction(async (tx) => {
          await assertOpenAccount(tx, userId);
          // A first approval has no row to lock. Recheck after serializing creates for this pair.
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext('oauth_consent'), hashtext(${JSON.stringify([userId, clientId])}))`,
          );
          const before = await lockedApproval(tx, userId, clientId, "update");
          const transactionAdapter = adapterOver(tx);
          if (before) {
            const { scopes, resources, requestedUserInfoClaims, updatedAt } = approvalInput.parse(
              input.data,
            );
            return updateApproval<R>(
              tx,
              transactionAdapter,
              {
                model: input.model,
                where: [{ field: "id", value: before.id }],
                update: { scopes, resources, requestedUserInfoClaims, updatedAt },
              },
              before,
            );
          }
          const created = await transactionAdapter.create<T, R>(input);
          const approval = writtenApproval.parse(created);
          const writePolicyVersion = selectedPolicy(approval);
          if (writeRequested() || writePolicyVersion === API_POLICY) {
            await tx
              .update(oauthConsents)
              .set({
                writePolicyVersion,
                writeDeclined: !!writeRequested() && !grantsWrites(approval),
              })
              .where(eq(oauthConsents.id, approval.id));
          }
          return {
            row: created,
            revoked: false,
            write: await committedWrite(tx, approval),
          };
        });
        if (write && revoked) await waitForPendingWrites(database, write.userId, write.clientId);
        if (write) await recordOAuthApprovalWrite(write);
        return row ?? unwrittenAdapterRow<R>();
      }

      const token = userToken(input);
      if (token) {
        return database.transaction(async (tx) => {
          // Keep the account, approval and token lock order used during grant removal.
          await lockUserAccount(tx, token.userId);
          const approval = await lockedApproval(tx, token.userId, token.clientId, "share");
          if (
            !approval ||
            !approvalCovers(approval, token.grant) ||
            !canIssue(token.grant.scopes, approval.writePolicyVersion) ||
            (token.grant.scopes.includes(API_READ) && token.reference !== writeReference(approval))
          ) {
            throw new APIError("BAD_REQUEST", {
              error: "invalid_grant",
              error_description: "The approval does not cover this grant.",
            });
          }
          return adapterOver(tx).create<T, R>(input);
        });
      }

      const code = storedCode(input);
      if (code === undefined) return adapter.create<T, R>(input);
      if (code === null) return unwrittenAdapterRow<R>();
      // Removal deletes an approval before sweeping its codes, and re-approval updates it, so
      // a code stored while the row is held here is swept or predates the change, and one that
      // waits reads the approval as it now stands.
      return database.transaction(async (tx) => {
        const approval = await lockedApproval(tx, code.userId, code.query.client_id, "share");
        if (
          !approval ||
          !approvalCovers(approval, {
            scopes: code.query.scope?.split(" ").filter(Boolean) ?? [],
            requestedUserInfoClaims: requestedUserInfoClaims(code.query.claims, claims),
            resources: code.resource,
          })
        )
          return unwrittenAdapterRow<R>();
        const requested = code.query.scope?.split(" ") ?? [];
        if (!canIssue(requested, approval.writePolicyVersion)) return unwrittenAdapterRow<R>();
        if (!requested.includes(API_READ)) {
          return adapterOver(tx).create<T, R>(input);
        }

        // Better Auth carries this server-only value through token refresh. A reconnect
        // gets a different consent ID, so it cannot reactivate a disconnected token.
        const value = JSON.stringify({ ...code.raw, referenceId: writeReference(approval) });
        return adapterOver(tx).create<T, R>({ ...input, data: { ...input.data, value } });
      });
    },
    async update<T>(input: ApprovalUpdate): Promise<T | null> {
      const id = approvalTargetId(input);
      if (id === undefined) return adapter.update<T>(input);

      const { row, write, revoked } = await database.transaction(async (tx) => {
        const owner = firstRow(
          await tx
            .select({ userId: oauthConsents.userId })
            .from(oauthConsents)
            .where(eq(oauthConsents.id, id)),
        );
        // The account before the approval row: the order account closure locks them in.
        if (!owner) return { row: null, write: undefined };
        if (!owner.userId) return { row: await adapterOver(tx).update<T>(input), write: undefined };
        await assertOpenAccount(tx, owner.userId);
        const before = firstRow(
          await tx
            .select({
              scopes: oauthConsents.scopes,
              resources: oauthConsents.resources,
              requestedUserInfoClaims: oauthConsents.requestedUserInfoClaims,
              writePolicyVersion: oauthConsents.writePolicyVersion,
            })
            .from(oauthConsents)
            .where(eq(oauthConsents.id, id))
            .for("update"),
        );
        if (!before) return { row: null, write: undefined };
        return updateApproval<T>(tx, adapterOver(tx), input, before);
      });
      if (write && revoked) await waitForPendingWrites(database, write.userId, write.clientId);
      if (write) await recordOAuthApprovalWrite(write);
      return row;
    },
    async delete(input) {
      const id = approvalTargetId(input);
      if (id === undefined) return adapter.delete(input);

      // Consent and token removal: drop it when Better Auth 1.8 lands (better-auth/better-auth#10386).
      const revoked = await database.transaction(async (tx) => {
        const removed = await tx.delete(oauthConsents).where(eq(oauthConsents.id, id)).returning({
          userId: oauthConsents.userId,
          clientId: oauthConsents.clientId,
          scopes: oauthConsents.scopes,
        });
        if (!removed.length) return;
        const [{ userId, clientId, scopes }] = removed;
        if (!userId) return;

        // Code removal: keep until upstream drops codes with consent (better-auth/better-auth#11318).
        await removeAuthorizationCodes(tx, userId, clientId);
        return scopes.includes(MCP_SCOPES.write) ? { userId, clientId } : undefined;
      });
      if (revoked) await waitForPendingWrites(database, revoked.userId, revoked.clientId);
    },
  };
}
