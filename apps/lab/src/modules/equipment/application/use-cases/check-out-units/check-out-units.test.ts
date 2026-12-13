import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { executeWorkflow } from "../../services/register-workflow.server.ts";
import { executeRequest } from "../../services/request-commands.server.ts";
import { bootstrapTypes } from "../bootstrap-instrument-types/bootstrap-instrument-types.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const actor = { id: "panel-operator", role: "user" };
let personId: string;
let locationId: string;
let sequence = 0;
const run = (input: Parameters<typeof executeWorkflow>[2]) =>
  executeWorkflow(store.db, actor, input);
const asset = async (tag: string) =>
  (await store.db.select().from(s.assets).where(eq(s.assets.assetTag, tag)))[0];
const events = async (tag: string) =>
  store.db
    .select()
    .from(s.events)
    .where(eq(s.events.assetId, (await asset(tag)).id));
beforeAll(async () => {
  store = await testDatabase(5, true);
  await bootstrapTypes(store.db);
  await store.db.insert(s.user).values({
    id: actor.id,
    name: "Measuring operator",
    email: "panels@example.invalid",
  });
  const [person] = await store.db.insert(s.people).values({ name: "Borrower" }).returning();
  const [place] = await store.db
    .insert(s.locations)
    .values({ name: "Field", address: "Field", kind: "field_site" })
    .returning();
  personId = person.id;
  locationId = place.id;
});
afterAll(async () => {
  await store?.dispose();
});
async function kit(count = 3) {
  const gateway = (
    await run({
      action: "register",
      assets: [
        {
          typeKey: "ambyte",
          serialNumber: `20:6E:F1:98:00:${(++sequence).toString(16).padStart(2, "0")}`,
        },
      ],
    })
  ).tags[0];
  const panels: string[] = [];
  for (let n = 0; n < count; n++) {
    const panel = (
      await run({
        action: "register",
        assets: [
          {
            typeKey: "solar_panel",
            serialNumber: `panel-${sequence}-${n}`,
            parentTag: gateway,
          },
        ],
      })
    ).tags[0];
    panels.push(panel);
  }
  return { gateway, panels };
}
function checkout(tag: string) {
  return { action: "allocate" as const, tags: [tag], personId, locationId };
}

it("records each measurement's actor and time, excludes reversed panels and warns about unchecked ones", async () => {
  const {
    gateway,
    panels: [correct, reversed, unchecked],
  } = await kit();
  const before = new Date();
  const result = await run({
    ...checkout(gateway),
    panelChecks: [
      { tag: correct, polarity: "correct" },
      { tag: reversed, polarity: "reversed" },
    ],
  });
  expect(result.tags.sort()).toEqual([gateway, correct, unchecked].sort());
  expect(result.warnings).toHaveLength(2);
  expect(result.warnings?.join(" ")).toContain(`${unchecked}: no connector polarity check`);
  expect(await asset(reversed)).toMatchObject({
    status: "maintenance",
    previousStatus: "available",
  });
  expect(
    await store.db
      .select()
      .from(s.allocations)
      .where(eq(s.allocations.assetId, (await asset(reversed)).id)),
  ).toHaveLength(0);
  for (const [tag, polarity] of [
    [correct, "correct"],
    [reversed, "reversed"],
  ]) {
    const measured = (await events(tag)).find((event) => event.kind === "panel_polarity_checked");
    expect(measured).toMatchObject({
      actor: actor.id,
      payload: { polarity, checkoutTags: [gateway] },
    });
    expect(measured?.ts.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(measured?.ts.getTime()).toBeLessThanOrEqual(Date.now());
  }
  const measured = (await events(correct)).find((event) => event.kind === "panel_polarity_checked");
  expect(
    (await events(correct)).find((event) => event.kind === "allocated")?.payload
      .panelPolarityEventId,
  ).toBe(measured?.id);
  expect(
    (await events(reversed)).find((event) => event.kind === "status_changed")?.payload.reason,
  ).toBe("Solar panel connector polarity is reversed");
});

it("requires a fresh measurement for each loan without blocking unchecked checkout", async () => {
  const {
    gateway,
    panels: [panel],
  } = await kit(1);
  await run({
    ...checkout(gateway),
    panelChecks: [{ tag: panel, polarity: "correct" }],
  });
  await run({ action: "return", tags: [gateway], locationId });
  const result = await run(checkout(gateway));
  expect(result.tags).toContain(panel);
  expect(result.warnings).toEqual([
    `${panel}: no connector polarity check recorded for this checkout.`,
  ]);
  const history = await events(panel);
  expect(history.filter((event) => event.kind === "panel_polarity_checked")).toHaveLength(1);
  expect(history.filter((event) => event.kind === "panel_polarity_unchecked")).toHaveLength(1);
});

it.each(["duplicate", "unselected", "nonpanel", "excluded"])(
  "rejects %s measurements atomically",
  async (kind) => {
    const {
      gateway,
      panels: [panel],
    } = await kit(1);
    const check = {
      tag: kind === "unselected" ? "SOL-NOT-SELECTED" : kind === "nonpanel" ? gateway : panel,
      polarity: "reversed" as const,
    };
    await expect(
      run({
        ...checkout(gateway),
        excludeTags: kind === "excluded" ? [panel] : [],
        panelChecks: kind === "duplicate" ? [check, check] : [check],
      }),
    ).rejects.toThrow("Panel checks must name each selected solar panel at most once");
    expect((await asset(panel)).status).toBe("available");
    expect(
      (await events(panel)).filter((event) => event.kind.startsWith("panel_polarity")),
    ).toHaveLength(0);
    expect(
      await store.db
        .select()
        .from(s.allocations)
        .where(eq(s.allocations.assetId, (await asset(gateway)).id)),
    ).toHaveLength(0);
  },
);

it("rolls maintenance and measurements back when the checkout fails", async () => {
  const {
    gateway,
    panels: [panel],
  } = await kit(1);
  await expect(
    run({
      ...checkout(gateway),
      personId: "00000000-0000-4000-8000-000000000099",
      panelChecks: [{ tag: panel, polarity: "reversed" }],
    }),
  ).rejects.toThrow();
  expect((await asset(panel)).status).toBe("available");
  expect(
    (await events(panel)).filter((event) => event.kind.startsWith("panel_polarity")),
  ).toHaveLength(0);
});

it("checks panels during reservation conversion and preserves the saved return time", async () => {
  const {
    gateway,
    panels: [panel],
  } = await kit(1);
  const end = new Date(Date.now() + 7 * 86400000);
  const [reservation] = await store.db
    .insert(s.allocations)
    .values({
      assetId: (await asset(gateway)).id,
      personId,
      locationId,
      startsAt: new Date(Date.now() + 86400000),
      expectedEndAt: end,
      status: "planned",
      createdBy: actor.id,
    })
    .returning();
  const result = await run({
    ...checkout(gateway),
    reservationId: reservation.id,
    panelChecks: [{ tag: panel, polarity: "correct" }],
  });
  expect(result.warnings).toBeUndefined();
  const [converted] = await store.db
    .select()
    .from(s.allocations)
    .where(eq(s.allocations.id, reservation.id));
  expect(converted.status).toBe("active");
  expect(converted.expectedEndAt).toEqual(end);
  expect(
    (await events(panel)).find((event) => event.kind === "panel_polarity_checked")?.actor,
  ).toBe(actor.id);
});

it("returns a warning from the native reservation command when no checks are supplied", async () => {
  const {
    gateway,
    panels: [panel],
  } = await kit(1);
  const [reservation] = await store.db
    .insert(s.allocations)
    .values({
      assetId: (await asset(gateway)).id,
      personId,
      locationId,
      startsAt: new Date(Date.now() - 1000),
      status: "planned",
      createdBy: actor.id,
    })
    .returning();
  const result = await executeRequest(store.db, actor, {
    action: "checkoutReservation",
    id: reservation.id,
  });
  expect("warnings" in result && result.warnings).toEqual([
    `${panel}: no connector polarity check recorded for this checkout.`,
  ]);
  expect(
    await store.db
      .select()
      .from(s.allocations)
      .where(
        and(eq(s.allocations.assetId, (await asset(panel)).id), eq(s.allocations.status, "active")),
      ),
  ).toHaveLength(1);
});

it("rejects excluding every requested root instead of checking out only its kit children", async () => {
  const {
    gateway,
    panels: [panel],
  } = await kit(1);
  const [request] = await store.db
    .insert(s.requests)
    .values({
      requesterPersonId: personId,
      typeId: (await asset(gateway)).typeId,
      quantity: 1,
      locationId,
      startsAt: new Date(Date.now() - 1000),
      endsAt: new Date(Date.now() + 86400000),
      status: "approved",
    })
    .returning();
  await expect(
    run({
      ...checkout(gateway),
      requestId: request.id,
      excludeTags: [gateway],
    }),
  ).rejects.toThrow("Select at least one requested root");
  expect((await asset(panel)).status).toBe("available");
  expect(
    await store.db.select().from(s.allocations).where(eq(s.allocations.requestId, request.id)),
  ).toHaveLength(0);
});

it("warns when a reversed reserved panel stays planned without creating custody or fulfilling its request", async () => {
  const {
    panels: [panel],
  } = await kit(1);
  const unit = await asset(panel);
  const [request] = await store.db
    .insert(s.requests)
    .values({
      requesterPersonId: personId,
      typeId: unit.typeId,
      quantity: 1,
      locationId,
      startsAt: new Date(Date.now() - 1000),
      endsAt: new Date(Date.now() + 86400000),
      status: "approved",
    })
    .returning();
  const [reservation] = await store.db
    .insert(s.allocations)
    .values({
      assetId: unit.id,
      personId,
      locationId,
      startsAt: new Date(Date.now() + 1000),
      expectedEndAt: request.endsAt,
      status: "planned",
      requestId: request.id,
      createdBy: actor.id,
    })
    .returning();
  const result = await run({
    ...checkout(panel),
    reservationId: reservation.id,
    panelChecks: [{ tag: panel, polarity: "reversed" }],
  });
  expect(result.tags).toEqual([]);
  expect(result.warnings?.join(" ")).toContain("reservation is still planned; cancel or reassign");
  expect((await asset(panel)).status).toBe("maintenance");
  expect(
    (await store.db.select().from(s.allocations).where(eq(s.allocations.id, reservation.id)))[0]
      .status,
  ).toBe("planned");
  expect(
    (await store.db.select().from(s.requests).where(eq(s.requests.id, request.id)))[0].status,
  ).toBe("approved");
  expect(
    await store.db
      .select()
      .from(s.allocations)
      .where(and(eq(s.allocations.assetId, unit.id), eq(s.allocations.status, "active"))),
  ).toHaveLength(0);
});

it.each(["attach", "register"])(
  "audits and warns about unchecked inherited panel custody through %s",
  async (mode) => {
    const {
      gateway,
      panels: [panel],
    } = await kit(1);
    await run({ action: "detach", tag: panel });
    await run({ ...checkout(gateway), includeChildren: false });
    const result =
      mode === "attach"
        ? await run({ action: "attach", tag: panel, parentTag: gateway })
        : await run({
            action: "register",
            assets: [
              {
                typeKey: "solar_panel",
                serialNumber: `inherited-${sequence}`,
                parentTag: gateway,
              },
            ],
          });
    const tag = mode === "attach" ? panel : result.tags[0];
    expect(result.warnings).toEqual([
      `${tag}: no connector polarity check recorded for this inherited checkout.`,
    ]);
    const history = await events(tag);
    const unchecked = history.find((event) => event.kind === "panel_polarity_unchecked");
    expect(unchecked).toMatchObject({
      actor: actor.id,
      payload: { polarity: "unchecked" },
    });
    const [custody] = await store.db
      .select()
      .from(s.allocations)
      .where(
        and(eq(s.allocations.assetId, (await asset(tag)).id), eq(s.allocations.status, "active")),
      );
    expect(unchecked?.payload.allocationId).toBe(custody.id);
    expect(history.find((event) => event.kind === "allocated")?.payload.panelPolarityEventId).toBe(
      unchecked?.id,
    );
  },
);
