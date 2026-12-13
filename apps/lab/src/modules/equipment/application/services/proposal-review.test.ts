import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { emptyProposalDraft } from "../../core/rules/proposal-answers.ts";
import { bootstrapTypes } from "../use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { bootstrapKitRules } from "../use-cases/bootstrap-kit-rules/bootstrap-kit-rules.server.ts";
import { cancelOwnProposal } from "../use-cases/cancel-own-proposal/cancel-own-proposal.server.ts";
import { postProposalMessage } from "../use-cases/post-proposal-message/post-proposal-message.server.ts";
import { previewProposal } from "../use-cases/preview-proposal/preview-proposal.server.ts";
import { readProposalQueue } from "../use-cases/read-proposal-queue/read-proposal-queue.server.ts";
import { readProposal } from "../use-cases/read-proposal/read-proposal.server.ts";
import { readRequestBoard } from "../use-cases/read-request-board/read-request-board.server.ts";
import { saveProposalDraft } from "../use-cases/save-proposal-draft/save-proposal-draft.server.ts";
import { submitProposal } from "../use-cases/submit-proposal/submit-proposal.server.ts";
import { reviewProposal } from "./proposal-review.server.ts";
import { executeWorkflow } from "./register-workflow.server.ts";
import { executeRequest } from "./request-commands.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const owner = { id: "review-owner", role: "user" },
  admin = { id: "review-admin", role: "admin" },
  other = { id: "review-other", role: "user" };
function required<T>(value: T | undefined) {
  if (value === undefined) throw new Error("Required test fixture missing");
  return value;
}
let locationId: string;
const year = new Date().getUTCFullYear() + 2;
async function submitted() {
  const state = emptyProposalDraft("ambyte");
  Object.assign(state.answers, {
    title: "Heat trial",
    aim: "Compare treatments",
    setting: "field",
    collectOn: `${year}-03-01`,
    returnBy: `${year}-03-10`,
  });
  Object.assign(state.answers.sites[0], {
    name: "North",
    place: "Research station",
    plots: "4",
    continuousPlots: "4",
    mainsNearby: false,
    internet: "institute_wifi",
    mobile: "good",
    exposed: false,
    shaded: false,
  });
  state.suggestionFingerprint = (await previewProposal(store.db, owner, state)).fingerprint;
  const draft = await saveProposalDraft(store.db, owner, {
    id: randomUUID(),
    version: null,
    state,
  });
  await submitProposal(store.db, owner, draft);
  return readProposal(store.db, owner, draft.id);
}
async function current(id: string) {
  return readProposal(store.db, admin, id);
}
async function link(id: string) {
  const data = await current(id);
  await reviewProposal(store.db, admin, {
    action: "linkSite",
    id,
    version: data.proposal.version,
    siteId: data.sites[0].id,
    locationId,
  });
  return current(id);
}
async function approve(
  id: string,
  overrides: Record<string, number> = {},
  tags: Record<string, string[]> = {},
) {
  const data = await current(id);
  await reviewProposal(store.db, admin, {
    action: "approve",
    id,
    version: data.proposal.version,
    capacityAcknowledged: true,
    lines: data.lines.map((line) => ({
      id: line.id,
      quantity: overrides[line.itemKey] ?? line.requestedQuantity,
      note: overrides[line.itemKey] !== undefined ? "Only these units are free" : line.teamNote,
      tags: tags[line.itemKey] ?? [],
    })),
  });
  return current(id);
}
async function unit(typeKey: string, parentTag = "") {
  const serialNumber = ["ambit", "ambyte"].includes(typeKey)
    ? `22:6E:F1:${randomUUID().slice(0, 6).match(/../g)?.join(":")}`
    : randomUUID();
  return (
    await executeWorkflow(store.db, admin, {
      action: "register",
      assets: [{ typeKey, serialNumber, homeLocationId: locationId, parentTag }],
    })
  ).tags[0];
}
async function checkout(data: Awaited<ReturnType<typeof current>>, tag: string, key: string) {
  const request = required(
    data.requests.find(
      (request) => request.id === data.lines.find((line) => line.itemKey === key)?.requestId,
    ),
  );
  return executeWorkflow(store.db, admin, {
    action: "allocate",
    tags: [tag],
    personId: request.requesterPersonId,
    locationId: request.locationId,
    requestId: request.id,
  });
}
beforeEach(async () => {
  store = await testDatabase(5, true);
  await bootstrapTypes(store.db);
  await bootstrapKitRules(store.db);
  await store.db.insert(s.user).values(
    [owner, admin, other].map((actor) => ({
      ...actor,
      name: actor.id,
      email: `${actor.id}@example.invalid`,
      emailVerified: true,
      accessStatus: "approved",
    })),
  );
  const [location] = await store.db
    .insert(s.locations)
    .values({ name: "Store", address: "Institute", kind: "storage" })
    .returning();
  locationId = location.id;
});
afterEach(async () => store?.dispose());
it("keeps the queue, decisions and messages private and rechecks the administrator under the lock", async () => {
  const data = await submitted();
  expect((await readProposalQueue(store.db, admin))[0]).toMatchObject({
    id: data.proposal.id,
    requester: owner.id,
    sites: ["North"],
  });
  await expect(readProposalQueue(store.db, owner)).rejects.toThrow("Administrator");
  await expect(
    postProposalMessage(store.db, other, {
      id: data.proposal.id,
      messageId: randomUUID(),
      body: "Cannot read",
    }),
  ).rejects.toThrow("not found");
  const input = {
    action: "decide" as const,
    id: data.proposal.id,
    version: data.proposal.version,
    decision: "declined" as const,
    reason: "No units available",
  };
  await expect(reviewProposal(store.db, { ...other, role: "admin" }, input)).rejects.toThrow(
    "Administrator",
  );
  await store.db.update(s.user).set({ role: "user" }).where(eq(s.user.id, admin.id));
  await expect(reviewProposal(store.db, admin, input)).rejects.toThrow("Administrator");
  expect((await readProposal(store.db, owner, data.proposal.id)).proposal.status).toBe("submitted");
});
it("links or creates sites, approves partly into ordinary requests, and uses the submitted counting role after a remap", async () => {
  let data = await submitted();
  const id = data.proposal.id;
  await reviewProposal(store.db, admin, {
    action: "linkSite",
    id,
    version: data.proposal.version,
    siteId: data.sites[0].id,
    locationId: null,
  });
  data = await current(id);
  expect(data.sites[0].locationId).toBeTruthy();
  await store.db
    .update(s.kitRules)
    .set({ assetTypeKey: "multispeq" })
    .where(eq(s.kitRules.key, "rule_1"));
  data = await approve(id, { solar_panel: 0 });
  expect(data.proposal.status).toBe("approved");
  expect(data.lines.find((line) => line.itemKey === "ambit")).toMatchObject({
    countRole: "ambit",
    approvedQuantity: 4,
    requestId: null,
  });
  expect(data.lines.find((line) => line.itemKind === "consumable")?.requestId).toBeNull();
  expect(data.requests).toHaveLength(2); // Ambyte and battery, never Ambits or consumables
  expect(data.requests.every((row) => row.status === "approved" && row.proposalId === id)).toBe(
    true,
  );
  expect((await readRequestBoard(store.db)).requests).toHaveLength(2);
  expect(
    data.history.find((event) => event.kind === "proposal_approved")?.payload.withChanges,
  ).toBe(true);
  expect(data.requests[0].startsAt.toISOString()).toBe(`${year}-03-01T00:00:00.000Z`);
  expect(data.requests[0].endsAt.toISOString()).toBe(`${year}-03-10T23:59:00.000Z`);
});
it("requires complete decisions, changed-quantity notes, linked locations, current versions and explicit short-capacity acknowledgment", async () => {
  let data = await submitted();
  const id = data.proposal.id;
  const decide = () => ({
    action: "approve" as const,
    id,
    version: data.proposal.version,
    lines: data.lines.map((line) => ({
      id: line.id,
      quantity: line.requestedQuantity,
      note: "",
    })),
    capacityAcknowledged: true,
  });
  await expect(reviewProposal(store.db, admin, { ...decide(), lines: [] })).rejects.toThrow(
    "every proposal line",
  );
  const missing = decide();
  missing.lines[0].quantity = 0;
  await expect(reviewProposal(store.db, admin, missing)).rejects.toThrow("note");
  await expect(reviewProposal(store.db, admin, decide())).rejects.toThrow("Link every");
  const old = decide();
  data = await link(id);
  await expect(reviewProposal(store.db, admin, old)).rejects.toThrow("another window");
  await expect(
    reviewProposal(store.db, admin, {
      ...decide(),
      capacityAcknowledged: false,
    }),
  ).rejects.toThrow("Capacity is short");
  expect((await current(id)).requests).toHaveLength(0);
  data = await approve(id);
  expect(
    data.history.find((event) => event.kind === "proposal_approved")?.payload.capacityWarnings,
  ).not.toEqual([]);
});
it("rolls back the whole approval when a request insert fails", async () => {
  const data = await submitted();
  await link(data.proposal.id);
  await store.inspect.unsafe(
    `CREATE FUNCTION reject_proposal_request() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'induced insert failure'; END $$`,
  );
  await store.inspect.unsafe(
    `CREATE TRIGGER reject_proposal_request BEFORE INSERT ON requests FOR EACH ROW EXECUTE FUNCTION reject_proposal_request()`,
  );
  await expect(approve(data.proposal.id)).rejects.toThrow();
  const after = await current(data.proposal.id);
  expect(after.proposal.status).toBe("submitted");
  expect(after.requests).toHaveLength(0);
  expect(after.lines.every((line) => line.approvedQuantity === null)).toBe(true);
});
it("reserves named roots and accessories separately, then carries them on default checkout", async () => {
  const gateway = await unit("ambyte"),
    battery = await unit("battery_pack", gateway);
  const data = await submitted();
  await link(data.proposal.id);
  const approved = await approve(
    data.proposal.id,
    {},
    { ambyte: [gateway], battery_pack: [battery] },
  );
  expect(approved.units.filter((row) => row.allocation.status === "planned")).toHaveLength(2);
  const reservation = required(
    approved.units.find((row) => row.asset.assetTag === gateway),
  ).allocation;
  await executeRequest(store.db, admin, {
    action: "checkoutReservation",
    id: reservation.id,
  });
  const after = await current(data.proposal.id);
  expect(after.units.filter((row) => row.allocation.status === "active")).toHaveLength(2);
  expect(after.lines.find((line) => line.itemKey === "battery_pack")?.delivered).toBe(1);
  expect(after.units.find((row) => row.asset.assetTag === battery)?.allocation.requestId).not.toBe(
    reservation.requestId,
  );
});
it("rejects conflicting named reservations atomically", async () => {
  const tag = await unit("ambyte");
  const data = await submitted();
  await link(data.proposal.id);
  const [person] = await store.db.insert(s.people).values({ name: "Other borrower" }).returning();
  await executeRequest(store.db, admin, {
    action: "reserve",
    tag,
    personId: person.id,
    locationId,
    startsAt: `${year}-03-01T00:00:00Z`,
    endsAt: `${year}-03-11T00:00:00Z`,
  });
  await expect(approve(data.proposal.id, {}, { ambyte: [tag] })).rejects.toThrow("conflicts");
  expect((await current(data.proposal.id)).requests).toHaveLength(0);
});
it("posts retry-safe conversations, requests changes with a message, and requires a decline reason", async () => {
  const data = await submitted();
  const id = data.proposal.id;
  const input = {
    id,
    messageId: randomUUID(),
    body: "Is the return date flexible?",
  };
  await postProposalMessage(store.db, admin, input);
  await postProposalMessage(store.db, admin, input);
  expect((await current(id)).messages).toHaveLength(1);
  await expect(
    reviewProposal(store.db, admin, {
      action: "decide",
      id,
      version: data.proposal.version,
      decision: "declined",
      reason: "",
    }),
  ).rejects.toThrow();
  await reviewProposal(store.db, admin, {
    action: "decide",
    id,
    version: data.proposal.version,
    decision: "changes_requested",
    reason: "Confirm the mobile coverage",
  });
  const after = await current(id);
  expect(after.proposal.status).toBe("changes_requested");
  expect(after.messages.at(-1)?.body).toBe("Confirm the mobile coverage");
  expect(after.history.some((event) => event.kind === "proposal_changes_requested")).toBe(true);
});
it("adds supplemental approved requests and consumables without changing original decisions, distributing accessory delivery to the open request", async () => {
  const gateway = await unit("ambyte"),
    battery = await unit("battery_pack", gateway);
  const initial = await submitted();
  const id = initial.proposal.id;
  await link(id);
  let data = await approve(id);
  const original = required(data.lines.find((line) => line.itemKey === "battery_pack"));
  await checkout(data, gateway, "ambyte");

  data = await current(id);
  await expect(
    reviewProposal(store.db, admin, {
      action: "addLine",
      id,
      version: data.proposal.version,
      siteId: data.sites[0].id,
      itemKind: "asset_type",
      itemKey: "battery_pack",
      quantity: 1,
      note: "Power for an extra logger",
    }),
  ).rejects.toThrow("Capacity is short");
  await reviewProposal(store.db, admin, {
    action: "addLine",
    id,
    version: data.proposal.version,
    siteId: data.sites[0].id,
    itemKind: "asset_type",
    itemKey: "battery_pack",
    quantity: 1,
    note: "Power for an extra logger",
    capacityAcknowledged: true,
  });
  data = await current(id);
  const added = required(data.lines.find((line) => line.adminAdded));
  expect(added).toMatchObject({
    approvedQuantity: 1,
    teamNote: "Power for an extra logger",
    researcherReason: "",
  });
  expect(data.lines.find((line) => line.id === original.id)?.approvedQuantity).toBe(
    original.approvedQuantity,
  );
  const extra = await unit("battery_pack");
  await executeWorkflow(store.db, admin, {
    action: "attach",
    tag: extra,
    parentTag: gateway,
  });
  data = await current(id);
  expect(data.units.find((row) => row.asset.assetTag === extra)?.allocation.requestId).toBe(
    added.requestId,
  );
  const consumable = required(data.lines.find((line) => line.itemKind === "consumable"));
  await reviewProposal(store.db, admin, {
    action: "addLine",
    id,
    version: data.proposal.version,
    siteId: data.sites[0].id,
    itemKind: "consumable",
    itemKey: consumable.itemKey,
    quantity: 1,
    note: "Extra stakes for this soil",
  });
  data = await current(id);
  expect(
    data.lines.filter((line) => line.adminAdded && line.itemKind === "consumable")[0],
  ).toMatchObject({ approvedQuantity: 1, requestId: null });
  expect(data.units.find((row) => row.asset.assetTag === battery)?.allocation.requestId).toBe(
    original.requestId,
  );
});
it("rolls back an added approved line and its audit if request insertion fails", async () => {
  const initial = await submitted();
  const id = initial.proposal.id;
  await link(id);
  const data = await approve(id);
  await store.inspect.unsafe(
    `CREATE FUNCTION reject_added_request() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'induced failure'; END $$`,
  );
  await store.inspect.unsafe(
    `CREATE TRIGGER reject_added_request BEFORE INSERT ON requests FOR EACH ROW EXECUTE FUNCTION reject_added_request()`,
  );
  await expect(
    reviewProposal(store.db, admin, {
      action: "addLine",
      id,
      version: data.proposal.version,
      siteId: data.sites[0].id,
      itemKind: "asset_type",
      itemKey: "battery_pack",
      quantity: 1,
      note: "Extra power",
      capacityAcknowledged: true,
    }),
  ).rejects.toThrow();
  const after = await current(id);
  expect(after.lines).toHaveLength(data.lines.length);
  expect(after.history.filter((event) => event.kind === "proposal_line_added")).toHaveLength(0);
  expect(after.proposal.version).toBe(data.proposal.version);
});
it("cancels before checkout and cancels only the rest after checkout, then closes after a damaged team return", async () => {
  const first = await submitted();
  await link(first.proposal.id);
  const approved = await approve(first.proposal.id);
  await cancelOwnProposal(store.db, owner, {
    id: approved.proposal.id,
    version: approved.proposal.version,
  });
  expect((await current(first.proposal.id)).proposal.status).toBe("cancelled");
  const gateway = await unit("ambyte"),
    battery = await unit("battery_pack", gateway);
  const second = await submitted();
  await link(second.proposal.id);
  let data = await approve(second.proposal.id);
  await checkout(data, gateway, "ambyte");
  data = await current(second.proposal.id);
  await cancelOwnProposal(store.db, owner, {
    id: data.proposal.id,
    version: data.proposal.version,
  });
  data = await current(second.proposal.id);
  expect(data.proposal.status).toBe("approved");
  expect(data.units.filter((row) => row.allocation.status === "active")).toHaveLength(2);
  await expect(
    executeWorkflow(store.db, owner, { action: "return", tags: [gateway] }),
  ).rejects.toThrow("team");
  // A saved administrator without proved membership reaches here with role user.
  await expect(
    executeWorkflow(store.db, { ...admin, role: "user" }, { action: "return", tags: [gateway] }),
  ).rejects.toThrow("team");
  await expect(
    executeWorkflow(store.db, admin, {
      action: "return",
      tags: [gateway],
      condition: "damaged",
    }),
  ).rejects.toThrow("Describe");
  await executeWorkflow(store.db, admin, {
    action: "return",
    tags: [gateway],
    condition: "damaged",
    notes: "Connector broken",
  });
  data = await current(second.proposal.id);
  expect(data.proposal.status).toBe("closed");
  expect(data.units.every((row) => row.asset.status === "maintenance")).toBe(true);
  expect(
    data.units.every((row) => row.faults.some((fault) => fault.message === "Connector broken")),
  ).toBe(true);
  expect(data.history.find((event) => event.kind === "proposal_closed")?.payload.damaged).toEqual(
    expect.arrayContaining([gateway, battery]),
  );
});
it("posts an extension request without changing custody and refuses a conflicting team extension atomically", async () => {
  const gateway = await unit("ambyte"),
    battery = await unit("battery_pack", gateway);
  const initial = await submitted();
  await link(initial.proposal.id);
  let data = await approve(initial.proposal.id);
  await checkout(data, gateway, "ambyte");
  data = await current(initial.proposal.id);
  await postProposalMessage(store.db, owner, {
    id: data.proposal.id,
    messageId: randomUUID(),
    body: "Harvest is late",
    extensionDate: `${year}-03-20`,
  });
  expect(
    (await current(data.proposal.id)).units.every(
      (row) => row.allocation.expectedEndAt?.toISOString() === `${year}-03-10T23:59:00.000Z`,
    ),
  ).toBe(true);
  const [person] = await store.db.insert(s.people).values({ name: "Other borrower" }).returning();
  const reservation = await executeRequest(store.db, admin, {
    action: "reserve",
    tag: battery,
    personId: person.id,
    locationId,
    startsAt: `${year}-03-12T00:00:00Z`,
    endsAt: `${year}-03-25T00:00:00Z`,
  });
  await expect(
    reviewProposal(store.db, admin, {
      action: "extend",
      id: data.proposal.id,
      version: data.proposal.version,
      returnBy: `${year}-03-20`,
      reason: "Harvest is late",
    }),
  ).rejects.toThrow("conflicts");
  expect(
    (await current(data.proposal.id)).units.every(
      (row) => row.allocation.expectedEndAt?.toISOString() === `${year}-03-10T23:59:00.000Z`,
    ),
  ).toBe(true);
  if (!("id" in reservation)) throw new Error("Reservation fixture missing");
  await executeRequest(store.db, admin, {
    action: "cancelReservation",
    id: reservation.id,
  });
  await reviewProposal(store.db, admin, {
    action: "extend",
    id: data.proposal.id,
    version: data.proposal.version,
    returnBy: `${year}-03-20`,
    reason: "Harvest is late",
  });
  data = await current(data.proposal.id);
  expect(data.history.filter((event) => event.kind === "allocation_extended")).toHaveLength(2);
  expect(
    data.units.every(
      (row) => row.allocation.expectedEndAt?.toISOString() === `${year}-03-20T23:59:00.000Z`,
    ),
  ).toBe(true);
});
it("closes with lost units listed after other custody and undelivered demand are resolved", async () => {
  const gateway = await unit("ambyte"),
    battery = await unit("battery_pack", gateway);
  const initial = await submitted();
  const id = initial.proposal.id;
  await link(id);
  let data = await approve(id);
  await checkout(data, gateway, "ambyte");
  data = await current(id);
  await cancelOwnProposal(store.db, owner, {
    id,
    version: data.proposal.version,
  });
  await executeWorkflow(store.db, admin, {
    action: "lost",
    tag: battery,
    reason: "Missing in field",
  });
  expect((await current(id)).proposal.status).toBe("approved");
  await executeWorkflow(store.db, admin, {
    action: "return",
    tags: [gateway],
  });
  data = await current(id);
  expect(data.proposal.status).toBe("closed");
  expect(data.history.find((event) => event.kind === "proposal_closed")?.payload.lost).toEqual([
    battery,
  ]);
});
it("closes a completed loan after consumable handover, and refuses lines on a terminal proposal", async () => {
  const gateway = await unit("ambyte"),
    battery = await unit("battery_pack", gateway);
  const initial = await submitted();
  const id = initial.proposal.id;
  await link(id);
  let data = await approve(id, { solar_panel: 0 });
  await checkout(data, gateway, "ambyte");
  await executeWorkflow(store.db, admin, { action: "return", tags: [gateway] });
  data = await current(id);
  expect(data.proposal.status).toBe("approved");
  const consumable = data.lines.find((line) => line.itemKind === "consumable");
  if (!consumable) throw new Error("Consumable missing");
  await reviewProposal(store.db, admin, {
    action: "handover",
    id,
    version: data.proposal.version,
    lineId: consumable.id,
  });
  data = await current(id);
  expect(data.proposal.status).toBe("closed");
  expect(data.history.find((event) => event.kind === "proposal_closed")?.payload.returned).toEqual(
    expect.arrayContaining([gateway, battery]),
  );
  await expect(
    reviewProposal(store.db, admin, {
      action: "addLine",
      id,
      version: data.proposal.version,
      siteId: data.sites[0].id,
      itemKind: "asset_type",
      itemKey: "battery_pack",
      quantity: 1,
      note: "Too late",
      capacityAcknowledged: true,
    }),
  ).rejects.toThrow("Add lines only");
});
it("keeps a named supplemental accessory reservation on its own request when another matching request still has room", async () => {
  const gateway = await unit("ambyte"),
    battery = await unit("battery_pack", gateway);
  const initial = await submitted();
  const id = initial.proposal.id;
  await link(id);
  let data = await approve(id);
  await reviewProposal(store.db, admin, {
    action: "addLine",
    id,
    version: data.proposal.version,
    siteId: data.sites[0].id,
    itemKind: "asset_type",
    itemKey: "battery_pack",
    quantity: 1,
    note: "Dedicated pack for a logger",
    capacityAcknowledged: true,
  });
  data = await current(id);
  const supplemental = data.requests.find(
    (row) => row.id === data.lines.find((line) => line.adminAdded)?.requestId,
  );
  if (!supplemental) throw new Error("Supplemental request missing");
  const [asset] = await store.db.select().from(s.assets).where(eq(s.assets.assetTag, battery));
  await store.db.insert(s.allocations).values({
    assetId: asset.id,
    personId: supplemental.requesterPersonId,
    locationId: supplemental.locationId,
    startsAt: supplemental.startsAt,
    expectedEndAt: supplemental.endsAt,
    requestId: supplemental.id,
    status: "planned",
    createdBy: admin.id,
  });
  await checkout(data, gateway, "ambyte");
  data = await current(id);
  expect(data.units.find((row) => row.asset.assetTag === battery)?.allocation).toMatchObject({
    status: "active",
    requestId: supplemental.id,
  });
});
it("preserves separate team lines and notes through repeated researcher changes and resubmissions", async () => {
  let data = await submitted();
  const id = data.proposal.id;
  for (const [itemKind, itemKey, note] of [
    ["asset_type", "battery_pack", "One extra for a logger"],
    ["asset_type", "wifi_access_point", "Network bridge for this site"],
    ["consumable", "cable_set", "Cables supplied by the team"],
  ] as const) {
    await reviewProposal(store.db, admin, {
      action: "addLine",
      id,
      version: data.proposal.version,
      siteId: data.sites[0].id,
      itemKind,
      itemKey,
      quantity: 1,
      note,
      capacityAcknowledged: true,
    });
    data = await current(id);
  }
  const teamLines = data.lines.filter((line) => line.adminAdded);
  for (let cycle = 0; cycle < 2; cycle++) {
    await reviewProposal(store.db, admin, {
      action: "decide",
      id,
      version: data.proposal.version,
      decision: "changes_requested",
      reason: "Clarify the aim",
    });
    data = await current(id);
    const state = data.editState;
    expect(state.edits).toEqual(
      cycle === 0
        ? []
        : [
            {
              siteKey: "site-1",
              itemKind: "asset_type",
              itemKey: "battery_pack",
              quantity: "2",
              reason: "Two packs for the researcher's equipment",
            },
          ],
    );
    state.answers.aim = `Clarified aim ${cycle}`;
    state.edits = [
      {
        siteKey: "site-1",
        itemKind: "asset_type",
        itemKey: "battery_pack",
        quantity: "2",
        reason: "Two packs for the researcher's equipment",
      },
    ];
    state.suggestionFingerprint = (await previewProposal(store.db, owner, state)).fingerprint;
    const saved = await saveProposalDraft(store.db, owner, {
      id,
      version: data.proposal.version,
      state,
    });
    await submitProposal(store.db, owner, saved);
    data = await current(id);
    expect(data.lines.filter((line) => line.adminAdded)).toEqual(teamLines);
    expect(
      data.lines.find((line) => !line.adminAdded && line.itemKey === "battery_pack")
        ?.requestedQuantity,
    ).toBe(2);
    expect(
      data.history.filter((event) => event.kind === "proposal_resubmitted").at(-1)?.payload.changes,
    ).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: expect.stringMatching(/wifi_access_point|cable_set/),
        }),
      ]),
    );
    // The next editing state contains only the researcher's actual override.
    if (cycle === 0) {
      await reviewProposal(store.db, admin, {
        action: "decide",
        id,
        version: data.proposal.version,
        decision: "changes_requested",
        reason: "Confirm the aim",
      });
      data = await current(id);
      expect(data.editState.edits).toEqual(state.edits);
      const another = data.editState;
      another.suggestionFingerprint = (await previewProposal(store.db, owner, another)).fingerprint;
      const redraft = await saveProposalDraft(store.db, owner, {
        id,
        version: data.proposal.version,
        state: another,
      });
      await submitProposal(store.db, owner, redraft);
      data = await current(id);
    }
  }
});
it("refuses to remove a site that still owns a team-added line without deleting that line", async () => {
  let data = await submitted();
  const id = data.proposal.id;
  await reviewProposal(store.db, admin, {
    action: "addLine",
    id,
    version: data.proposal.version,
    siteId: data.sites[0].id,
    itemKind: "asset_type",
    itemKey: "battery_pack",
    quantity: 1,
    note: "Keep this team supply",
    capacityAcknowledged: true,
  });
  data = await current(id);
  await reviewProposal(store.db, admin, {
    action: "decide",
    id,
    version: data.proposal.version,
    decision: "changes_requested",
    reason: "Clarify aim",
  });
  data = await current(id);
  const teamLine = data.lines.find((line) => line.adminAdded);
  const state = data.editState;
  state.answers.sites = [{ ...state.answers.sites[0], key: "replacement-site" }];
  state.edits = [];
  await expect(
    saveProposalDraft(store.db, owner, {
      id,
      version: data.proposal.version,
      state,
    }),
  ).rejects.toThrow("added by the team");
  expect((await current(id)).lines.find((line) => line.adminAdded)).toEqual(teamLine);
});
it.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])(
  "assigns named accessories first, reserved-first=%s supplemental=%s",
  async (reservedFirst, supplemental) => {
    const gateway = await unit("ambyte");
    const first = await unit("battery_pack", gateway),
      second = await unit("battery_pack", gateway);
    const reserved = reservedFirst ? first : second;
    const initial = await submitted();
    const id = initial.proposal.id;
    await link(id);
    let data = await approve(id, { solar_panel: 0 });
    await reviewProposal(store.db, admin, {
      action: "addLine",
      id,
      version: data.proposal.version,
      siteId: data.sites[0].id,
      itemKind: "asset_type",
      itemKey: "battery_pack",
      quantity: 1,
      note: "Second pack",
      capacityAcknowledged: true,
    });
    data = await current(id);
    const line = required(
      data.lines.find(
        (line) => line.itemKey === "battery_pack" && line.adminAdded === supplemental,
      ),
    );
    const request = required(data.requests.find((request) => request.id === line.requestId));
    const [asset] = await store.db.select().from(s.assets).where(eq(s.assets.assetTag, reserved));
    await store.db.insert(s.allocations).values({
      assetId: asset.id,
      personId: request.requesterPersonId,
      locationId: request.locationId,
      startsAt: request.startsAt,
      expectedEndAt: request.endsAt,
      requestId: request.id,
      status: "planned",
      createdBy: admin.id,
    });
    await checkout(data, gateway, "ambyte");
    data = await current(id);
    expect(data.units.find((row) => row.asset.assetTag === reserved)?.allocation).toMatchObject({
      status: "active",
      requestId: request.id,
    });
    expect(
      data.lines.filter((line) => line.itemKey === "battery_pack").map((line) => line.delivered),
    ).toEqual([1, 1]);
  },
);
it("refuses an unlinked active accessory without matching demand, then assigns it to a new accessory request", async () => {
  const gateway = await unit("ambyte"),
    battery = await unit("battery_pack");
  const initial = await submitted();
  const id = initial.proposal.id;
  await link(id);
  let data = await approve(id, { battery_pack: 0, solar_panel: 0 });
  await checkout(data, gateway, "ambyte");
  const request = required(
    data.requests.find(
      (request) => request.id === data.lines.find((line) => line.itemKey === "ambyte")?.requestId,
    ),
  );
  await executeWorkflow(store.db, admin, {
    action: "allocate",
    tags: [battery],
    personId: request.requesterPersonId,
    locationId: request.locationId,
    expectedEndAt: request.endsAt.toISOString(),
  });
  const [asset] = await store.db.select().from(s.assets).where(eq(s.assets.assetTag, battery));
  const [before] = await store.db
    .select()
    .from(s.allocations)
    .where(eq(s.allocations.assetId, asset.id));
  await expect(
    executeWorkflow(store.db, admin, {
      action: "attach",
      tag: battery,
      parentTag: gateway,
    }),
  ).rejects.toThrow("accessory request");
  expect(
    (await store.db.select().from(s.allocations).where(eq(s.allocations.id, before.id)))[0],
  ).toEqual(before);
  data = await current(id);
  await reviewProposal(store.db, admin, {
    action: "addLine",
    id,
    version: data.proposal.version,
    siteId: data.sites[0].id,
    itemKind: "asset_type",
    itemKey: "battery_pack",
    quantity: 1,
    note: "Include the separately checked-out pack",
    capacityAcknowledged: true,
  });
  data = await current(id);
  const added = required(data.lines.find((line) => line.adminAdded));
  await executeWorkflow(store.db, admin, {
    action: "attach",
    tag: battery,
    parentTag: gateway,
  });
  const [after] = await store.db
    .select()
    .from(s.allocations)
    .where(eq(s.allocations.id, before.id));
  expect(after.requestId).toBe(added.requestId);
  expect(after.requestId).not.toBe(request.id);
  expect(after.startsAt).toEqual(before.startsAt);
  expect((await current(id)).lines.find((line) => line.id === added.id)?.delivered).toBe(1);
});
it("keeps detail and queue delivery equal for original and supplemental kit-only lines after checkout and return", async () => {
  const gateway = await unit("ambyte");
  for (let n = 0; n < 5; n++) await unit("ambit", gateway);
  const initial = await submitted();
  const id = initial.proposal.id;
  await link(id);
  let data = await approve(id, { battery_pack: 0, solar_panel: 0 });
  await reviewProposal(store.db, admin, {
    action: "addLine",
    id,
    version: data.proposal.version,
    siteId: data.sites[0].id,
    itemKind: "asset_type",
    itemKey: "ambit",
    quantity: 1,
    note: "One spare for this deployment",
    capacityAcknowledged: true,
  });
  data = await current(id);
  await checkout(data, gateway, "ambyte");
  for (const returned of [false, true]) {
    if (returned)
      await executeWorkflow(store.db, admin, {
        action: "return",
        tags: [gateway],
      });
    data = await current(id);
    const queue = required((await readProposalQueue(store.db, admin)).find((row) => row.id === id));
    const kitLines = data.lines.filter((line) => line.countRole === "ambit");
    expect(kitLines.find((line) => !line.adminAdded)?.delivered).toBe(4);
    expect(kitLines.find((line) => line.adminAdded)?.delivered).toBe(1);
    for (const line of data.lines)
      expect(queue.lines.find((row) => row.id === line.id)?.delivered).toBe(line.delivered);
  }
});
