import { Inject, Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { ORPCError } from "@orpc/server";
import { setTimeout as delay } from "node:timers/promises";

import { zAgentWrite } from "@repo/api/domains/agent-change/write.schema";
import type { AgentWrite } from "@repo/api/domains/agent-change/write.schema";
import { DEFAULT_PAGE_SIZE } from "@repo/api/shared/listing";
import type { PaginatedList, PaginationQuery } from "@repo/api/shared/listing";
import { idempotencyError } from "@repo/api/shared/revision";
import { MCP_SCOPES, mcpResource } from "@repo/auth/mcp";
import {
  agentCreateRequests,
  agentWrites,
  and,
  count,
  desc,
  eq,
  gt,
  lte,
  oauthClients,
  oauthConsents,
  sql,
} from "@repo/database";
import type { DatabaseInstance, Transaction } from "@repo/database";
import { API_POLICY, API_READ, API_WRITE } from "@repo/mcp/tool-registry";

import { OperationCatalogue } from "../common/modules/mcp/services/catalogue/operation-catalogue";
import { digest } from "../common/modules/mcp/services/dispatch/digest";
import type { McpChangeStore } from "../common/modules/mcp/services/dispatch/operation-tools";

type StartWrite = Parameters<McpChangeStore["begin"]>[0];
type FinishWrite = Parameters<McpChangeStore["finish"]>[1];

const retentionStart = sql`statement_timestamp() - interval '90 days'`;

function conflict(message?: string): never {
  throw new ORPCError("idempotency_conflict", {
    ...idempotencyError.idempotency_conflict,
    ...(message && { message }),
  });
}

function denied(): never {
  throw new ORPCError("access_lost");
}

async function lockRequest(tx: Transaction, key: string[], signal?: AbortSignal) {
  // The first caller has no row yet. Wait for its transaction before checking for a retry.
  const hash = sql`hashtextextended(${JSON.stringify(key)}, 0)`;
  if (!signal) {
    await tx.execute(sql`select pg_advisory_xact_lock(${hash})`);
    return;
  }
  for (;;) {
    signal.throwIfAborted();
    const [row] = await tx.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(${hash}) as locked`,
    );
    if (row.locked) return;
    await delay(25, undefined, { signal });
  }
}

// A reservation can wait behind a concurrent retry. Recheck the live grant after waiting
// and hold it through reservation or replay. The route checks it again before dispatch.
async function assertWriteGrant(
  tx: Transaction,
  request: StartWrite,
  catalogue: OperationCatalogue,
) {
  const { clientId, userId, grantId, grantVersion, writePolicyVersion, operation } = request;
  if (writePolicyVersion !== API_POLICY || !catalogue.published(operation)?.mutation) denied();
  const grants = await tx
    .select({
      disabled: oauthClients.disabled,
      scopes: oauthConsents.scopes,
      resources: oauthConsents.resources,
    })
    .from(oauthConsents)
    .innerJoin(oauthClients, eq(oauthConsents.clientId, oauthClients.clientId))
    .where(
      and(
        eq(oauthConsents.userId, userId),
        eq(oauthConsents.clientId, clientId),
        eq(oauthConsents.id, grantId),
        eq(oauthConsents.writeGrantVersion, grantVersion),
        eq(oauthConsents.writePolicyVersion, writePolicyVersion),
      ),
    )
    .for("share");
  const grant = grants.at(0);
  if (
    !grant ||
    grant.disabled ||
    !grant.scopes.includes(API_READ) ||
    !grant.scopes.includes(API_WRITE) ||
    !grant.resources?.includes(mcpResource) ||
    !grant.scopes.includes(MCP_SCOPES.read) ||
    !grant.scopes.includes(MCP_SCOPES.write)
  )
    denied();
}

@Injectable()
export class AgentChangeStore implements McpChangeStore {
  constructor(
    @Inject("DATABASE") private readonly db: DatabaseInstance,
    private readonly catalogue: OperationCatalogue,
  ) {}

  async begin(request: StartWrite, signal?: AbortSignal) {
    const { userId, clientId, operation, idempotencyKey, requestHash } = request;
    return this.db.transaction(async (tx) => {
      signal?.throwIfAborted();
      const key = idempotencyKey && {
        userId,
        clientId,
        operation,
        idempotencyKey,
        // A reconnected client cannot reclaim a receipt from an earlier grant.
        requestHash: digest([
          requestHash,
          request.grantId,
          request.grantVersion,
          request.writePolicyVersion,
        ]),
      };
      if (key) await lockRequest(tx, [userId, clientId, operation, idempotencyKey], signal);
      await assertWriteGrant(tx, request, this.catalogue);
      signal?.throwIfAborted();
      if (key) {
        const originals = await tx
          .select({
            request: agentCreateRequests,
            write: agentWrites,
            expired: sql<boolean>`${agentWrites.createdAt} <= ${retentionStart}`,
          })
          .from(agentCreateRequests)
          .innerJoin(agentWrites, eq(agentWrites.id, agentCreateRequests.writeId))
          .where(
            and(
              eq(agentCreateRequests.userId, userId),
              eq(agentCreateRequests.clientId, clientId),
              eq(agentCreateRequests.operation, operation),
              eq(agentCreateRequests.idempotencyKey, idempotencyKey),
            ),
          );
        const original = originals.at(0);
        if (original?.expired) {
          await tx.delete(agentWrites).where(eq(agentWrites.id, original.write.id));
        } else if (original) {
          if (original.request.requestHash !== key.requestHash) conflict();
          if (original.write.outcome === "failed")
            conflict(
              "This request failed. Check the target for any effects before taking further action.",
            );
          if (original.write.outcome === "partial")
            conflict(
              "This request partially completed. Check individual results. Do not repeat the batch.",
            );
          if (original.write.outcome === "pending")
            conflict(
              "The original request's outcome is unknown. Check the target before retrying.",
            );
          conflict("This request already succeeded. Check Connected apps.");
        }
      }
      signal?.throwIfAborted();
      const [write] = await tx
        .insert(agentWrites)
        .values({
          userId,
          clientId,
          operation,
          clientName: request.clientName,
          requestId: request.requestId,
        })
        .returning({ id: agentWrites.id });
      if (key) await tx.insert(agentCreateRequests).values({ ...key, writeId: write.id });
      signal?.throwIfAborted();
      return { writeId: write.id };
    });
  }

  async finish(writeId: string, result: FinishWrite) {
    await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(agentWrites)
        .set({ outcome: result.outcome })
        .where(and(eq(agentWrites.id, writeId), eq(agentWrites.outcome, "pending")))
        .returning({ operation: agentWrites.operation });
      if (!updated.length) {
        if (result.outcome === "failed") throw new ORPCError("CONFLICT");
        const rows = await tx.select().from(agentWrites).where(eq(agentWrites.id, writeId));
        if (rows.at(0)?.outcome === result.outcome) return;
        throw new ORPCError("CONFLICT");
      }
      const key = eq(agentCreateRequests.writeId, writeId);
      if (result.outcome === "failed" && result.notSent)
        await tx.delete(agentCreateRequests).where(key);
    });
  }

  async listForClient(
    userId: string,
    clientId: string,
    { page = 1, pageSize = DEFAULT_PAGE_SIZE }: PaginationQuery = {},
  ): Promise<PaginatedList<AgentWrite>> {
    const where = and(
      eq(agentWrites.userId, userId),
      eq(agentWrites.clientId, clientId),
      gt(agentWrites.createdAt, retentionStart),
    );
    const [{ totalCount }] = await this.db
      .select({ totalCount: count() })
      .from(agentWrites)
      .where(where);
    const rows = await this.db
      .select()
      .from(agentWrites)
      .where(where)
      .orderBy(desc(agentWrites.createdAt), desc(agentWrites.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    return {
      page,
      pageSize,
      totalCount,
      totalPages: Math.ceil(totalCount / pageSize),
      items: rows.map((row) =>
        zAgentWrite.parse({ ...row, createdAt: row.createdAt.toISOString() }),
      ),
    };
  }

  @Cron("0 * * * *")
  async purge() {
    await this.db.delete(agentWrites).where(lte(agentWrites.createdAt, retentionStart));
  }
}
