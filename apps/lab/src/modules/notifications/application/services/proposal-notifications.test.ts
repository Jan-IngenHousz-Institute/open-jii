import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { proposalSupportContext } from "../../../../testing/proposal-support.ts";
import { formatEquipmentMessage as formatMessage } from "../../../equipment/core/rules/equipment-notification-messages.ts";

describe("proposalSupportContext", () => {
  const context = proposalSupportContext();
  const { owner, admin, title, env, draft, emit, notices } = context;
  it.each([
    ["proposal_submitted", owner.id, true, false],
    ["proposal_resubmitted", owner.id, true, false],
    ["proposal_changes_requested", admin.id, false, true],
    ["proposal_message_posted", owner.id, true, false],
    ["proposal_message_posted", admin.id, false, true],
    ["proposal_approved", admin.id, false, true],
    ["proposal_declined", admin.id, false, true],
    ["proposal_cancelled", owner.id, true, false],
    ["proposal_cancelled", admin.id, false, true],
    ["proposal_closed", admin.id, false, true],
    ["proposal_draft_reminder", "system:proposals", false, true],
    ["allocation_overdue", "system:proposals", false, false],
  ] as const)(
    "routes %s from %s with a title only in email",
    async (kind, actor, team, requester) => {
      const saved = await draft();
      const event = await emit(saved.id, kind, actor);
      const rows = await notices(event.id);
      expect(rows.filter((row) => row.channel !== "email")).toHaveLength(team ? 2 : 0);
      expect(rows.filter((row) => row.recipientUserId === admin.id)).toHaveLength(team ? 1 : 0);
      expect(rows.filter((row) => row.recipientUserId === owner.id)).toHaveLength(
        requester ? 1 : 0,
      );
      for (const row of rows) {
        if (!("proposalId" in row.message)) throw new Error("Missing proposal message");
        const formatted = formatMessage(row.message, env.BETTER_AUTH_URL);
        const chats = JSON.stringify([formatted.slack, formatted.discord]);
        expect(chats).not.toContain(title);
        expect(chats).not.toContain("PRIVATE");
        expect(chats).toContain(`/proposals/${saved.id}`);
        expect(JSON.stringify(row.message)).not.toContain("PRIVATE BODY");
        expect(JSON.stringify(row.message)).not.toContain("PRIVATE SITE");
        if (row.channel === "email") {
          expect(formatted.text).toContain(title);
          expect(formatted.html).toContain("&lt;script&gt;");
        } else expect("title" in row.message).toBe(false);
      }
    },
  );

  it("keeps team alerts independent of personal email preference and filters unavailable recipients", async () => {
    const saved = await draft();
    await context.store.db.insert(s.notificationPreferences).values([
      { userId: admin.id, emailEnabled: false },
      { userId: owner.id, emailEnabled: false },
    ]);
    const teamEvent = await emit(saved.id, "proposal_submitted", owner.id);
    expect((await notices(teamEvent.id)).some((row) => row.recipientUserId === admin.id)).toBe(
      true,
    );
    const decision = await emit(saved.id, "proposal_approved");
    expect(await notices(decision.id)).toHaveLength(0);
    await context.store.db
      .update(s.user)
      .set({ emailVerified: false })
      .where(eq(s.user.id, admin.id));
    const unverified = await emit(saved.id, "proposal_resubmitted", owner.id);
    expect((await notices(unverified.id)).filter((row) => row.channel === "email")).toHaveLength(0);
    await context.store.db
      .update(s.notificationSettings)
      .set({ events: [] })
      .where(eq(s.notificationSettings.channel, "slack"));
    const filtered = await emit(saved.id, "proposal_submitted", owner.id);
    expect((await notices(filtered.id)).map((row) => row.channel)).toEqual(["discord"]);
  });
});
