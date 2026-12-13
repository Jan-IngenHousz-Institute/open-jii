import { and, eq, inArray, sql } from "drizzle-orm";

import type { Actor } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { experimentUrl } from "../../../core/models/proposal.ts";
import { proposalLineDelivery } from "../../../core/rules/proposal-delivery.ts";
import { proposalEditState } from "../../../core/rules/proposal-draft.ts";
import { readProposalContents } from "../../../infrastructure/repositories/proposal-contents.repository.server.ts";
import { proposalRecordById } from "../../services/proposal-access.server.ts";
export async function readProposal(db: Database, actor: Actor, id: string) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set transaction isolation level repeatable read, read only`);
    const proposal = await proposalRecordById(tx, actor, id);
    const saved = await readProposalContents(tx, proposal);
    const link = experimentUrl.safeParse(proposal.experimentUrl);
    const history = await tx
      .select({
        id: s.events.id,
        ts: s.events.ts,
        kind: s.events.kind,
        payload: s.events.payload,
      })
      .from(s.events)
      .where(sql`${s.events.payload}->>'proposalId' = ${id}`)
      .orderBy(s.events.ts);

    const messages = await tx
      .select({
        id: s.proposalMessages.id,
        body: s.proposalMessages.body,
        authorUserId: s.proposalMessages.authorUserId,
        authorName: s.user.name,
        createdAt: s.proposalMessages.createdAt,
      })
      .from(s.proposalMessages)
      .innerJoin(s.user, eq(s.user.id, s.proposalMessages.authorUserId))
      .where(eq(s.proposalMessages.proposalId, id))
      .orderBy(s.proposalMessages.createdAt);
    const requests = await tx.select().from(s.requests).where(eq(s.requests.proposalId, id));
    const units = requests.length
      ? await tx
          .select({
            allocation: s.allocations,
            asset: s.assets,
            typeName: s.assetTypes.name,
            activityWindowHours: s.assetTypes.activityWindowHours,
          })
          .from(s.allocations)
          .innerJoin(s.assets, eq(s.assets.id, s.allocations.assetId))
          .innerJoin(s.assetTypes, eq(s.assetTypes.id, s.assets.typeId))
          .where(
            inArray(
              s.allocations.requestId,
              requests.map((row) => row.id),
            ),
          )
      : [];
    const unitIds = units.map((row) => row.asset.id);
    const faults = unitIds.length
      ? await tx
          .select()
          .from(s.errors)
          .where(and(inArray(s.errors.assetId, unitIds), sql`${s.errors.resolvedAt} IS NULL`))
      : [];

    const delivered = proposalLineDelivery(
      saved.lines,
      units.map((row) => ({ ...row.allocation, typeId: row.asset.typeId })),
    );
    const now = new Date();
    return {
      proposal,
      messages,
      requests,
      units: units.map((row) => ({
        ...row,
        siteId:
          saved.lines.find((line) => line.requestId === row.allocation.requestId)?.siteId ?? null,
        overdue:
          row.allocation.status === "active" &&
          row.asset.status !== "lost" &&
          !!row.allocation.expectedEndAt &&
          row.allocation.expectedEndAt < now,
        activity:
          !row.activityWindowHours || !row.asset.lastSeenAt
            ? "unknown"
            : now.getTime() - row.asset.lastSeenAt.getTime() <= row.activityWindowHours * 3600000
              ? "active"
              : "idle",
        faults: faults.filter((fault) => fault.assetId === row.asset.id),
      })),
      experimentLink: link.success && link.data ? link.data : null,
      ...saved,
      lines: delivered,
      history,
      editState: proposalEditState(proposal, saved),
    };
  });
}
