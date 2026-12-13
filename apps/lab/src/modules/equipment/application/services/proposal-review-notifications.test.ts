import { describe, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { proposalSupportContext } from "../../../../testing/proposal-support.ts";
import { executeWorkflow } from "./register-workflow.server.ts";

describe("proposalSupportContext", () => {
  const context = proposalSupportContext();
  const { admin, approved } = context;
  it("approval keeps per-line audit but sends one proposal notice and later request delivery notices", async () => {
    const data = await approved();
    const events = await context.store.db.select().from(s.events);
    const creation = events.filter(
      (e) =>
        ["request_created", "request_approved"].includes(e.kind) &&
        e.payload.proposalId === data.proposal.id,
    );
    expect(creation.length).toBeGreaterThan(0);
    const rows = await context.store.db.select().from(s.notificationOutbox);
    expect(rows.filter((row) => creation.some((e) => e.id === row.eventId))).toHaveLength(0);
    const approval = rows.filter((row) => row.message.event === "proposal_approved");
    expect(approval).toHaveLength(1);
    expect(approval[0].message).toMatchObject({
      audience: "requester",
      withChanges: true,
    });
    const request = data.requests.find(
      (r) => data.lines.find((l) => l.itemKey === "ambyte")?.requestId === r.id,
    );
    if (!request) throw new Error("Missing gateway request");
    const [unit] = await executeWorkflow(context.store.db, admin, {
      action: "register",
      assets: [
        {
          typeKey: "ambyte",
          serialNumber: "24:6E:F1:01:02:03",
          homeLocationId: context.locationId,
        },
      ],
    }).then((result) => result.tags);
    await executeWorkflow(context.store.db, admin, {
      action: "allocate",
      tags: [unit],
      requestId: request.id,
      personId: request.requesterPersonId,
      locationId: context.locationId,
      expectedEndAt: new Date(Date.now() + 86400000).toISOString(),
    });
    expect(
      (await context.store.db.select().from(s.notificationOutbox)).some(
        (row) => row.message.event === "request_fulfilled",
      ),
    ).toBe(true);
  });
});
