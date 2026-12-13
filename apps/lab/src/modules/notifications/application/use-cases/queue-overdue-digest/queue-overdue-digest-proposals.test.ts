import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { proposalSupportContext } from "../../../../../testing/proposal-support.ts";
import { executeWorkflow } from "../../../../equipment/application/services/register-workflow.server.ts";
import { maintainProposals } from "../../../../equipment/application/use-cases/maintain-proposals/maintain-proposals.server.ts";

describe("proposalSupportContext", () => {
  const context = proposalSupportContext();
  const { admin, approved } = context;
  it("deduplicates the weekly admin digest, ignores lost units, and stops after return", async () => {
    const data = await approved();
    const request = data.requests.find(
      (r) => data.lines.find((l) => l.itemKey === "ambyte")?.requestId === r.id,
    );
    if (!request) throw new Error("Missing request");
    const tag = (
      await executeWorkflow(context.store.db, admin, {
        action: "register",
        assets: [
          {
            typeKey: "ambyte",
            serialNumber: "24:6E:F1:04:05:06",
            homeLocationId: context.locationId,
          },
        ],
      })
    ).tags[0];
    const end = request.endsAt;
    await executeWorkflow(context.store.db, admin, {
      action: "allocate",
      tags: [tag],
      personId: request.requesterPersonId,
      requestId: request.id,
      locationId: context.locationId,
      expectedEndAt: end.toISOString(),
    });
    const now = new Date(end.getTime() + 86400000);
    now.setUTCDate(now.getUTCDate() + ((8 - now.getUTCDay()) % 7));
    const results = await Promise.all([
      maintainProposals(context.store.db, {}, now),
      maintainProposals(context.store.db, {}, now),
    ]);
    expect(results.reduce((sum, row) => sum + row.overdue, 0)).toBe(1);
    expect(
      (await context.store.db.select().from(s.notificationOutbox)).filter(
        (row) => row.message.event === "allocation_overdue",
      ),
    ).toHaveLength(1);
    expect(
      (await maintainProposals(context.store.db, {}, new Date(now.getTime() + 7 * 86400000)))
        .overdue,
    ).toBe(1);
    await context.store.db
      .update(s.assets)
      .set({ status: "lost" })
      .where(eq(s.assets.assetTag, tag));
    expect(
      (await maintainProposals(context.store.db, {}, new Date(now.getTime() + 14 * 86400000)))
        .overdue,
    ).toBe(0);
    await context.store.db
      .update(s.assets)
      .set({ status: "available" })
      .where(eq(s.assets.assetTag, tag));
    await executeWorkflow(context.store.db, admin, {
      action: "return",
      tags: [tag],
    });
    expect(
      (await maintainProposals(context.store.db, {}, new Date(now.getTime() + 21 * 86400000)))
        .overdue,
    ).toBe(0);
  });
});
