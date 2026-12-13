import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { proposalSupportContext } from "../../../../testing/proposal-support.ts";
import { postProposalMessage } from "../../../equipment/application/use-cases/post-proposal-message/post-proposal-message.server.ts";
import { exportPersonalData } from "./personal-data.repository.server.ts";

describe("proposalSupportContext", () => {
  const context = proposalSupportContext();
  const { owner, other, admin, title, submitted, approved } = context;
  it("exports owned proposal content and messages while protecting other authors and unrelated proposals", async () => {
    const data = await approved();
    await postProposalMessage(context.store.db, owner, {
      messageId: randomUUID(),
      id: data.proposal.id,
      body: "MY AUTHORED BODY",
    });
    await postProposalMessage(context.store.db, admin, {
      messageId: randomUUID(),
      id: data.proposal.id,
      body: "OTHER AUTHOR BODY",
    });
    const unrelated = await submitted(other);
    const exported = await exportPersonalData(context.store.db, owner.id);
    expect(exported.proposals).toHaveLength(1);
    expect(exported.proposals[0].title).toBe(title);
    expect(exported.proposalSites[0].place).toBe("PRIVATE PLACE");
    expect(exported.proposalLines.length).toBeGreaterThan(0);
    expect(
      exported.proposalMessages.some((row) => "body" in row && row.body === "MY AUTHORED BODY"),
    ).toBe(true);
    expect(JSON.stringify(exported)).not.toContain("OTHER AUTHOR BODY");
    expect(JSON.stringify(exported)).not.toContain("PRIVATE TEAM NOTE");
    expect(JSON.stringify(exported)).not.toContain(unrelated.proposal.id);
    expect(exported.proposalSystemMessages.some((row) => row.type === "proposal_approved")).toBe(
      true,
    );
    expect(exported.proposalThreadAccess).toContain("full thread");
  });
});
