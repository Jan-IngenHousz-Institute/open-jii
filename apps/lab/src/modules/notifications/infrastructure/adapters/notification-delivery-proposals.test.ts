import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import * as s from "../../../../db/schema.ts";
import { proposalSupportContext } from "../../../../testing/proposal-support.ts";
import { configuredDelivery } from "./notification-delivery.server.ts";

describe("proposalSupportContext", () => {
  const context = proposalSupportContext();
  const { owner, other, admin, title, env, draft, emit, notices } = context;
  it("keeps the title out of actual chat transport even if a stored message includes one", async () => {
    const saved = await draft();
    const event = await emit(saved.id, "proposal_submitted", owner.id);
    const rows = await notices(event.id);
    const sent: string[] = [];
    const deliver = configuredDelivery(context.store.db, env, async (_url, init) => {
      if (typeof init.body !== "string") throw new Error("Expected a text body");
      sent.push(init.body);
      return new Response(null, { status: 200 });
    });
    for (const row of rows.filter((row) => row.channel !== "email"))
      await deliver({
        ...row,
        message: {
          ...row.message,
          ...("proposalId" in row.message ? { title } : {}),
        },
      });
    expect(sent).toHaveLength(2);
    expect(sent.join("")).not.toContain(title);
    expect(sent.join("")).not.toContain("PRIVATE");
  });

  it("rechecks admin role, requester preferences, admission and ownership at delivery", async () => {
    const saved = await draft();
    const teamEvent = await emit(saved.id, "proposal_submitted", owner.id);
    const team = (await notices(teamEvent.id)).find((row) => row.recipientUserId === admin.id);
    if (!team) throw new Error("Missing team notice");
    const preview = vi.spyOn(console, "info").mockImplementation(() => {});
    const deliver = configuredDelivery(context.store.db, env);
    await context.store.db.update(s.user).set({ role: "user" }).where(eq(s.user.id, admin.id));
    expect(await deliver(team)).toBe("skipped");
    const event = await emit(saved.id, "proposal_approved");
    const [row] = await notices(event.id);
    expect(row.recipientUserId).toBe(owner.id);
    await context.store.db
      .insert(s.notificationPreferences)
      .values({ userId: owner.id, emailEnabled: false });
    expect(await deliver(row)).toBe("skipped");
    await context.store.db
      .update(s.notificationPreferences)
      .set({ emailEnabled: true })
      .where(eq(s.notificationPreferences.userId, owner.id));
    expect(await deliver({ ...row, recipientUserId: other.id })).toBe("skipped");
    await context.store.db
      .update(s.user)
      .set({ accessStatus: "revoked" })
      .where(eq(s.user.id, owner.id));
    expect(await deliver(row)).toBe("skipped");
    expect(preview).not.toHaveBeenCalled();
  });
});
