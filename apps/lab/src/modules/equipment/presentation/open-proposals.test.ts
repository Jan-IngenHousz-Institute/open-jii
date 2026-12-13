import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as s from "../../../db/schema.ts";
import { proposalSupportContext } from "../../../testing/proposal-support.ts";
import { TERMS_VERSION } from "../../identity/core/models/terms-version.ts";
import { createOpenProposalActor } from "../../identity/infrastructure/better-auth/open-proposals.server.ts";
import { reviewProposal } from "../application/services/proposal-review.server.ts";
import { executeWorkflow } from "../application/services/register-workflow.server.ts";
import { readProposalQueue } from "../application/use-cases/read-proposal-queue/read-proposal-queue.server.ts";
import { readProposal } from "../application/use-cases/read-proposal/read-proposal.server.ts";
import { saveProposalDraft } from "../application/use-cases/save-proposal-draft/save-proposal-draft.server.ts";

const runtime = vi.hoisted(() => ({ database: vi.fn(), current: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createServerOnlyFn: <T>(fn: T) => fn,
  createServerFn: () => {
    let schema: { parse: (value: unknown) => unknown } | undefined;
    const builder = {
      validator: (value: typeof schema) => {
        schema = value;
        return builder;
      },
      handler:
        (fn: (context: { data: unknown }) => unknown) => async (options?: { data?: unknown }) =>
          fn({ data: schema ? schema.parse(options?.data) : undefined }),
    };
    return builder;
  },
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequestHeaders: () => new Headers(),
  setResponseHeader: vi.fn(),
}));
vi.mock("../../../db/client.server.ts", () => ({ database: runtime.database }));
vi.mock("../../identity/infrastructure/better-auth/auth.server.ts", () => ({
  auth: () => ({ api: { getSession: runtime.current } }),
}));

import { ensureOpenSession, ensureSession } from "../../identity/presentation/auth.functions.ts";
import { downloadCsv } from "./csv.functions.ts";
import * as functions from "./proposals.functions.ts";
import { getRegister } from "./register.functions.ts";

function assertOpen(value: unknown, path = "result") {
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    expect(
      [
        "personId",
        "requesterPersonId",
        "holder",
        "holderId",
        "locationId",
        "createdBy",
        "decidedBy",
        "handedOverBy",
        "authorUserId",
        "requesterUserId",
        "email",
        "phone",
        "address",
        "notes",
        "faults",
      ],
      `${path}.${key}`,
    ).not.toContain(key);
    assertOpen(child, `${path}.${key}`);
  }
}

describe("open proposal RPC boundary", () => {
  const context = proposalSupportContext();
  let principal: {
    user: typeof s.user.$inferSelect;
    session: typeof s.session.$inferSelect;
  };
  beforeEach(async () => {
    for (const [key, value] of Object.entries({
      ...context.env,
      OPEN_ACCESS: "true",
      AUTH_PROVIDERS: "github,openjii",
      OPENJII_AUTH_URL: "http://localhost:3999/auth",
      OPENJII_LOGIN_URL: "http://localhost:3999/login",
      OPENJII_ADMIN_ORG_ID: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
      OPENJII_SESSION_COOKIE: "better-auth.dev.session_token",
    }))
      vi.stubEnv(key, value);
    await context.store.db
      .update(s.account)
      .set({ providerId: "openjii", accountId: "open-subject" })
      .where(eq(s.account.userId, context.owner.id));
    const [user] = await context.store.db
      .update(s.user)
      .set({ accessStatus: "pending" })
      .where(eq(s.user.id, context.owner.id))
      .returning();
    const [session] = await context.store.db
      .insert(s.session)
      .values({
        id: "open-session",
        token: "fixture-only-token",
        userId: user.id,
        authAccountId: `account-${user.id}`,
        expiresAt: new Date(Date.now() + 3600000),
      })
      .returning();
    principal = { user, session };
    await context.store.db
      .insert(s.termsAcceptances)
      .values({ userId: user.id, version: TERMS_VERSION });
    runtime.database.mockReturnValue(context.store);
    runtime.current.mockImplementation(async () => {
      const [current] = await context.store.db
        .select()
        .from(s.user)
        .where(eq(s.user.id, principal.user.id));
      return { ...principal, user: current };
    });
  });
  afterEach(() => vi.unstubAllEnvs());
  async function draft() {
    const state = context.answers();
    state.suggestionFingerprint = (await functions.getProposalPreview({ data: state })).fingerprint;
    return functions.saveDraft({
      data: { id: randomUUID(), version: null, state },
    });
  }
  async function submitted() {
    const saved = await draft();
    return functions.submitDraft({ data: saved });
  }
  const requesters = () => {
    const id = randomUUID();
    return [
      () => functions.getProposalCatalogue(),
      () => functions.getMyProposals(),
      () => functions.getProposal({ data: { id } }),
      () => functions.getProposalPreview({ data: context.answers() }),
      () =>
        functions.saveDraft({
          data: { id, version: null, state: context.answers() },
        }),
      () => functions.submitDraft({ data: { id, version: 1 } }),
      () => functions.cancelProposal({ data: { id, version: 1, reason: "" } }),
      () => functions.copyProposal({ data: { id } }),
      () =>
        functions.sendProposalMessage({
          data: { id, messageId: randomUUID(), body: "Update" },
        }),
    ];
  };
  it.each([undefined, "false", "TRUE", "1"])(
    "keeps all nine requester functions behind approval for OPEN_ACCESS=%s",
    async (flag) => {
      if (flag === undefined) delete process.env.OPEN_ACCESS;
      else vi.stubEnv("OPEN_ACCESS", flag);
      for (const call of requesters()) await expect(call()).rejects.toThrow("approval");
    },
  );
  it.each(["catalogue", "mine", "one", "preview", "save", "submit", "cancel", "copy", "message"])(
    "returns a dedicated safe response for %s",
    async (action) => {
      let result: unknown;
      const state = context.answers();
      if (action === "catalogue") result = await functions.getProposalCatalogue();
      else if (action === "preview") result = await functions.getProposalPreview({ data: state });
      else if (action === "save") result = await draft();
      else {
        const data = await submitted();
        if (action === "mine") result = await functions.getMyProposals();
        if (action === "one") result = await functions.getProposal({ data });
        if (action === "submit") result = data;
        if (action === "cancel")
          result = await functions.cancelProposal({
            data: { ...data, reason: "" },
          });
        if (action === "message")
          result = await functions.sendProposalMessage({
            data: { ...data, messageId: randomUUID(), body: "Fixture update" },
          });
        if (action === "copy") {
          await reviewProposal(context.store.db, context.admin, {
            action: "decide",
            ...data,
            decision: "declined",
            reason: "Try another approach",
          });
          result = await functions.copyProposal({ data });
        }
      }
      assertOpen(result);
    },
  );
  it("allows only own proposals even with an unapproved saved admin role, and leaves register/admin endpoints closed", async () => {
    const other = await context.submitted(context.other);
    await context.store.db
      .update(s.user)
      .set({ role: "admin" })
      .where(eq(s.user.id, context.owner.id));
    await expect(functions.getProposal({ data: other.proposal })).rejects.toThrow("not found");
    await expect(
      functions.cancelProposal({ data: { ...other.proposal, reason: "" } }),
    ).rejects.toThrow("not found");
    await expect(
      functions.sendProposalMessage({
        data: {
          ...other.proposal,
          messageId: randomUUID(),
          body: "Unauthorized",
        },
      }),
    ).rejects.toThrow("not found");
    await expect(functions.getProposalQueue()).rejects.toThrow("approval");
    await expect(ensureSession()).rejects.toThrow("approval");
    await expect(getRegister()).rejects.toThrow("approval");
    await expect(
      downloadCsv({
        data: {
          q: "",
          type: "",
          status: "",
          holder: "",
          project: "",
          location: "",
          attention: false,
        },
      }),
    ).rejects.toThrow("approval");
  });
  it("keeps GitHub-only accounts on request-access and accepts a proven connection without upstream calls", async () => {
    await context.store.db
      .update(s.account)
      .set({ providerId: "github" })
      .where(eq(s.account.userId, context.owner.id));
    await expect(ensureOpenSession()).rejects.toThrow("Connect your openJII");
    await context.store.db.insert(s.account).values({
      id: "connected-open",
      userId: context.owner.id,
      providerId: "openjii",
      accountId: "connected-subject",
    });
    await expect(ensureOpenSession()).rejects.toThrow("verified openJII");
    await context.store.db.insert(s.accountConnections).values({
      userId: context.owner.id,
      githubAccountId: `account-${context.owner.id}`,
      openjiiAccountId: "connected-open",
    });
    const upstream = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("upstream unavailable"));
    expect((await ensureOpenSession()).user.id).toBe(context.owner.id);
    expect(upstream).not.toHaveBeenCalled();
  });
  it.each(["terms", "ban", "closure", "email", "session", "identity", "switch"])(
    "rechecks %s under the domain lock and writes nothing after revocation",
    async (change) => {
      const actor = await createOpenProposalActor(context.store.db, principal);
      const before = await context.store.db.select().from(s.events);
      if (change === "terms") await context.store.inspect`DELETE FROM terms_acceptances`;
      if (change === "ban")
        await context.store.db.update(s.user).set({ banned: true }).where(eq(s.user.id, actor.id));
      if (change === "closure")
        await context.store.db.insert(s.accountClosures).values({ userId: actor.id });
      if (change === "email")
        await context.store.db
          .update(s.user)
          .set({ emailVerified: false })
          .where(eq(s.user.id, actor.id));
      if (change === "session") await context.store.db.delete(s.session);
      if (change === "identity")
        await context.store.db
          .update(s.account)
          .set({ providerId: "unknown" })
          .where(eq(s.account.userId, actor.id));
      if (change === "switch") vi.stubEnv("OPEN_ACCESS", "false");
      await expect(
        saveProposalDraft(context.store.db, actor, {
          id: randomUUID(),
          version: null,
          state: context.answers(),
        }),
      ).rejects.toThrow();
      expect(await context.store.db.select().from(s.proposals)).toEqual([]);
      expect(await context.store.db.select().from(s.events)).toEqual(before);
    },
  );
  it("projects allocated loans without custody identities, private history, faults or register locations", async () => {
    await context.store.db
      .update(s.user)
      .set({ accessStatus: "approved" })
      .where(eq(s.user.id, context.owner.id));
    const approved = await context.approved();
    const request = approved.requests.find(
      (row) => row.typeId === approved.lines.find((line) => line.itemKey === "ambyte")?.typeId,
    );
    if (!request) throw new Error("Missing request fixture");
    const registered = await executeWorkflow(context.store.db, context.admin, {
      action: "register",
      assets: [
        {
          typeKey: "ambyte",
          serialNumber: "02:33:44:55:66:77",
          homeLocationId: context.locationId,
        },
      ],
    });
    const [asset] = await context.store.db
      .select()
      .from(s.assets)
      .where(eq(s.assets.assetTag, registered.tags[0]));
    await context.store.db.insert(s.allocations).values({
      assetId: asset.id,
      personId: request.requesterPersonId,
      locationId: context.locationId,
      startsAt: request.startsAt,
      expectedEndAt: request.endsAt,
      requestId: request.id,
      status: "planned",
      createdBy: context.admin.id,
      notes: "PRIVATE CUSTODY NOTE",
    });
    await context.store.db.insert(s.events).values({
      actor: context.admin.id,
      kind: "private_fixture",
      payload: {
        proposalId: approved.proposal.id,
        personId: request.requesterPersonId,
        locationId: context.locationId,
        notes: "PRIVATE CUSTODY NOTE",
      },
    });
    await context.store.db
      .update(s.user)
      .set({ accessStatus: "pending" })
      .where(eq(s.user.id, context.owner.id));
    const data = await functions.getProposal({ data: approved.proposal });
    assertOpen(data);
    expect("openAccess" in data).toBe(true);
    expect(Object.keys(data).sort()).toEqual(
      [
        "openAccess",
        "proposal",
        "sites",
        "lines",
        "messages",
        "units",
        "history",
        "experimentLink",
        "editState",
      ].sort(),
    );
    expect(data.history.some((event) => event.kind === "proposal_approved")).toBe(true);
    for (const event of data.history) expect(Object.keys(event.payload)).toEqual(["summary"]);
    expect(data.units).toHaveLength(1);
    expect(Object.keys(data.units[0]).sort()).toEqual(
      ["id", "tag", "typeName", "startsAt", "expectedEndAt", "endedAt", "status"].sort(),
    );
    const json = JSON.stringify(data);
    for (const privateValue of [
      request.requesterPersonId,
      context.locationId,
      "PRIVATE CUSTODY NOTE",
      context.admin.id,
    ])
      expect(json).not.toContain(privateValue);
  });
  it("keeps approved member detail unchanged when the switch is off", async () => {
    vi.stubEnv("OPEN_ACCESS", "false");
    await context.store.db
      .update(s.user)
      .set({ accessStatus: "approved" })
      .where(eq(s.user.id, context.owner.id));
    const data = await context.submitted();
    const response = await functions.getProposal({ data: data.proposal });
    expect(response).toEqual(data);
  });
  it("does not accept a caller-created actor or a grant older than five minutes", async () => {
    await expect(
      saveProposalDraft(context.store.db, context.owner, {
        id: randomUUID(),
        version: null,
        state: context.answers(),
      }),
    ).rejects.toThrow("approval");
    const actor = await createOpenProposalActor(context.store.db, principal);
    const later = Date.now() + 5 * 60 * 1000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    await expect(
      saveProposalDraft(context.store.db, actor, {
        id: randomUUID(),
        version: null,
        state: context.answers(),
      }),
    ).rejects.toThrow("expired");
  });

  it.each(["rejected", "revoked"])(
    "refuses %s accounts both at the guard and after a grant was issued",
    async (accessStatus) => {
      const actor = await createOpenProposalActor(context.store.db, principal);
      await context.store.db
        .update(s.user)
        .set({ accessStatus })
        .where(eq(s.user.id, context.owner.id));
      await expect(ensureOpenSession()).rejects.toThrow("removed");
      await expect(
        saveProposalDraft(context.store.db, actor, {
          id: randomUUID(),
          version: null,
          state: context.answers(),
        }),
      ).rejects.toThrow("removed");
      expect(await context.store.db.select().from(s.proposals)).toEqual([]);
    },
  );
  it("keeps the open project catalogue empty, rejects guessed projects and retains the approved catalogue", async () => {
    const [project] = await context.store.db
      .insert(s.projects)
      .values({ name: "Private project label" })
      .returning();
    const catalogue = await functions.getProposalCatalogue();
    expect(catalogue.projects).toEqual([]);
    const state = context.answers();
    state.answers.projectId = project.id;
    await expect(functions.getProposalPreview({ data: state })).rejects.toThrow(
      "project in your notes",
    );
    await expect(
      functions.saveDraft({ data: { id: randomUUID(), version: null, state } }),
    ).rejects.toThrow("project in your notes");
    await context.store.db
      .update(s.user)
      .set({ accessStatus: "approved" })
      .where(eq(s.user.id, context.owner.id));
    expect((await functions.getProposalCatalogue()).projects).toEqual([
      { id: project.id, name: project.name },
    ]);
  });
  it.each([false, true])(
    "creates or links People only on team approval (existing contact=%s)",
    async (existing) => {
      const db = context.store.db;
      if (existing)
        await db.insert(s.people).values({
          name: "Existing fixture contact",
          email: principal.user.email,
        });
      const beforePeople = await db.select().from(s.people);
      const result = await submitted();
      expect(await db.select().from(s.people)).toEqual(beforePeople);
      let detail = await readProposal(db, context.admin, result.id);
      expect(detail.proposal.requesterPersonId).toBeNull();
      expect((await readProposalQueue(db, context.admin)).some((row) => row.id === result.id)).toBe(
        true,
      );
      await reviewProposal(db, context.admin, {
        action: "linkSite",
        ...detail.proposal,
        siteId: detail.sites[0].id,
        locationId: context.locationId,
      });
      detail = await readProposal(db, context.admin, result.id);
      const [project] = await db
        .insert(s.projects)
        .values({ name: "Team selected fixture project" })
        .returning();
      const lines = detail.lines.map((line) => ({
        id: line.id,
        quantity: line.requestedQuantity,
        note: "",
        tags: [],
      }));
      await reviewProposal(db, context.admin, {
        action: "approve",
        ...detail.proposal,
        projectId: project.id,
        capacityAcknowledged: true,
        lines,
      });
      const people = await db.select().from(s.people);
      expect(people).toHaveLength(1);
      expect(people[0].userId).toBe(context.owner.id);
      const approved = await readProposal(db, context.admin, result.id);
      expect(approved.proposal).toMatchObject({
        requesterPersonId: people[0].id,
        projectId: project.id,
        status: "approved",
      });
      for (const request of approved.requests)
        expect(request).toMatchObject({
          requesterPersonId: people[0].id,
          projectId: project.id,
        });
      const event = (await db.select().from(s.events)).find(
        (row) => row.kind === (existing ? "contact_linked" : "person_created"),
      );
      expect(event?.actor).toBe(context.admin.id);
    },
  );
  it("rolls deferred People resolution back when approval cannot create the loan requests", async () => {
    const result = await submitted();
    const detail = await readProposal(context.store.db, context.admin, result.id);
    await expect(
      reviewProposal(context.store.db, context.admin, {
        action: "approve",
        ...detail.proposal,
        capacityAcknowledged: true,
        lines: detail.lines.map((line) => ({
          id: line.id,
          quantity: line.requestedQuantity,
          note: "",
          tags: [],
        })),
      }),
    ).rejects.toThrow("Link every approved");
    expect(await context.store.db.select().from(s.people)).toEqual([]);
    expect(
      (await readProposal(context.store.db, context.admin, result.id)).proposal.requesterPersonId,
    ).toBeNull();
  });
  it("reuses one grant for one server principal and still rechecks local authority under the lock", async () => {
    const first = await createOpenProposalActor(context.store.db, principal);
    expect(await createOpenProposalActor(context.store.db, principal)).toBe(first);
    await context.store.db.update(s.user).set({ banned: true }).where(eq(s.user.id, first.id));
    await expect(
      saveProposalDraft(context.store.db, first, {
        id: randomUUID(),
        version: null,
        state: context.answers(),
      }),
    ).rejects.toThrow();
  });

  it("emits only one payload-free event after an open submission commits and preserves both rolling limits", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    const first = await submitted();
    // Submit four more distinct drafts after recording the first one.
    for (let index = 0; index < 4; index++) await submitted();
    const sixth = await draft();
    await expect(functions.submitDraft({ data: sixth })).rejects.toThrow("at most 5");
    expect(log).toHaveBeenCalledTimes(5);
    for (const [line] of log.mock.calls)
      expect(JSON.parse(String(line))).toEqual({
        event: "equipment.proposals.open.submitted",
      });
    for (let index = 0; index < 30; index++)
      await functions.sendProposalMessage({
        data: { id: first.id, messageId: randomUUID(), body: "Fixture update" },
      });
    await expect(
      functions.sendProposalMessage({
        data: { id: first.id, messageId: randomUUID(), body: "Over limit" },
      }),
    ).rejects.toThrow("at most 30");
  });
});
