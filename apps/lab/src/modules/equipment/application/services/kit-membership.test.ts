import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { emptyProposalDraft } from "../../core/rules/proposal-answers.ts";
import { bootstrapTypes } from "../use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { bootstrapKitRules } from "../use-cases/bootstrap-kit-rules/bootstrap-kit-rules.server.ts";
import { previewProposal } from "../use-cases/preview-proposal/preview-proposal.server.ts";
import { readProposal } from "../use-cases/read-proposal/read-proposal.server.ts";
import { readRegister } from "../use-cases/read-register/read-register.server.ts";
import { readTimeline } from "../use-cases/read-unit-timeline/read-unit-timeline.server.ts";
import { saveProposalDraft } from "../use-cases/save-proposal-draft/save-proposal-draft.server.ts";
import { submitProposal } from "../use-cases/submit-proposal/submit-proposal.server.ts";
import { executeWorkflow } from "./register-workflow.server.ts";
import { executeRequest } from "./request-commands.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const admin = { id: "kit-admin", role: "admin" };
const researcher = { id: "kit-researcher", role: "user" };
let holder: string, otherHolder: string, home: string, field: string;
const future = () => new Date(Date.now() + 20 * 86400000).toISOString();
const run = (input: Parameters<typeof executeWorkflow>[2], actor = admin) =>
  executeWorkflow(store.db, actor, input);
async function unit(key = "ambyte", parentTag = "") {
  const serial =
    key === "ambyte" || key === "ambit"
      ? `20:6E:F1:${randomUUID().slice(0, 6).match(/../g)?.join(":").toUpperCase()}`
      : randomUUID();
  return (
    await run({
      action: "register",
      assets: [{ typeKey: key, serialNumber: serial, homeLocationId: home, parentTag }],
    })
  ).tags[0];
}
async function asset(tag: string) {
  const [row] = await store.db.select().from(s.assets).where(eq(s.assets.assetTag, tag));
  return row;
}
async function active(tag: string) {
  const [row] = await store.db
    .select()
    .from(s.allocations)
    .where(
      and(eq(s.allocations.assetId, (await asset(tag)).id), eq(s.allocations.status, "active")),
    );
  return row;
}
async function allocate(tag: string, personId = holder, locationId = field) {
  return run({
    action: "allocate",
    tags: [tag],
    personId,
    locationId,
    expectedEndAt: future(),
  });
}
beforeEach(async () => {
  store = await testDatabase(5, true);
  await bootstrapTypes(store.db);
  await bootstrapKitRules(store.db);
  await store.db.insert(s.user).values(
    [admin, researcher].map((actor) => ({
      ...actor,
      name: actor.id,
      email: `${actor.id}@example.invalid`,
      emailVerified: true,
      accessStatus: "approved",
    })),
  );
  const people = await store.db
    .insert(s.people)
    .values([{ name: "Borrower" }, { name: "Other borrower" }])
    .returning();
  [holder, otherHolder] = people.map((person) => person.id);
  const places = await store.db
    .insert(s.locations)
    .values([
      { name: "Store", address: "Institute", kind: "storage" },
      { name: "Field", address: "Research field", kind: "field_site" },
    ])
    .returning();
  [home, field] = places.map((place) => place.id);
});
afterEach(async () => store?.dispose());
it("attaches every tracked accessory and carries holder/location on default checkout and return", async () => {
  const parent = await unit();
  const children = [];
  for (const key of [
    "wifi_access_point",
    "router_4g",
    "battery_pack",
    "solar_panel",
    "weatherproof_enclosure",
  ])
    children.push(await unit(key, parent));
  for (const tag of children)
    expect((await asset(tag)).parentAssetId).toBe((await asset(parent)).id);
  await allocate(parent);
  const parentCustody = await active(parent);
  for (const tag of children)
    expect(await active(tag)).toMatchObject({
      personId: holder,
      locationId: field,
      expectedEndAt: parentCustody.expectedEndAt,
    });
  await run({ action: "return", tags: [parent] });
  for (const tag of [parent, ...children]) {
    expect(await active(tag)).toBeUndefined();
    expect((await asset(tag)).status).toBe("available");
  }
});
it("requires an audited detach before another parent and never gives a consumable an asset identity", async () => {
  const parent = await unit(),
    second = await unit(),
    child = await unit("battery_pack", parent);
  await expect(run({ action: "attach", tag: child, parentTag: second })).rejects.toThrow("Detach");
  expect((await asset(child)).parentAssetId).toBe((await asset(parent)).id);
  await run({ action: "detach", tag: child });
  await run({ action: "attach", tag: child, parentTag: second });
  expect(
    (await readTimeline(store.db, child)).filter((event) => event.kind === "detached"),
  ).toHaveLength(1);
  await expect(
    run({ action: "attach", tag: "mounting_pole_set", parentTag: parent }),
  ).rejects.toThrow("not found");
});
it("inherits active parent custody on attachment and rejects a reservation overlap atomically", async () => {
  const parent = await unit(),
    child = await unit("battery_pack");
  await allocate(parent);
  await run({ action: "attach", tag: child, parentTag: parent });
  const parentCustody = await active(parent);
  expect(await active(child)).toMatchObject({
    personId: holder,
    locationId: field,
    expectedEndAt: parentCustody.expectedEndAt,
  });
  expect((await readTimeline(store.db, child)).map((event) => event.kind)).toContain("allocated");
  const blocked = await unit("router_4g");
  await store.db.insert(s.allocations).values({
    assetId: (await asset(blocked)).id,
    personId: holder,
    locationId: field,
    startsAt: new Date(Date.now() + 86400000),
    expectedEndAt: new Date(Date.now() + 2 * 86400000),
    status: "planned",
    createdBy: admin.id,
  });
  await expect(run({ action: "attach", tag: blocked, parentTag: parent })).rejects.toThrow(
    "reservation",
  );
  expect((await asset(blocked)).parentAssetId).toBeNull();
  expect(await active(blocked)).toBeUndefined();
});
it.each(["different holder", "different location", "inactive parent"])(
  "refuses attachment across %s custody without side effects",
  async (mode) => {
    const parent = await unit(),
      child = await unit("battery_pack");
    if (mode !== "inactive parent") await allocate(parent);
    await allocate(
      child,
      mode === "different holder" ? otherHolder : holder,
      mode === "different location" ? home : field,
    );
    const before = await active(child);
    const events = await readTimeline(store.db, child);
    await expect(run({ action: "attach", tag: child, parentTag: parent })).rejects.toThrow(
      "different active custodies",
    );
    expect(await active(child)).toEqual(before);
    expect((await asset(child)).parentAssetId).toBeNull();
    expect(await readTimeline(store.db, child)).toEqual(events);
  },
);
it("keeps an already compatible accessory's own request linkage on attachment", async () => {
  const parent = await unit(),
    child = await unit("battery_pack");
  await allocate(parent);
  const [request] = await store.db
    .insert(s.requests)
    .values({
      requesterPersonId: holder,
      typeId: (await asset(child)).typeId,
      quantity: 1,
      locationId: field,
      startsAt: new Date(),
      endsAt: new Date(future()),
      status: "approved",
    })
    .returning();
  await run({
    action: "allocate",
    tags: [child],
    personId: holder,
    locationId: field,
    requestId: request.id,
  });
  const previous = await active(child);
  await run({ action: "attach", tag: child, parentTag: parent });
  expect(await active(child)).toMatchObject({
    id: previous.id,
    requestId: request.id,
    personId: holder,
    locationId: field,
  });
});
it("uses stored physical roles for a differently keyed gateway, audits changes and blocks clearing live roles", async () => {
  await run({
    action: "createType",
    key: "alternate_gateway",
    name: "Alternate gateway",
    labelPrefix: "AGW",
  });
  const [type] = await store.db
    .select()
    .from(s.assetTypes)
    .where(eq(s.assetTypes.key, "alternate_gateway"));
  await run({
    action: "setTypeKitRole",
    typeId: type.id,
    kitRole: "gateway",
    reason: "Gateway catalogue mapping",
  });
  const parent = await unit("alternate_gateway"),
    child = await unit("battery_pack");
  await run({ action: "attach", tag: child, parentTag: parent });
  await expect(
    run({
      action: "setTypeKitRole",
      typeId: type.id,
      kitRole: "none",
      reason: "Remove role",
    }),
  ).rejects.toThrow("Detach");
  await run({ action: "detach", tag: child });
  await allocate(parent);
  await expect(
    run({
      action: "setTypeKitRole",
      typeId: type.id,
      kitRole: "none",
      reason: "Remove role",
    }),
  ).rejects.toThrow("return active");
  await run({ action: "return", tags: [parent] });
  await run({
    action: "setTypeKitRole",
    typeId: type.id,
    kitRole: "none",
    reason: "Gateway retired from kit work",
  });
  expect(
    (await store.db.select().from(s.events)).filter(
      (event) => event.kind === "type_kit_role_changed" && event.payload.typeId === type.id,
    ),
  ).toHaveLength(2);
  await expect(
    run(
      {
        action: "setTypeKitRole",
        typeId: type.id,
        kitRole: "child",
        reason: "Unauthorized role change",
      },
      researcher,
    ),
  ).rejects.toThrow();
});
it("does not report telemetry kit drift for attached accessories", async () => {
  const parent = await unit();
  await unit("battery_pack", parent);
  await store.db
    .update(s.assets)
    .set({ attachmentsObservedAt: new Date(), observedAttachedSerials: [] })
    .where(eq(s.assets.id, (await asset(parent)).id));
  expect(
    (await readRegister(store.db)).assets.find((row) => row.assetTag === parent)?.attention,
  ).not.toContain("Kit drift");
});
async function submittedKit() {
  const state = emptyProposalDraft("ambyte");
  const year = new Date().getUTCFullYear() + 1;
  Object.assign(state.answers, {
    title: "Field kit",
    aim: "Compare plots",
    setting: "field",
    collectOn: `${year}-03-01`,
    returnBy: `${year}-03-08`,
  });
  Object.assign(state.answers.sites[0], {
    name: "North",
    place: "Field site",
    plots: "4",
    continuousPlots: "4",
    mainsNearby: false,
    internet: "none",
    mobile: "good",
    exposed: true,
    shaded: false,
  });
  state.suggestionFingerprint = (await previewProposal(store.db, researcher, state)).fingerprint;
  const draft = await saveProposalDraft(store.db, researcher, {
    id: randomUUID(),
    version: null,
    state,
  });
  await submitProposal(store.db, researcher, draft);
  return readProposal(store.db, researcher, draft.id);
}
async function approvedKit() {
  const detail = await submittedKit();
  const requests = [];
  await store.db
    .update(s.proposalSites)
    .set({ locationId: field })
    .where(eq(s.proposalSites.id, detail.sites[0].id));
  for (const line of detail.lines) {
    let requestId: string | null = null;
    if (line.itemKind === "asset_type" && line.countRole !== "ambit") {
      const [request] = await store.db
        .insert(s.requests)
        .values({
          proposalId: detail.proposal.id,
          requesterPersonId: detail.proposal.requesterPersonId ?? holder,
          typeId: line.typeId ?? "",
          quantity: line.requestedQuantity,
          locationId: field,
          startsAt: new Date(),
          endsAt: new Date(future()),
          status: "approved",
        })
        .returning();
      requests.push(request);
      requestId = request.id;
    }
    await store.db
      .update(s.proposalLines)
      .set({ approvedQuantity: line.requestedQuantity, requestId })
      .where(eq(s.proposalLines.id, line.id));
  }
  await store.db
    .update(s.proposals)
    .set({ status: "approved" })
    .where(eq(s.proposals.id, detail.proposal.id));
  const root = requests.find(
    (row) => row.typeId === detail.lines.find((line) => line.countRole === "ambyte")?.typeId,
  );
  if (!root) throw new Error("Gateway request fixture missing");
  return { ...detail, requests, root };
}
it("fulfils an included accessory's own same-site request exactly to its remaining quantity", async () => {
  const proposal = await approvedKit();
  const parent = await unit();
  const batteries = [
    await unit("battery_pack", parent),
    await unit("battery_pack", parent),
    await unit("battery_pack", parent),
  ];
  const input = {
    action: "allocate" as const,
    tags: [parent],
    personId: proposal.root.requesterPersonId,
    locationId: field,
    requestId: proposal.root.id,
  };
  await expect(run(input)).rejects.toThrow("remaining quantity");
  expect(await active(parent)).toBeUndefined();
  await run({ ...input, excludeTags: [batteries[2]] });
  const batteryTypeId = (await asset(batteries[0])).typeId;
  const batteryRequest = proposal.requests.find((row) => row.typeId === batteryTypeId);
  for (const tag of batteries.slice(0, 2))
    expect((await active(tag)).requestId).toBe(batteryRequest?.id);
  expect((await active(parent)).requestId).toBe(proposal.root.id);
  expect(
    (
      await store.db
        .select()
        .from(s.requests)
        .where(eq(s.requests.id, batteryRequest?.id ?? ""))
    )[0].status,
  ).toBe("fulfilled");
});
it.each(["wrong site", "wrong proposal", "fulfilled", "cancelled"])(
  "refuses an included accessory with a %s request",
  async (mode) => {
    const proposal = await approvedKit();
    const parent = await unit(),
      child = await unit("router_4g", parent);
    const line = proposal.lines.find((row) => row.itemName === "4G router");
    if (!line) throw new Error("Router fixture missing");
    const [current] = await store.db
      .select()
      .from(s.proposalLines)
      .where(eq(s.proposalLines.id, line.id));
    if (mode === "wrong site") {
      const [site] = await store.db
        .insert(s.proposalSites)
        .values({
          ...proposal.sites[0],
          id: randomUUID(),
          key: "south",
          name: "South",
        })
        .returning();
      await store.db
        .update(s.proposalLines)
        .set({ siteId: site.id })
        .where(eq(s.proposalLines.id, line.id));
    } else if (mode === "wrong proposal") {
      const other = await submittedKit();
      await store.db
        .update(s.requests)
        .set({ proposalId: other.proposal.id })
        .where(eq(s.requests.id, current.requestId ?? ""));
    } else
      await store.db
        .update(s.requests)
        .set({ status: mode === "fulfilled" ? "fulfilled" : "cancelled" })
        .where(eq(s.requests.id, current.requestId ?? ""));
    await expect(
      run({
        action: "allocate",
        tags: [parent],
        personId: proposal.root.requesterPersonId,
        locationId: field,
        requestId: proposal.root.id,
      }),
    ).rejects.toThrow("matching open accessory request");
    expect(await active(parent)).toBeUndefined();
    expect(await active(child)).toBeUndefined();
  },
);
it.each(["rule_2", "rule_9"])("rejects aggregated Ambit and root roles from %s", async (key) => {
  await store.db.update(s.kitRules).set({ assetTypeKey: "ambit" }).where(eq(s.kitRules.key, key));
  await expect(submittedKit()).rejects.toThrow("combine kit-only Ambits");
});

it("converts named accessory reservations when a gateway reservation checks out with children by default", async () => {
  const proposal = await approvedKit();
  const parent = await unit(),
    child = await unit("router_4g", parent);
  const childType = (await asset(child)).typeId;
  const request = proposal.requests.find((row) => row.typeId === childType);
  if (!request) throw new Error("Accessory request fixture missing");
  const startsAt = new Date(Date.now() + 86400000);
  const reservations = [];
  for (const [tag, record] of [
    [parent, proposal.root],
    [child, request],
  ] as const) {
    const [row] = await store.db
      .insert(s.allocations)
      .values({
        assetId: (await asset(tag)).id,
        personId: record.requesterPersonId,
        locationId: field,
        startsAt,
        expectedEndAt: proposal.root.endsAt,
        status: "planned",
        requestId: record.id,
        createdBy: admin.id,
      })
      .returning();
    reservations.push(row);
  }
  await executeRequest(store.db, admin, {
    action: "checkoutReservation",
    id: reservations[0].id,
  });
  expect((await active(parent)).id).toBe(reservations[0].id);
  expect(await active(child)).toMatchObject({
    id: reservations[1].id,
    requestId: request.id,
    personId: request.requesterPersonId,
    locationId: field,
  });
});
it("changing an ordinary type to kit-child leaves its already checked-out custody untouched", async () => {
  await run({
    action: "createType",
    key: "case",
    name: "Instrument case",
    labelPrefix: "CASE",
  });
  const child = await unit("case");
  await allocate(child);
  const before = await active(child);
  await run({
    action: "setTypeKitRole",
    typeId: (await asset(child)).typeId,
    kitRole: "child",
    reason: "Track this case in kits",
  });
  expect(await active(child)).toEqual(before);
});
