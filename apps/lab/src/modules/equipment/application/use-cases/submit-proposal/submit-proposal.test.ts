import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { proposalDraftContext } from "../../../../../testing/proposal-drafts.ts";
import { proposalSupportContext } from "../../../../../testing/proposal-support.ts";
import { previewProposal } from "../preview-proposal/preview-proposal.server.ts";
import { readProposal } from "../read-proposal/read-proposal.server.ts";
import { saveProposalDraft } from "../save-proposal-draft/save-proposal-draft.server.ts";
import { submitProposal } from "./submit-proposal.server.ts";

describe("proposalDraftContext", () => {
  const context = proposalDraftContext();
  const { owner, other, admin, year, state, ready } = context;
  it("submits the reviewed snapshot and creates only the requester's borrower record", async () => {
    const { saved, kit } = await ready();
    const submitted = await submitProposal(context.store.db, owner, saved);
    const read = await readProposal(context.store.db, owner, submitted.id);
    expect(read.proposal).toMatchObject({
      status: "submitted",
      draftState: null,
      suggestionParameters: kit.parameters,
    });
    expect(read.lines.find((line) => line.itemKey === "ambyte")).toMatchObject({
      suggestedQuantity: 1,
      requestedQuantity: 1,
      ruleReasons: ["One Ambyte carries up to 4 Ambits."],
    });
    expect(await context.store.db.select().from(s.people)).toEqual([
      expect.objectContaining({
        userId: owner.id,
        email: `${owner.id}@example.invalid`,
      }),
    ]);
    expect(await context.store.db.select().from(s.requests)).toEqual([]);
    const events = await context.store.db.select().from(s.events);
    expect(events.filter((event) => event.kind === "person_created")).toHaveLength(1);
    expect(events.filter((event) => event.kind === "proposal_submitted")).toHaveLength(1);
    await context.store.db
      .update(s.kitRules)
      .set({ quantity: 2 })
      .where(eq(s.kitRules.key, "rule_2"));
    expect(
      (await readProposal(context.store.db, owner, submitted.id)).lines.find(
        (line) => line.itemKey === "ambyte",
      )?.suggestedQuantity,
    ).toBe(1);
    await expect(
      saveProposalDraft(context.store.db, owner, {
        ...submitted,
        state: state(),
      }),
    ).rejects.toThrow("Only drafts");
  });

  it("requires a fresh reviewed suggestion when answers or kit rules change", async () => {
    const { saved, input } = await ready();
    await context.store.db
      .update(s.kitParameters)
      .set({ value: 2 })
      .where(eq(s.kitParameters.key, "ambitsPerAmbyte"));
    await expect(submitProposal(context.store.db, owner, saved)).rejects.toThrow(
      "Review the suggested kit",
    );
    input.suggestionFingerprint = (
      await previewProposal(context.store.db, owner, input)
    ).fingerprint;
    const refreshed = await saveProposalDraft(context.store.db, owner, {
      ...saved,
      state: input,
    });
    await submitProposal(context.store.db, owner, refreshed);
    expect(
      (await readProposal(context.store.db, owner, saved.id)).lines.find(
        (line) => line.itemKey === "ambyte",
      )?.requestedQuantity,
    ).toBe(2);
    const changed = await ready();
    changed.input.answers.title = "Changed after review";
    const changedDraft = await saveProposalDraft(context.store.db, owner, {
      ...changed.saved,
      state: changed.input,
    });
    await expect(submitProposal(context.store.db, owner, changedDraft)).rejects.toThrow(
      "Review the suggested kit",
    );
  });

  it("stores removed suggestions and added catalogue items with reasons, atomically", async () => {
    const input = state();
    input.edits = [
      {
        siteKey: "site-1",
        itemKind: "consumable",
        itemKey: "mounting_pole_set",
        quantity: "0",
        reason: "We have our own stakes",
      },
      {
        siteKey: "site-1",
        itemKind: "consumable",
        itemKey: "cable_set",
        quantity: "2",
        reason: "Two spare cable sets for the shelters",
      },
    ];
    const { saved } = await ready(input);
    await submitProposal(context.store.db, owner, saved);
    const read = await readProposal(context.store.db, owner, saved.id);
    expect(read.lines.find((line) => line.itemKey === "mounting_pole_set")).toMatchObject({
      suggestedQuantity: 1,
      requestedQuantity: 0,
      researcherReason: "We have our own stakes",
    });
    expect(read.lines.find((line) => line.itemKey === "cable_set")).toMatchObject({
      suggestedQuantity: 0,
      requestedQuantity: 2,
      researcherReason: "Two spare cable sets for the shelters",
    });
  });

  it("rejects missing override reasons, unknown items and sites without partial submission", async () => {
    for (const edit of [
      {
        siteKey: "site-1",
        itemKind: "asset_type" as const,
        itemKey: "ambyte",
        quantity: "",
        reason: "Missing count",
      },
      {
        siteKey: "site-1",
        itemKind: "asset_type" as const,
        itemKey: "ambyte",
        quantity: "2",
        reason: "",
      },
      {
        siteKey: "site-1",
        itemKind: "asset_type" as const,
        itemKey: "unknown_type",
        quantity: "1",
        reason: "A second sensor",
      },
      {
        siteKey: "unknown",
        itemKind: "asset_type" as const,
        itemKey: "ambyte",
        quantity: "1",
        reason: "Another site",
      },
    ]) {
      const input = state();
      input.edits = [edit];
      const { saved } = await ready(input);
      await expect(submitProposal(context.store.db, owner, saved)).rejects.toThrow();
      expect((await readProposal(context.store.db, owner, saved.id)).proposal.status).toBe("draft");
    }
    expect(await context.store.db.select().from(s.people)).toEqual([]);
    expect(await context.store.db.select().from(s.proposalSites)).toEqual([]);
  });

  it("links exactly one unlinked contact by verified email with an audited admin notification", async () => {
    const [contact] = await context.store.db
      .insert(s.people)
      .values({
        name: "Existing contact",
        email: `${owner.id.toUpperCase()}@example.invalid`,
      })
      .returning();
    await context.store.db.insert(s.notificationSettings).values([
      { channel: "slack", enabled: true, events: ["contact_linked"] },
      { channel: "email", enabled: true, events: ["contact_linked"] },
    ]);
    const { saved } = await ready();
    await submitProposal(context.store.db, owner, saved);
    expect(await context.store.db.select().from(s.people)).toEqual([
      expect.objectContaining({ id: contact.id, userId: owner.id }),
    ]);
    const events = await context.store.db.select().from(s.events);
    const linked = events.filter((event) => event.kind === "contact_linked");
    expect(linked).toHaveLength(1);
    expect(linked[0].payload).toEqual({
      personId: contact.id,
      userId: owner.id,
      method: "verified_email",
    });
    const outbox = await context.store.db.select().from(s.notificationOutbox);
    expect(outbox).toHaveLength(2);
    expect(outbox).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          channel: "email",
          recipientUserId: admin.id,
        }),
        expect.objectContaining({ channel: "slack", recipientUserId: null }),
      ]),
    );
    for (const message of outbox)
      expect(message.message).toEqual({
        event: "contact_linked",
        reference: linked[0].id,
      });
  });

  it.each(["unverified", "multiple", "linked elsewhere", "provider conflict", "deactivated"])(
    "preserves the draft when contact ownership is %s",
    async (refusal) => {
      const email = `${owner.id}@example.invalid`;
      await context.store.db.insert(s.people).values({
        name: "Existing contact",
        email,
        userId: refusal === "linked elsewhere" ? other.id : null,
        openjiiUserId: refusal === "provider conflict" ? "another-provider-subject" : null,
        deactivatedAt: refusal === "deactivated" ? new Date() : null,
      });
      if (refusal === "multiple")
        await context.store.db
          .insert(s.people)
          .values({ name: "Second case variant", email: email.toUpperCase() });
      if (refusal === "unverified")
        await context.store.db
          .update(s.user)
          .set({ emailVerified: false })
          .where(eq(s.user.id, owner.id));
      const before = await context.store.db.select().from(s.people);
      const { saved, input } = await ready();
      await expect(submitProposal(context.store.db, owner, saved)).rejects.toThrow();
      expect(await context.store.db.select().from(s.people)).toEqual(before);
      const read = await readProposal(context.store.db, owner, saved.id);
      expect(read.proposal.status).toBe("draft");
      expect(read.editState).toEqual(input);
      expect(await context.store.db.select().from(s.proposalSites)).toEqual([]);
      expect(
        (await context.store.db.select().from(s.events)).filter(
          (event) => event.kind === "contact_linked",
        ),
      ).toEqual([]);
      expect(await context.store.db.select().from(s.notificationOutbox)).toEqual([]);
    },
  );

  it("reuses one linked borrower for concurrent submissions and allocates unique references", async () => {
    const a = await ready();
    const b = await ready();
    await Promise.all([
      submitProposal(context.store.db, owner, a.saved),
      submitProposal(context.store.db, owner, b.saved),
    ]);
    expect(a.saved.reference).not.toBe(b.saved.reference);
    expect(await context.store.db.select().from(s.people)).toHaveLength(1);
    expect(
      (await context.store.db.select().from(s.events)).filter(
        (event) => event.kind === "person_created",
      ),
    ).toHaveLength(1);
  });

  it("resubmits changes without overwriting the prior submission until the new review is complete", async () => {
    const first = await ready();
    const submitted = await submitProposal(context.store.db, owner, first.saved);
    await context.store.db
      .update(s.proposals)
      .set({ status: "changes_requested" })
      .where(eq(s.proposals.id, submitted.id));
    const read = await readProposal(context.store.db, owner, submitted.id);
    const draft = read.editState;
    draft.answers.returnBy = `${year}-03-09`;
    draft.answers.sites[0].mobile = "patchy";
    draft.suggestionFingerprint = (
      await previewProposal(context.store.db, owner, draft)
    ).fingerprint;
    const saved = await saveProposalDraft(context.store.db, owner, {
      id: submitted.id,
      version: read.proposal.version,
      state: draft,
    });
    expect((await readProposal(context.store.db, admin, submitted.id)).proposal.returnBy).toBe(
      `${year}-03-08`,
    );
    await submitProposal(context.store.db, owner, saved);
    const result = await readProposal(context.store.db, owner, submitted.id);
    expect(result.proposal.returnBy).toBe(`${year}-03-09`);
    const event = result.history.find((event) => event.kind === "proposal_resubmitted");
    expect(event?.payload.changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: "returnBy",
          before: `${year}-03-08`,
          after: `${year}-03-09`,
        }),
        expect.objectContaining({
          field: "site-1.mobile",
          before: "good",
          after: "patchy",
        }),
      ]),
    );
  });

  it("rechecks membership and account closure before writes and refuses expired windows", async () => {
    const { saved } = await ready();
    await context.store.db
      .update(s.user)
      .set({ accessStatus: "revoked" })
      .where(eq(s.user.id, owner.id));
    await expect(submitProposal(context.store.db, owner, saved)).rejects.toThrow("approval");
    await context.store.db
      .update(s.user)
      .set({ accessStatus: "approved" })
      .where(eq(s.user.id, owner.id));
    await context.store.db.insert(s.accountClosures).values({ userId: owner.id });
    await expect(submitProposal(context.store.db, owner, saved)).rejects.toThrow("cannot use");
    const expired = state();
    expired.answers.collectOn = "2000-01-01";
    expired.answers.returnBy = "2000-01-02";
    const pending = await ready(expired, other);
    await expect(submitProposal(context.store.db, other, pending.saved)).rejects.toThrow(
      "has not ended",
    );
  });

  it("records a reason-only resubmission in the change summary", async () => {
    const input = state();
    input.edits = [
      {
        siteKey: "site-1",
        itemKind: "asset_type",
        itemKey: "ambyte",
        quantity: "2",
        reason: "An extra gateway",
      },
    ];
    const first = await ready(input);
    const submitted = await submitProposal(context.store.db, owner, first.saved);
    await context.store.db
      .update(s.proposals)
      .set({ status: "changes_requested" })
      .where(eq(s.proposals.id, submitted.id));
    const read = await readProposal(context.store.db, owner, submitted.id);
    const draft = read.editState;
    draft.edits[0].reason = "A spare gateway for the remote shelter";
    draft.suggestionFingerprint = (
      await previewProposal(context.store.db, owner, draft)
    ).fingerprint;
    const saved = await saveProposalDraft(context.store.db, owner, {
      id: submitted.id,
      version: submitted.version,
      state: draft,
    });
    await submitProposal(context.store.db, owner, saved);
    const result = await readProposal(context.store.db, owner, saved.id);
    expect(
      result.history.find((event) => event.kind === "proposal_resubmitted")?.payload.changes,
    ).toEqual([
      {
        field: "site-1.asset_type.ambyte.researcherReason",
        before: "An extra gateway",
        after: "A spare gateway for the remote shelter",
      },
    ]);
  });

  it("records refreshed suggested reasons and item names without treating them as requester quantity edits", async () => {
    const first = await ready();
    const submitted = await submitProposal(context.store.db, owner, first.saved);
    await context.store.db
      .update(s.proposals)
      .set({ status: "changes_requested" })
      .where(eq(s.proposals.id, submitted.id));
    await context.store.db
      .update(s.kitRules)
      .set({ reason: "One gateway for each group of four Ambits" })
      .where(eq(s.kitRules.key, "rule_2"));
    await context.store.db
      .update(s.assetTypes)
      .set({ name: "Ambyte gateway" })
      .where(eq(s.assetTypes.key, "ambyte"));
    const read = await readProposal(context.store.db, owner, submitted.id);
    const draft = read.editState;
    draft.suggestionFingerprint = (
      await previewProposal(context.store.db, owner, draft)
    ).fingerprint;
    const saved = await saveProposalDraft(context.store.db, owner, {
      id: submitted.id,
      version: submitted.version,
      state: draft,
    });
    await submitProposal(context.store.db, owner, saved);
    const result = await readProposal(context.store.db, owner, saved.id);
    expect(
      result.history.find((event) => event.kind === "proposal_resubmitted")?.payload.changes,
    ).toEqual(
      expect.arrayContaining([
        {
          field: "site-1.asset_type.ambyte.itemName",
          before: "Ambyte",
          after: "Ambyte gateway",
        },
        {
          field: "site-1.asset_type.ambyte.ruleReasons",
          before: ["One Ambyte carries up to 4 Ambits."],
          after: ["One gateway for each group of four Ambits"],
        },
      ]),
    );
  });
});
describe("proposalSupportContext", () => {
  const context = proposalSupportContext();
  const { owner, draft } = context;
  it("rolls back submission and audit when outbox insertion fails", async () => {
    const saved = await draft();
    await context.store.inspect.unsafe(
      "CREATE FUNCTION reject_proposal_notice() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'induced notice failure'; END $$",
    );
    await context.store.inspect.unsafe(
      "CREATE TRIGGER reject_proposal_notice BEFORE INSERT ON notification_outbox FOR EACH ROW EXECUTE FUNCTION reject_proposal_notice()",
    );
    await expect(submitProposal(context.store.db, owner, saved)).rejects.toThrow();
    expect((await readProposal(context.store.db, owner, saved.id)).proposal.status).toBe("draft");
    expect(
      (await context.store.db.select().from(s.events)).filter(
        (event) => event.kind === "proposal_submitted",
      ),
    ).toHaveLength(0);
  });
});
