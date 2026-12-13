import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { proposalSupportContext } from "../../../../../testing/proposal-support.ts";
import { reviewProposal } from "../../services/proposal-review.server.ts";
import { postProposalMessage } from "./post-proposal-message.server.ts";

describe("proposalSupportContext", () => {
  const context = proposalSupportContext();
  const { owner, admin, submitted } = context;
  it("decision messages stay audited without duplicating the decision email, and user messages are retry-safe", async () => {
    const data = await submitted();
    await reviewProposal(context.store.db, admin, {
      action: "decide",
      id: data.proposal.id,
      version: data.proposal.version,
      decision: "changes_requested",
      reason: "PRIVATE ADMIN REPLY",
    });
    const rows = await context.store.db.select().from(s.notificationOutbox);
    expect(rows.filter((row) => row.message.event === "proposal_changes_requested")).toHaveLength(
      1,
    );
    expect(rows.filter((row) => row.message.event === "proposal_message_posted")).toHaveLength(0);
    const id = randomUUID();
    await postProposalMessage(context.store.db, owner, {
      messageId: id,
      id: data.proposal.id,
      body: "PRIVATE RESEARCHER REPLY",
    });
    await postProposalMessage(context.store.db, owner, {
      messageId: id,
      id: data.proposal.id,
      body: "PRIVATE RESEARCHER REPLY",
    });
    expect(
      (await context.store.db.select().from(s.notificationOutbox)).filter(
        (row) => row.message.event === "proposal_message_posted",
      ),
    ).toHaveLength(3);
  });
});
