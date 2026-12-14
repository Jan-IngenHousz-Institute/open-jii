import { Inject, Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { ORPCError } from "@orpc/nest";
import { setTimeout as delay } from "node:timers/promises";

import { zRunResult } from "@repo/api/domains/agent-change/run-result.schema";
import type { RecordRunResult } from "@repo/api/domains/agent-change/run-result.schema";
import { zAgentWrite } from "@repo/api/domains/agent-change/write.schema";
import type { AgentWrite } from "@repo/api/domains/agent-change/write.schema";
import { DEFAULT_PAGE_SIZE } from "@repo/api/shared/listing";
import type { PaginatedList, PaginationQuery } from "@repo/api/shared/listing";
import { idempotencyError } from "@repo/api/shared/revision";
import {
  agentCreateRequests,
  agentRunKeys,
  agentRunResults,
  agentWrites,
  and,
  count,
  desc,
  eq,
  experiments,
  gt,
  isLivingUser,
  lockUserAccount,
  lte,
  organizationMembers,
  resourceTypeEnum,
  sql,
  workbooks,
} from "@repo/database";
import type { DatabaseInstance, Transaction } from "@repo/database";

import { AuthorizationService } from "../authorization/authorization.service";
import type { McpChangeStore } from "../mcp/operation-tools";
import { digest } from "./digest";
import { boundReport } from "./run-report";

type StartWrite = Parameters<McpChangeStore["begin"]>[0];
type FinishWrite = Parameters<McpChangeStore["finish"]>[1];

const retentionStart = sql`statement_timestamp() - interval '90 days'`;
const now = sql`statement_timestamp()`;

function conflict(message?: string): never {
  throw new ORPCError("idempotency_conflict", {
    ...idempotencyError.idempotency_conflict,
    ...(message && { message }),
  });
}

function denied(): never {
  throw new ORPCError("access_lost", { status: 403 });
}

// Drizzle errors contain query parameters, including code or measurements.
function privateWriteFailed(): never {
  throw new ORPCError("INTERNAL_SERVER_ERROR", { message: "Could not store the result." });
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

function asResult(row: typeof agentRunResults.$inferSelect) {
  return zRunResult.parse({
    ranBy: row.ranBy,
    organizationId: row.organizationId,
    visibility: "private",
    report: row.report,
    recordedAt: row.recordedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  });
}

@Injectable()
export class AgentChangeStore implements McpChangeStore {
  constructor(
    @Inject("DATABASE") private readonly db: DatabaseInstance,
    private readonly auth: AuthorizationService,
  ) {}

  async begin(request: StartWrite, signal?: AbortSignal) {
    const { userId, clientId, operation, replayAction, idempotencyKey, requestHash } = request;
    return this.db.transaction(async (tx) => {
      signal?.throwIfAborted();
      const key = idempotencyKey && {
        userId,
        clientId,
        operation,
        idempotencyKey,
        requestHash,
      };
      if (key) {
        await lockRequest(tx, [userId, clientId, operation, idempotencyKey], signal);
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
          const { outcome, targetId, targetKind } = original.write;
          if (outcome !== "succeeded")
            conflict(
              "The original request's outcome is unknown. Check the target before retrying.",
            );
          if (!targetId) denied();
          await this.checkReplayAccess(tx, userId, replayAction, targetKind, targetId);
          return { replayed: true as const, response: original.request.result };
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
          targetKind: request.targetKind,
          targetId: request.targetId,
          beforeRevision: request.beforeRevision,
          requestId: request.requestId,
        })
        .returning({ id: agentWrites.id });
      if (key) await tx.insert(agentCreateRequests).values({ ...key, writeId: write.id });
      signal?.throwIfAborted();
      return { replayed: false as const, writeId: write.id };
    });
  }

  private async checkReplayAccess(
    tx: Transaction,
    userId: string,
    action: StartWrite["replayAction"],
    targetKind: string,
    resourceId: string,
  ) {
    const resourceType = resourceTypeEnum.enumValues.find((type) => type === targetKind);
    if (!resourceType || !action) denied();
    const access = await this.auth.can(userId, { resourceType, resourceId, action }, tx);
    if (!access.allow) denied();
    if (action === "manage" && resourceType === "experiment") {
      const rows = await tx
        .select({ status: experiments.status })
        .from(experiments)
        .where(eq(experiments.id, resourceId));
      if (!rows.length || rows[0].status === "archived") denied();
    }
  }

  async finish(writeId: string, result: FinishWrite) {
    await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(agentWrites)
        .set(
          result.outcome === "failed"
            ? { outcome: "failed" }
            : {
                outcome: result.outcome,
                targetId: result.targetId,
                afterRevision: result.afterRevision,
              },
        )
        .where(and(eq(agentWrites.id, writeId), eq(agentWrites.outcome, "pending")))
        .returning({ id: agentWrites.id });
      if (!updated.length) {
        if (result.outcome === "failed") throw new ORPCError("CONFLICT");
        const rows = await tx.select().from(agentWrites).where(eq(agentWrites.id, writeId));
        const prior = rows.at(0);
        if (
          prior?.outcome === "succeeded" &&
          prior.targetId === result.targetId &&
          prior.afterRevision === result.afterRevision
        )
          return;
        throw new ORPCError("CONFLICT");
      }
      const key = eq(agentCreateRequests.writeId, writeId);
      if (result.outcome === "failed") await tx.delete(agentCreateRequests).where(key);
      else
        await tx
          .update(agentCreateRequests)
          .set({ result: result.response })
          .where(key)
          .catch(privateWriteFailed);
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
        zAgentWrite.parse({
          ...row,
          createdAt: row.createdAt.toISOString(),
        }),
      ),
    };
  }

  private async workbookAccess(tx: Transaction, userId: string, workbookId: string, lock: boolean) {
    if (lock && !(await lockUserAccount(tx, userId))) denied();
    if (!(await isLivingUser(tx, userId))) denied();
    const query = tx
      .select({ organizationId: workbooks.organizationId })
      .from(workbooks)
      .innerJoin(
        organizationMembers,
        and(
          eq(organizationMembers.organizationId, workbooks.organizationId),
          eq(organizationMembers.userId, userId),
        ),
      )
      .where(eq(workbooks.id, workbookId));
    const rows = await (lock ? query.for("share") : query);
    const row = rows.at(0);
    if (!row?.organizationId) denied();
    const access = await this.auth.can(
      userId,
      { resourceType: "workbook", resourceId: workbookId, action: "read" },
      tx,
    );
    if (!access.allow) denied();
    return row.organizationId;
  }

  async recordRunResult(ranBy: string, input: RecordRunResult) {
    const { workbookId, runId } = input;
    return this.db.transaction(async (tx) => {
      const organizationId = await this.workbookAccess(tx, ranBy, workbookId, true);
      await lockRequest(tx, [ranBy, workbookId, runId]);
      const requestHash = digest(input);
      const matches = await tx
        .select({
          row: agentRunResults,
          live: sql<boolean>`${agentRunResults.expiresAt} > statement_timestamp()`,
        })
        .from(agentRunResults)
        .where(
          and(
            eq(agentRunResults.ranBy, ranBy),
            eq(agentRunResults.workbookId, workbookId),
            eq(agentRunResults.runId, runId),
          ),
        )
        .for("share");
      const existing = matches.at(0);
      if (existing) {
        if (!existing.live) throw new ORPCError("NOT_FOUND");
        if (existing.row.organizationId !== organizationId) denied();
        if (existing.row.requestHash !== requestHash) conflict();
        return asResult(existing.row);
      }
      const reserved = await tx
        .insert(agentRunKeys)
        .values({ ranBy, workbookId, runId })
        .onConflictDoNothing()
        .returning({ runId: agentRunKeys.runId });
      if (!reserved.length) throw new ORPCError("NOT_FOUND");
      const report = boundReport(input);
      if (Date.parse(report.finishedAt) > Date.now() + 5 * 60_000)
        throw new ORPCError("BAD_REQUEST", {
          message: "The run finish time is more than five minutes in the future.",
        });
      if (Date.parse(report.finishedAt) < Date.now() - 7 * 86400000)
        throw new ORPCError("BAD_REQUEST", {
          message: "This run finished more than seven days ago.",
        });
      const [row] = await tx
        .insert(agentRunResults)
        .values({ ranBy, workbookId, runId, organizationId, requestHash, report })
        .returning()
        .catch(privateWriteFailed);
      return asResult(row);
    });
  }

  async getRunResult(
    userId: string,
    { workbookId, runId }: { workbookId: string; runId?: string },
  ) {
    return this.db.transaction(async (tx) => {
      const organizationId = await this.workbookAccess(tx, userId, workbookId, false);
      const rows = await tx
        .select()
        .from(agentRunResults)
        .where(
          and(
            eq(agentRunResults.ranBy, userId),
            eq(agentRunResults.workbookId, workbookId),
            eq(agentRunResults.organizationId, organizationId),
            runId ? eq(agentRunResults.runId, runId) : undefined,
            gt(agentRunResults.expiresAt, now),
          ),
        )
        .orderBy(desc(agentRunResults.recordedAt), desc(agentRunResults.runId))
        .limit(1);
      if (!rows.length) throw new ORPCError("NOT_FOUND");
      return asResult(rows[0]);
    });
  }

  @Cron("0 * * * *")
  async purge() {
    await this.db.delete(agentRunResults).where(lte(agentRunResults.expiresAt, now));
    await this.db.delete(agentWrites).where(lte(agentWrites.createdAt, retentionStart));
  }
}
