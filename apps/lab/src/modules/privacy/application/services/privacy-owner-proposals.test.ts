import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { proposalSupportContext } from "../../../../testing/proposal-support.ts";
import { postProposalMessage } from "../../../equipment/application/use-cases/post-proposal-message/post-proposal-message.server.ts";
import { decidePrivacyRequest } from "../use-cases/decide-privacy-request/decide-privacy-request.server.ts";
import { submitPrivacyRequest } from "../use-cases/submit-privacy-request/submit-privacy-request.server.ts";
import { runApprovedErasure } from "./privacy-owner.server.ts";

describe("proposalSupportContext", () => {
  const context = proposalSupportContext();
  const { owner, other, admin, submitted, approved } = context;
  it("erases proposal text and all new actor links while preserving structured history", async () => {
    const data = await approved();
    await context.store.db
      .update(s.user)
      .set({ role: "user,admin" })
      .where(eq(s.user.id, owner.id));
    await postProposalMessage(context.store.db, owner, {
      messageId: randomUUID(),
      id: data.proposal.id,
      body: "MY ERASED MESSAGE",
    });
    await postProposalMessage(context.store.db, admin, {
      messageId: randomUUID(),
      id: data.proposal.id,
      body: "ADMIN TEXT IN ERASED PROPOSAL",
    });
    const unrelated = await submitted(other);
    await postProposalMessage(
      context.store.db,
      { ...owner, role: "admin" },
      {
        messageId: randomUUID(),
        id: unrelated.proposal.id,
        body: "MY MESSAGE ELSEWHERE",
      },
    );
    await context.store.db
      .update(s.proposals)
      .set({ decidedBy: owner.id })
      .where(eq(s.proposals.id, unrelated.proposal.id));
    await context.store.db
      .update(s.proposalLines)
      .set({ handedOverBy: owner.id })
      .where(eq(s.proposalLines.proposalId, data.proposal.id));
    await context.store.db
      .update(s.kitRules)
      .set({ updatedBy: owner.id })
      .where(eq(s.kitRules.key, "rule_3"));
    await context.store.db
      .update(s.kitParameters)
      .set({ updatedBy: owner.id })
      .where(eq(s.kitParameters.key, "batteryDays"));
    const request = await submitPrivacyRequest(context.store.db, owner.id, {
      kind: "erasure",
    });
    await decidePrivacyRequest(context.store.db, admin, {
      id: request.id,
      decision: "approveErasure",
      reason: "Reviewed proposal erasure and retention",
      reviewed: true,
    });
    const ownerDb = drizzle(context.store.inspect, { schema: s });
    await expect(runApprovedErasure(context.store.db, request.id, admin.id, true)).rejects.toThrow(
      "owner",
    );
    await runApprovedErasure(ownerDb, request.id, admin.id, true);
    const tombstone = `erased:${request.id}`;
    const [erased] = await context.store.db
      .select()
      .from(s.proposals)
      .where(eq(s.proposals.id, data.proposal.id));
    expect(erased).toMatchObject({
      requesterUserId: tombstone,
      title: "Erased proposal",
      aim: "",
      text: "",
      draftState: null,
      status: "cancelled",
    });
    expect(
      (await context.store.db.select().from(s.proposalLines))
        .filter((row) => row.proposalId === data.proposal.id)
        .every(
          (row) =>
            row.handedOverBy === tombstone && row.teamNote === "Removed during approved erasure",
        ),
    ).toBe(true);
    expect(
      (await context.store.db.select().from(s.proposalMessages)).every(
        (row) => row.body === "Message removed during approved erasure.",
      ),
    ).toBe(true);
    expect(
      (
        await context.store.db
          .select()
          .from(s.proposals)
          .where(eq(s.proposals.id, unrelated.proposal.id))
      )[0].decidedBy,
    ).toBe(tombstone);
    expect(
      (await context.store.db.select().from(s.kitRules).where(eq(s.kitRules.key, "rule_3")))[0]
        .updatedBy,
    ).toBe(tombstone);
    expect(
      (
        await context.store.db
          .select()
          .from(s.kitParameters)
          .where(eq(s.kitParameters.key, "batteryDays"))
      )[0].updatedBy,
    ).toBe(tombstone);
    expect(
      await context.store.db.select().from(s.user).where(eq(s.user.id, owner.id)),
    ).toHaveLength(0);
    expect(
      (await context.store.db.select().from(s.requests)).some(
        (row) => row.proposalId === data.proposal.id,
      ),
    ).toBe(true);
    const outbox = await context.store.db.select().from(s.notificationOutbox);
    expect(
      outbox.filter(
        (row) => "proposalId" in row.message && row.message.proposalId === data.proposal.id,
      ),
    ).toHaveLength(0);
    expect(
      (await context.store.db.select().from(s.events))
        .filter(
          (row) => row.kind.startsWith("proposal_") && row.payload.proposalId === data.proposal.id,
        )
        .every((row) => !JSON.stringify(row).includes("PRIVATE")),
    ).toBe(true);
  });
});
