import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import type { KitAdministrationInput } from "../../core/models/kit-administration.ts";
import { defaultKitParameters } from "../../core/models/kit-rule.ts";
import { emptyProposalDraft } from "../../core/rules/proposal-answers.ts";
import { bootstrapTypes } from "../use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { bootstrapKitRules } from "../use-cases/bootstrap-kit-rules/bootstrap-kit-rules.server.ts";
import { previewProposal } from "../use-cases/preview-proposal/preview-proposal.server.ts";
import { readKitAdministration } from "../use-cases/read-kit-administration/read-kit-administration.server.ts";
import { readKitMappingNotices } from "../use-cases/read-kit-mapping-notices/read-kit-mapping-notices.server.ts";
import { readProposal } from "../use-cases/read-proposal/read-proposal.server.ts";
import { saveProposalDraft } from "../use-cases/save-proposal-draft/save-proposal-draft.server.ts";
import { submitProposal } from "../use-cases/submit-proposal/submit-proposal.server.ts";
import { changeKitAdministration } from "./kit-administration.server.ts";
import { executeWorkflow } from "./register-workflow.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>, personId: string, locationId: string;
const admin = { id: "kit-rule-admin", role: "admin" },
  member = { id: "kit-rule-member", role: "user" };
type RuleInput = Extract<KitAdministrationInput, { action: "rule" }>;
async function state() {
  return readKitAdministration(store.db, admin);
}
async function ruleInput(key: string, patch: Partial<RuleInput> = {}): Promise<RuleInput> {
  const current = await state(),
    row = current.rules.find((rule) => rule.key === key);
  if (!row) throw new Error("Missing fixture rule");
  return {
    action: "rule",
    revision: current.revision,
    create: false,
    key,
    order: row.order,
    settings: row.settings,
    condition: row.condition,
    requiresContinuous: row.requiresContinuous,
    itemKind: row.itemKind,
    itemKey: row.assetTypeKey ?? row.consumableKey,
    basis: row.basis,
    quantity: row.quantity,
    reason: row.reason,
    active: row.active,
    changeReason: "Fixture administrator decision",
    ...patch,
  };
}
async function edit(key: string, patch: Partial<RuleInput> = {}) {
  return changeKitAdministration(store.db, admin, await ruleInput(key, patch));
}
async function type(key: string, kitRole: "none" | "child" | "gateway" = "none") {
  const [row] = await store.db
    .insert(s.assetTypes)
    .values({
      key,
      name: key,
      labelPrefix: randomUUID().slice(0, 7).toUpperCase(),
      kitRole,
    })
    .returning();
  return row;
}
async function unit(typeKey: string, parentTag = "") {
  return (
    await executeWorkflow(store.db, admin, {
      action: "register",
      assets: [
        {
          typeKey,
          serialNumber: ["ambit", "ambyte"].includes(typeKey)
            ? `24:6E:F1:${randomUUID().slice(0, 6).match(/../g)?.join(":")}`
            : randomUUID(),
          homeLocationId: locationId,
          parentTag,
        },
      ],
    })
  ).tags[0];
}
beforeEach(async () => {
  store = await testDatabase(5, true);
  await bootstrapTypes(store.db);
  await bootstrapKitRules(store.db);
  await store.db.insert(s.user).values(
    [admin, member].map((actor) => ({
      ...actor,
      name: actor.id,
      email: `${actor.id}@example.invalid`,
      emailVerified: true,
      accessStatus: "approved",
    })),
  );
  const [person] = await store.db
    .insert(s.people)
    .values({ name: "Borrower", userId: member.id })
    .returning();
  personId = person.id;
  const [place] = await store.db
    .insert(s.locations)
    .values({ name: "Store", address: "Institute", kind: "storage" })
    .returning();
  locationId = place.id;
});
afterEach(async () => store?.dispose());
it("authenticates administration reads and writes using current database authority", async () => {
  const current = await state();
  expect(current.rules).toHaveLength(15);
  await expect(readKitAdministration(store.db, member)).rejects.toThrow();
  await expect(readKitAdministration(store.db, { ...member, role: "admin" })).rejects.toThrow();
  const input = await ruleInput("rule_3", {
    reason: "One handheld per person",
  });
  await store.db.update(s.user).set({ role: "user" }).where(eq(s.user.id, admin.id));
  await expect(changeKitAdministration(store.db, admin, input)).rejects.toThrow();
  expect(
    (await store.db.select().from(s.kitRules).where(eq(s.kitRules.key, "rule_3")))[0].reason,
  ).not.toBe(input.reason);
});
it("audits parameters and rejects stale windows and invalid bounds", async () => {
  const before = await state();
  const values = Object.fromEntries(before.parameters.map((row) => [row.key, row.value]));
  const input = {
    action: "parameters" as const,
    revision: before.revision,
    values: {
      ambitsPerAmbyte: 2,
      batteryDays: 8,
      spareAfterDays: 31,
      mainsDistanceMetres: 25,
      routerBatteryQuantity: 2,
    },
    changeReason: "Measured kit capacity",
  };
  await changeKitAdministration(store.db, admin, {
    ...input,
    values: defaultKitParameters,
    changeReason: "",
  });
  await expect(
    changeKitAdministration(store.db, admin, {
      ...input,
      values: { ...input.values, ambitsPerAmbyte: 0 },
    }),
  ).rejects.toThrow();
  await changeKitAdministration(store.db, admin, input);
  const events = (await store.db.select().from(s.events)).filter(
    (event) => event.actor === admin.id && event.kind === "kit_parameter_changed",
  );
  expect(events).toHaveLength(5);
  expect(events.find((event) => event.payload.key === "ambitsPerAmbyte")?.payload).toMatchObject({
    before: { value: values.ambitsPerAmbyte },
    after: { value: 2 },
    reason: "Measured kit capacity",
  });
  await expect(changeKitAdministration(store.db, admin, input)).rejects.toThrow("another window");
});
it("keeps counting roles and default continuous guards fixed, while custom guards remain editable and audited", async () => {
  const input = await ruleInput("rule_6");
  const forged = { ...input, countRole: "ambyte" };
  await expect(changeKitAdministration(store.db, admin, forged)).rejects.toThrow();
  await expect(edit("rule_6", { requiresContinuous: false })).rejects.toThrow("fixed");
  await changeKitAdministration(store.db, admin, {
    ...(await ruleInput("rule_3")),
    create: true,
    key: "custom_network",
    requiresContinuous: true,
    condition: "always",
    itemKey: "multispeq",
    reason: "Additional handheld",
    mappingConfirmed: true,
  });
  await edit("custom_network", { requiresContinuous: false });
  const current = await state();
  expect(current.rules.find((row) => row.key === "custom_network")).toMatchObject({
    countRole: "none",
    requiresContinuous: false,
  });
  const events = (await store.db.select().from(s.events)).filter(
    (event) => event.actor === admin.id && event.kind === "kit_rule_changed",
  );
  expect(events.at(-1)?.payload).toMatchObject({
    before: { requiresContinuous: true },
    after: { requiresContinuous: false, countRole: "none" },
  });
});
it("requires mapping confirmation and sets the gateway role without changing old types or custody", async () => {
  const target = await type("mapped_gateway");
  await expect(edit("rule_2", { itemKey: target.key })).rejects.toThrow("Confirm");
  await edit("rule_2", { itemKey: target.key, mappingConfirmed: true });
  const current = await state();
  expect(current.types.find((row) => row.id === target.id)?.kitRole).toBe("gateway");
  expect(current.types.find((row) => row.key === "ambyte")?.kitRole).toBe("gateway");
  expect(current.rules.find((row) => row.key === "rule_2")).toMatchObject({
    assetTypeKey: target.key,
    countRole: "ambyte",
  });
  expect(
    (await store.db.select().from(s.events)).some(
      (event) =>
        event.kind === "type_kit_role_changed" &&
        event.actor === admin.id &&
        event.payload.typeId === target.id,
    ),
  ).toBe(true);
  const child = await type("existing_child", "child");
  await expect(edit("rule_2", { itemKey: child.key, mappingConfirmed: true })).rejects.toThrow(
    "kit-child",
  );
});
it.each(["rule_1", "rule_5", "rule_6", "rule_7", "rule_9", "rule_10", "rule_12", "rule_14"])(
  "maps %s to a kit-child type using guarded role changes",
  async (key) => {
    const target = await type(`child_${key}`);
    await edit(key, { itemKey: target.key, mappingConfirmed: true });
    expect((await state()).types.find((row) => row.id === target.id)?.kitRole).toBe("child");
  },
);
it("refuses gateway conversion with children or active custody, and preserves existing allocations when assigning an idle role", async () => {
  const target = await type("busy_gateway", "gateway"),
    tag = await unit(target.key),
    child = await unit("battery_pack", tag);
  await expect(edit("rule_6", { itemKey: target.key, mappingConfirmed: true })).rejects.toThrow(
    "Detach all children",
  );
  await executeWorkflow(store.db, admin, { action: "detach", tag: child });
  await executeWorkflow(store.db, admin, {
    action: "allocate",
    tags: [tag],
    personId,
    locationId,
    expectedEndAt: new Date(Date.now() + 86400000).toISOString(),
  });
  await expect(edit("rule_6", { itemKey: target.key, mappingConfirmed: true })).rejects.toThrow(
    "active kit custody",
  );
  await executeWorkflow(store.db, admin, { action: "return", tags: [tag] });
  const allocations = await store.db.select().from(s.allocations);
  await edit("rule_6", { itemKey: target.key, mappingConfirmed: true });
  expect(await store.db.select().from(s.allocations)).toEqual(allocations);
  expect((await state()).types.find((row) => row.id === target.id)?.kitRole).toBe("child");
  const activeNone = await type("active_standalone");
  const loose = await unit(activeNone.key);
  await executeWorkflow(store.db, admin, {
    action: "allocate",
    tags: [loose],
    personId,
    locationId,
  });
  const before = await store.db.select().from(s.allocations);
  await edit("rule_7", { itemKey: activeNone.key, mappingConfirmed: true });
  expect(await store.db.select().from(s.allocations)).toEqual(before);
});
it.each(["none", "child", "gateway"] as const)(
  "leaves physical role %s unchanged for standalone and custom rules",
  async (role) => {
    const target = await type(`standalone_${role}`, role);
    await edit("rule_3", { itemKey: target.key, mappingConfirmed: true });
    await changeKitAdministration(store.db, admin, {
      ...(await ruleInput("rule_3")),
      create: true,
      key: `custom_${role}`,
      mappingConfirmed: true,
    });
    expect((await state()).types.find((row) => row.id === target.id)?.kitRole).toBe(role);
    expect(
      (await store.db.select().from(s.events)).filter(
        (event) => event.kind === "type_kit_role_changed" && event.payload.typeId === target.id,
      ),
    ).toHaveLength(0);
  },
);
it("rolls back a mapping's role and audit if the rule update fails", async () => {
  const target = await type("rollback_target");
  const before = (await store.db.select().from(s.events)).length;
  await store.inspect.unsafe(
    `CREATE FUNCTION reject_rule_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'induced rule failure'; END $$`,
  );
  await store.inspect.unsafe(
    `CREATE TRIGGER reject_rule_update BEFORE UPDATE ON kit_rules FOR EACH ROW EXECUTE FUNCTION reject_rule_update()`,
  );
  await expect(edit("rule_6", { itemKey: target.key, mappingConfirmed: true })).rejects.toThrow();
  expect((await state()).types.find((row) => row.id === target.id)?.kitRole).toBe("none");
  expect((await store.db.select().from(s.events)).length).toBe(before);
});
it("rejects circular count dependencies, combined kit-only/root mappings, stale mapping effects and excess rules", async () => {
  await expect(edit("rule_2", { basis: "per_ambyte" })).rejects.toThrow("cannot depend");
  await expect(edit("rule_9", { itemKey: "ambit", mappingConfirmed: true })).rejects.toThrow(
    "separate types",
  );
  await expect(edit("rule_2", { itemKey: "ambit", mappingConfirmed: true })).rejects.toThrow(
    /rule_1.*[Rr]emap or disable/,
  );
  const target = await type("changed_target");
  const input = await ruleInput("rule_6", {
    itemKey: target.key,
    mappingConfirmed: true,
  });
  await executeWorkflow(store.db, admin, {
    action: "setTypeKitRole",
    typeId: target.id,
    kitRole: "child",
    reason: "Separate administrator choice",
  });
  await expect(changeKitAdministration(store.db, admin, input)).rejects.toThrow("another window");
  await store.db.insert(s.kitRules).values(
    Array.from({ length: 85 }, (_, n): typeof s.kitRules.$inferInsert => ({
      key: `custom_limit_${n}`,
      order: 100 + n,
      settings: ["field"],
      condition: "always",
      countRole: "none",
      requiresContinuous: false,
      itemKind: "flag",
      basis: "per_site",
      quantity: 1,
      reason: "Flag for the team",
      active: false,
    })),
  );
  await expect(
    changeKitAdministration(store.db, admin, {
      ...(await ruleInput("rule_15")),
      create: true,
      key: "custom_over_limit",
    }),
  ).rejects.toThrow("100");
});
it("edits consumables without creating units and protects active rules from deactivation", async () => {
  let current = await state();
  await changeKitAdministration(store.db, admin, {
    action: "consumable",
    revision: current.revision,
    create: true,
    key: "field_tape",
    name: "Field tape",
    active: true,
    changeReason: "Add handover supply",
  });
  expect(await store.db.select().from(s.assets)).toHaveLength(0);
  current = await state();
  await changeKitAdministration(store.db, admin, {
    action: "consumable",
    revision: current.revision,
    create: false,
    key: "field_tape",
    name: "Field tape roll",
    active: false,
    changeReason: "No longer supplied",
  });
  current = await state();
  await expect(
    changeKitAdministration(store.db, admin, {
      action: "consumable",
      revision: current.revision,
      create: false,
      key: "mounting_pole_set",
      name: "Mounting pole and stake set",
      active: false,
      changeReason: "Pause supply",
    }),
  ).rejects.toThrow("active rules");
  expect(
    (await store.db.select().from(s.events)).filter((event) => event.kind === "consumable_changed"),
  ).toHaveLength(2);
});
it("changes future suggestions while keeping submitted snapshots and fixed roles", async () => {
  const draft = emptyProposalDraft("ambyte"),
    year = new Date().getUTCFullYear() + 2;
  Object.assign(draft.answers, {
    title: "Snapshot trial",
    aim: "Compare treatments",
    setting: "lab",
    collectOn: `${year}-03-01`,
    returnBy: `${year}-03-10`,
  });
  Object.assign(draft.answers.sites[0], {
    name: "Bench",
    place: "Institute",
    plots: "4",
    continuousPlots: "4",
  });
  const preview = await previewProposal(store.db, member, draft);
  draft.suggestionFingerprint = preview.fingerprint;
  const saved = await saveProposalDraft(store.db, member, {
    id: randomUUID(),
    version: null,
    state: draft,
  });
  await submitProposal(store.db, member, saved);
  const before = await readProposal(store.db, member, saved.id);
  await edit("rule_1", { quantity: 2, reason: "Two sensors per plot" });
  const after = await readProposal(store.db, member, saved.id);
  expect(after.lines).toEqual(before.lines);
  expect(after.proposal.suggestionParameters).toEqual(before.proposal.suggestionParameters);
  const next = await previewProposal(store.db, member, draft);
  expect(next.fingerprint).not.toBe(preview.fingerprint);
  expect(next.lines.find((line) => line.itemKey === "ambit")?.quantity).toBe(8);
});
it("resolves a real bootstrap prefix collision through explicit mapping and preserves it on bootstrap rerun", async () => {
  const collision = await testDatabase(5, true);
  try {
    await collision.db.insert(s.user).values({
      ...admin,
      name: admin.id,
      email: "collision-admin@example.invalid",
      emailVerified: true,
      accessStatus: "approved",
    });
    const [battery] = await collision.db
      .insert(s.assetTypes)
      .values({
        key: "battery",
        name: "Legacy battery",
        labelPrefix: "BAT",
        nextTag: 92,
      })
      .returning();
    await bootstrapTypes(collision.db);
    await bootstrapKitRules(collision.db);
    expect((await readKitMappingNotices(collision.db)).map((row) => row.key)).toEqual([
      "rule_6",
      "rule_10",
    ]);
    for (const key of ["rule_6", "rule_10"]) {
      const current = await readKitAdministration(collision.db, admin),
        row = current.rules.find((row) => row.key === key);
      if (!row) throw new Error("Missing collision rule");
      await changeKitAdministration(collision.db, admin, {
        action: "rule",
        revision: current.revision,
        create: false,
        key,
        order: row.order,
        settings: row.settings,
        condition: row.condition,
        requiresContinuous: row.requiresContinuous,
        itemKind: "asset_type",
        itemKey: "battery",
        basis: row.basis,
        quantity: row.quantity,
        reason: row.reason,
        active: true,
        changeReason: "Use the existing battery catalogue",
        mappingConfirmed: true,
      });
    }
    expect(await readKitMappingNotices(collision.db)).toEqual([]);
    await bootstrapTypes(collision.db);
    await bootstrapKitRules(collision.db);
    expect(await readKitMappingNotices(collision.db)).toEqual([]);
    expect(
      (await collision.db.select().from(s.assetTypes).where(eq(s.assetTypes.id, battery.id)))[0],
    ).toMatchObject({
      key: "battery",
      labelPrefix: "BAT",
      nextTag: 92,
      kitRole: "child",
    });
  } finally {
    await collision.dispose();
  }
});
it.each([true, false])(
  "refuses an accessory mapping (active=%s) that contradicts an active gateway rule without partial writes",
  async (active) => {
    const before = await state();
    const events = await store.db.select().from(s.events);
    await expect(
      edit("rule_6", { itemKey: "ambyte", mappingConfirmed: true, active }),
    ).rejects.toThrow(/rule_2.*[Rr]emap or disable/);
    expect(await state()).toEqual(before);
    expect(await store.db.select().from(s.events)).toEqual(events);
  },
);
it("refuses a gateway mapping that contradicts active rule 10 even with an inconsistent existing physical role", async () => {
  await edit("rule_6", { active: false });
  // The reviewed implementation allowed this state through Types.
  await store.db
    .update(s.assetTypes)
    .set({ kitRole: "none" })
    .where(eq(s.assetTypes.key, "battery_pack"));
  const before = await state();
  const events = await store.db.select().from(s.events);
  await expect(edit("rule_2", { itemKey: "battery_pack", mappingConfirmed: true })).rejects.toThrow(
    /rule_10.*[Rr]emap or disable/,
  );
  expect(await state()).toEqual(before);
  expect(await store.db.select().from(s.events)).toEqual(events);
});
it.each([
  ["ambyte", "none", "rule_2"],
  ["ambyte", "child", "rule_2"],
  ["battery_pack", "none", "rule_6"],
  ["battery_pack", "gateway", "rule_6"],
] as const)(
  "refuses Types changing %s to %s while %s requires another role",
  async (key, role, rule) => {
    const before = await state();
    const target = before.types.find((type) => type.key === key);
    if (!target) throw new Error("Missing fixture type");
    const events = await store.db.select().from(s.events);
    await expect(
      executeWorkflow(store.db, admin, {
        action: "setTypeKitRole",
        typeId: target.id,
        kitRole: role,
        reason: "Change the physical kit role",
      }),
    ).rejects.toThrow(new RegExp(`${rule}.*[Rr]emap or disable`));
    expect(await state()).toEqual(before);
    expect(await store.db.select().from(s.events)).toEqual(events);
  },
);
it("ignores inactive requirements for mapping but refuses re-enabling their conflict", async () => {
  await edit("rule_2", { active: false });
  await edit("rule_6", { itemKey: "ambyte", mappingConfirmed: true });
  const before = await state();
  expect(before.types.find((type) => type.key === "ambyte")?.kitRole).toBe("child");
  const events = await store.db.select().from(s.events);
  await expect(edit("rule_2", { active: true })).rejects.toThrow(/rule_6.*[Rr]emap or disable/);
  expect(await state()).toEqual(before);
  expect(await store.db.select().from(s.events)).toEqual(events);
  await edit("rule_6", { itemKey: "battery_pack", mappingConfirmed: true });
  const target = (await state()).types.find((type) => type.key === "ambyte");
  if (!target) throw new Error("Missing fixture type");
  await executeWorkflow(store.db, admin, {
    action: "setTypeKitRole",
    typeId: target.id,
    kitRole: "gateway",
    reason: "Restore the idle gateway before enabling its rule",
  });
  await edit("rule_2", { active: true });
  expect((await state()).rules.find((rule) => rule.key === "rule_2")?.active).toBe(true);
});
it("requires a compatible current physical role before re-enabling an unchanged mapping", async () => {
  await edit("rule_2", { active: false });
  const target = (await state()).types.find((type) => type.key === "ambyte");
  if (!target) throw new Error("Missing fixture type");
  await executeWorkflow(store.db, admin, {
    action: "setTypeKitRole",
    typeId: target.id,
    kitRole: "none",
    reason: "Inactive rules impose no role requirement",
  });
  const before = await state();
  await expect(edit("rule_2", { active: true })).rejects.toThrow(/rule_2/);
  expect(await state()).toEqual(before);
});
it("leaves standalone and custom mappings unconstrained when Types changes their role", async () => {
  const target = await type("unconstrained_type");
  await edit("rule_3", { itemKey: target.key, mappingConfirmed: true });
  await changeKitAdministration(store.db, admin, {
    ...(await ruleInput("rule_3")),
    create: true,
    key: "custom_unconstrained",
    mappingConfirmed: true,
  });
  for (const kitRole of ["gateway", "child", "none"] as const) {
    await executeWorkflow(store.db, admin, {
      action: "setTypeKitRole",
      typeId: target.id,
      kitRole,
      reason: "Standalone rules impose no physical role",
    });
    expect((await state()).types.find((type) => type.id === target.id)?.kitRole).toBe(kitRole);
  }
});
