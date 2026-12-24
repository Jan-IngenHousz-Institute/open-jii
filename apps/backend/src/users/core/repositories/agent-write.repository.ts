import { Inject, Injectable } from "@nestjs/common";
import { setTimeout as delay } from "node:timers/promises";

import { zAgentWrite } from "@repo/api/domains/agent-write/write.schema";
import type { AgentWrite } from "@repo/api/domains/agent-write/write.schema";
import { DEFAULT_PAGE_SIZE } from "@repo/api/shared/listing";
import type { PaginatedList, PaginationQuery } from "@repo/api/shared/listing";
import { idempotencyError } from "@repo/api/shared/revision";
import {
  agentCreateRequests,
  agentWrites,
  and,
  count,
  desc,
  eq,
  gt,
  lte,
  isNull,
  ne,
  oauthConsents,
  sql,
} from "@repo/database";
import type { DatabaseInstance, Transaction } from "@repo/database";

import { ASSISTANT_CLIENT } from "../../../common/config/agent-requests";
import { ApiGrantService } from "../../../common/modules/mcp/services/auth/api-grant";
import type {
  StartWrite,
  FinishWrite,
} from "../../../common/modules/mcp/services/dispatch/agent-write.port";
import { AppError } from "../../../common/utils/fp-utils";

const retentionStart = sql`statement_timestamp() - interval '90 days'`;

function conflict(message?: string): never {
  throw AppError.conflict(
    message ?? idempotencyError.idempotency_conflict.message,
    "idempotency_conflict",
  );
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

@Injectable()
export class AgentWriteRepository {
  constructor(
    @Inject("DATABASE") private readonly db: DatabaseInstance,
    private readonly grants: ApiGrantService,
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
        requestHash,
      };
      if (key) await lockRequest(tx, [userId, clientId, operation, idempotencyKey], signal);
      const allowed = request.authorize
        ? await request.authorize(tx)
        : await this.grants.lockWrite(tx, request);
      if (!allowed) throw AppError.forbidden("Access lost.", "access_lost");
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
        if (result.outcome === "failed") throw AppError.conflict();
        const rows = await tx.select().from(agentWrites).where(eq(agentWrites.id, writeId));
        if (rows.at(0)?.outcome === result.outcome) return;
        throw AppError.conflict();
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

  async listDisconnected(userId: string) {
    return this.db
      .selectDistinctOn([agentWrites.clientId], {
        userId: agentWrites.userId,
        clientId: agentWrites.clientId,
        clientName: agentWrites.clientName,
      })
      .from(agentWrites)
      .leftJoin(
        oauthConsents,
        and(
          eq(oauthConsents.clientId, agentWrites.clientId),
          eq(oauthConsents.userId, agentWrites.userId),
        ),
      )
      .where(
        and(
          eq(agentWrites.userId, userId),
          isNull(oauthConsents.id),
          // The assistant is part of openJII, not an app someone can connect.
          ne(agentWrites.clientId, ASSISTANT_CLIENT.id),
          gt(agentWrites.createdAt, retentionStart),
        ),
      )
      .orderBy(agentWrites.clientId, desc(agentWrites.createdAt), desc(agentWrites.id));
  }

  async purge() {
    await this.db.delete(agentWrites).where(lte(agentWrites.createdAt, retentionStart));
  }
}
