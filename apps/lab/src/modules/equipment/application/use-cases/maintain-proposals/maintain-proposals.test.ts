import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { proposalSupportContext } from "../../../../../testing/proposal-support.ts";
import { configuredDelivery } from "../../../../notifications/infrastructure/adapters/notification-delivery.server.ts";
import { readProposal } from "../read-proposal/read-proposal.server.ts";
import { saveProposalDraft } from "../save-proposal-draft/save-proposal-draft.server.ts";
import { maintainProposals } from "./maintain-proposals.server.ts";

describe("proposalSupportContext", () => {
  const context = proposalSupportContext();
  const { owner, title, env, draft, submitted } = context;
  it("reminds at 60 days, deletes at 90, keeps submitted proposals and resets a reminder on edit", async () => {
    const first = await draft(),
      second = await draft(),
      submittedProposal = await submitted();
    const now = new Date();
    const at = (days: number) => new Date(now.getTime() - days * 86400000);
    await context.store.db
      .update(s.proposals)
      .set({ updatedAt: at(60) })
      .where(eq(s.proposals.id, first.id));
    await context.store.db
      .update(s.proposals)
      .set({ updatedAt: at(90) })
      .where(eq(s.proposals.id, second.id));
    await context.store.db
      .update(s.proposals)
      .set({ updatedAt: at(100) })
      .where(eq(s.proposals.id, submittedProposal.proposal.id));
    expect(await maintainProposals(context.store.db, {}, now)).toEqual({
      reminded: 1,
      deleted: 1,
      overdue: 0,
    });
    expect(await maintainProposals(context.store.db, {}, now)).toEqual({
      reminded: 0,
      deleted: 0,
      overdue: 0,
    });
    expect(
      await context.store.db.select().from(s.proposals).where(eq(s.proposals.id, second.id)),
    ).toHaveLength(0);
    const reminder = (await context.store.db.select().from(s.notificationOutbox)).find(
      (row) => row.message.event === "proposal_draft_reminder",
    );
    expect(reminder?.message).toHaveProperty(
      "expiresOn",
      new Date(at(60).getTime() + 90 * 86400000).toISOString(),
    );
    first.state.answers.title = "Edited draft";
    await saveProposalDraft(context.store.db, owner, {
      ...first,
      state: first.state,
    });
    expect(
      (await readProposal(context.store.db, owner, first.id)).proposal.draftReminderAt,
    ).toBeNull();
    expect(await maintainProposals(context.store.db, {}, now)).toEqual({
      reminded: 0,
      deleted: 0,
      overdue: 0,
    });
  });

  it("does no maintenance database work in a restore copy", async () => {
    const untouched = new Proxy(context.store.db, {
      get() {
        throw new Error("Database must stay untouched");
      },
    });
    expect(
      await maintainProposals(untouched, {
        NOTIFICATIONS_DELIVERY: "disabled",
      }),
    ).toEqual({ reminded: 0, deleted: 0, overdue: 0 });
  });

  it("clears expired draft notification content and rolls deletion back if its audit fails", async () => {
    const saved = await draft();
    const now = new Date();
    await context.store.db
      .update(s.proposals)
      .set({ updatedAt: new Date(now.getTime() - 60 * 86400000) })
      .where(eq(s.proposals.id, saved.id));
    await maintainProposals(context.store.db, {}, now);
    const [notice] = await context.store.db
      .select()
      .from(s.notificationOutbox)
      .where(eq(s.notificationOutbox.recipientUserId, owner.id));
    expect(notice.message).toHaveProperty("title", title);
    await context.store.db
      .update(s.proposals)
      .set({ updatedAt: new Date(now.getTime() - 90 * 86400000) })
      .where(eq(s.proposals.id, saved.id));
    await context.store.inspect.unsafe(
      "CREATE FUNCTION reject_expiry_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.kind = 'proposal_draft_deleted' THEN RAISE EXCEPTION 'induced expiry failure'; END IF; RETURN NEW; END $$",
    );
    await context.store.inspect.unsafe(
      "CREATE TRIGGER reject_expiry_audit BEFORE INSERT ON events FOR EACH ROW EXECUTE FUNCTION reject_expiry_audit()",
    );
    await expect(maintainProposals(context.store.db, {}, now)).rejects.toThrow();
    expect(
      await context.store.db.select().from(s.proposals).where(eq(s.proposals.id, saved.id)),
    ).toHaveLength(1);
    expect(
      (
        await context.store.db
          .select()
          .from(s.notificationOutbox)
          .where(eq(s.notificationOutbox.id, notice.id))
      )[0].message,
    ).toHaveProperty("title", title);
    await context.store.inspect.unsafe("DROP TRIGGER reject_expiry_audit ON events");
    await maintainProposals(context.store.db, {}, now);
    const [cleared] = await context.store.db
      .select()
      .from(s.notificationOutbox)
      .where(eq(s.notificationOutbox.id, notice.id));
    expect(cleared).toMatchObject({
      status: "skipped",
      message: { event: "test" },
    });
    expect(JSON.stringify(cleared.message)).not.toContain(title);
    expect(await configuredDelivery(context.store.db, env)(notice)).toBe("skipped");
  });
});
