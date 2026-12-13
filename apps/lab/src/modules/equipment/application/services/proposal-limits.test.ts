import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import * as s from "../../../../db/schema.ts";
import { proposalSupportContext } from "../../../../testing/proposal-support.ts";
import { cancelOwnProposal } from "../use-cases/cancel-own-proposal/cancel-own-proposal.server.ts";
import { copyOwnProposal } from "../use-cases/copy-own-proposal/copy-own-proposal.server.ts";
import { postProposalMessage } from "../use-cases/post-proposal-message/post-proposal-message.server.ts";
import { previewProposal } from "../use-cases/preview-proposal/preview-proposal.server.ts";
import { readProposal } from "../use-cases/read-proposal/read-proposal.server.ts";
import { saveProposalDraft } from "../use-cases/save-proposal-draft/save-proposal-draft.server.ts";
import { submitProposal } from "../use-cases/submit-proposal/submit-proposal.server.ts";
import { reviewProposal } from "./proposal-review.server.ts";

const day = 24 * 60 * 60 * 1000;

describe("proposal rolling limits", () => {
  const context = proposalSupportContext();
  const { owner, other, admin } = context;

  async function snapshot() {
    const db = context.store.db;
    return {
      proposals: await db.select().from(s.proposals),
      sites: await db.select().from(s.proposalSites),
      lines: await db.select().from(s.proposalLines),
      people: await db.select().from(s.people),
      messages: await db.select().from(s.proposalMessages),
      events: await db.select().from(s.events),
      outbox: await db.select().from(s.notificationOutbox),
    };
  }
  async function message(id: string, actor = owner, messageId = randomUUID()) {
    return postProposalMessage(context.store.db, actor, {
      id,
      messageId,
      body: "Researcher update",
    });
  }

  it("allows five submissions, keeps cancelled submissions counted, and ignores draft/save/copy/cancel operations", async () => {
    const untouched = await context.draft();
    await cancelOwnProposal(context.store.db, owner, untouched);
    const source = await context.submitted();
    await reviewProposal(context.store.db, admin, {
      action: "decide",
      ...source.proposal,
      decision: "declined",
      reason: "Try another plan",
    });
    const copied = await copyOwnProposal(context.store.db, owner, source.proposal.id);
    const copiedRead = await readProposal(context.store.db, owner, copied.id);
    const savedCopy = await saveProposalDraft(context.store.db, owner, {
      ...copiedRead.proposal,
      state: copiedRead.editState,
    });
    await cancelOwnProposal(context.store.db, owner, savedCopy);
    const submitted = [];
    for (let i = 0; i < 4; i++) submitted.push(await context.submitted());
    await cancelOwnProposal(context.store.db, owner, submitted[0].proposal);
    const sixth = await context.draft();
    const before = await snapshot();
    await expect(submitProposal(context.store.db, owner, sixth)).rejects.toThrow(
      /at most 5 proposal submissions.*Try again at .*UTC.*contact the equipment team/,
    );
    expect(await snapshot()).toEqual(before);
    await context.submitted(other);
  });

  it("counts resubmissions and limits an administrator's own submissions", async () => {
    const data = await context.submitted(admin);
    for (let i = 0; i < 4; i++) {
      const read = await readProposal(context.store.db, admin, data.proposal.id);
      await reviewProposal(context.store.db, admin, {
        action: "decide",
        id: read.proposal.id,
        version: read.proposal.version,
        decision: "changes_requested",
        reason: "Please clarify",
      });
      const changed = await readProposal(context.store.db, admin, data.proposal.id);
      changed.editState.suggestionFingerprint = (
        await previewProposal(context.store.db, admin, changed.editState)
      ).fingerprint;
      const saved = await saveProposalDraft(context.store.db, admin, {
        id: changed.proposal.id,
        version: changed.proposal.version,
        state: changed.editState,
      });
      await submitProposal(context.store.db, admin, saved);
    }
    const sixth = await context.draft(admin);
    await expect(submitProposal(context.store.db, admin, sixth)).rejects.toThrow("at most 5");
  });

  it("expires a submission exactly at 24 hours and reports the next available slot even above a legacy cap", async () => {
    const now = new Date();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    try {
      const oldest = new Date(now.getTime() - day + 1);
      await context.store.db.insert(s.events).values(
        Array.from({ length: 6 }, (_, i) => ({
          actor: owner.id,
          kind: "proposal_submitted",
          ts: new Date(oldest.getTime() + i),
        })),
      );
      const draft = await context.draft();
      await expect(submitProposal(context.store.db, owner, draft)).rejects.toThrow(
        new Date(now.getTime() + 2).toISOString(),
      );
      vi.setSystemTime(new Date(now.getTime() + 1));
      await expect(submitProposal(context.store.db, owner, draft)).rejects.toThrow("at most 5");
      vi.setSystemTime(new Date(now.getTime() + 2));
      await submitProposal(context.store.db, owner, draft);
    } finally {
      vi.useRealTimers();
    }
  });

  it("serializes concurrent submissions without exceeding five or writing refused submissions", async () => {
    const drafts = [];
    for (let i = 0; i < 7; i++) drafts.push(await context.draft());
    const results = await Promise.allSettled(
      drafts.map((draft) => submitProposal(context.store.db, owner, draft)),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(5);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(2);
    const state = await snapshot();
    expect(state.proposals.filter((row) => row.status === "submitted")).toHaveLength(5);
    expect(state.proposals.filter((row) => row.status === "draft")).toHaveLength(2);
    expect(state.events.filter((row) => row.kind === "proposal_submitted")).toHaveLength(5);
  });

  it("caps messages across proposals, preserves retries at the cap and rolls back the 31st message and notifications", async () => {
    const first = await context.submitted();
    const second = await context.submitted();
    const lastId = randomUUID();
    for (let i = 0; i < 29; i++) await message(i % 2 ? first.proposal.id : second.proposal.id);
    await message(first.proposal.id, owner, lastId);
    const before = await snapshot();
    await expect(message(second.proposal.id)).rejects.toThrow(
      /at most 30 proposal messages.*Try again at .*UTC.*contact the equipment team/,
    );
    await message(first.proposal.id, owner, lastId);
    expect(await snapshot()).toEqual(before);
    const own = await context.submitted(other);
    await message(own.proposal.id, other);
  });

  it("expires messages at exactly 24 hours without depending on proposal status", async () => {
    const data = await context.submitted();
    const now = new Date();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    try {
      const first = new Date(now.getTime() - day + 1);
      await context.store.db.insert(s.proposalMessages).values(
        Array.from({ length: 30 }, (_, i) => ({
          proposalId: data.proposal.id,
          authorUserId: owner.id,
          body: "Earlier update",
          createdAt: new Date(first.getTime() + i),
        })),
      );
      await cancelOwnProposal(context.store.db, owner, data.proposal);
      await expect(message(data.proposal.id)).rejects.toThrow(
        new Date(now.getTime() + 1).toISOString(),
      );
      vi.setSystemTime(new Date(now.getTime() + 1));
      await message(data.proposal.id);
    } finally {
      vi.useRealTimers();
    }
  });

  it("exempts queue replies and decisions while limiting an administrator's own messages and ignoring a spoofed actor role", async () => {
    const own = await context.submitted(admin);
    const researcher = await context.submitted();
    for (let i = 0; i < 31; i++) await message(researcher.proposal.id, admin);
    for (let i = 0; i < 30; i++) await message(own.proposal.id, admin);
    await expect(message(own.proposal.id, admin)).rejects.toThrow("at most 30");
    await message(researcher.proposal.id, admin);
    await reviewProposal(context.store.db, admin, {
      action: "decide",
      id: researcher.proposal.id,
      version: researcher.proposal.version,
      decision: "changes_requested",
      reason: "Review at the cap",
    });
    await context.store.db.update(s.user).set({ role: "user" }).where(eq(s.user.id, admin.id));
    await expect(message(researcher.proposal.id, admin)).rejects.toThrow("not found");
  });

  it("does not charge an administrator's self-review decision reason to their requester message budget", async () => {
    const own = await context.submitted(admin);
    await reviewProposal(context.store.db, admin, {
      action: "decide",
      id: own.proposal.id,
      version: own.proposal.version,
      decision: "changes_requested",
      reason: "Queue-generated reason",
    });
    for (let i = 0; i < 30; i++) await message(own.proposal.id, admin);
    await expect(message(own.proposal.id, admin)).rejects.toThrow("at most 30");
    expect(await context.store.db.select().from(s.proposalMessages)).toHaveLength(31);
  });

  it("serializes concurrent messages at the remaining slot", async () => {
    const data = await context.submitted();
    for (let i = 0; i < 29; i++) await message(data.proposal.id);
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () => message(data.proposal.id)),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(3);
    expect(await context.store.db.select().from(s.proposalMessages)).toHaveLength(30);
    expect(
      (await context.store.db.select().from(s.events)).filter(
        (row) => row.kind === "proposal_message_posted",
      ),
    ).toHaveLength(30);
  });
});
