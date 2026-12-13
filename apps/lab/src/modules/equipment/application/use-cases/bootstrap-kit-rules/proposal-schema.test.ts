import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { defaultKitParameters, defaultKitRules } from "../../../core/models/kit-rule.ts";
import { bootstrapTypes } from "../bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { readKitMappingNotices } from "../read-kit-mapping-notices/read-kit-mapping-notices.server.ts";
import { bootstrapKitRules } from "./bootstrap-kit-rules.server.ts";

it("upgrades the previous schema with occupied custody, requests and audit history intact", async () => {
  const folder = await mkdtemp(join(tmpdir(), "equipment-proposal-migration-"));
  let store: Awaited<ReturnType<typeof testDatabase>> | undefined;
  try {
    await cp("drizzle", folder, { recursive: true });
    const journal = JSON.parse(await readFile(join(folder, "meta/_journal.json"), "utf8"));
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx < 9);
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify(journal));
    store = await testDatabase(2, false, folder);
    await store.client`insert into "user" (id,name,email) values ('proposal-upgrade','Existing researcher','existing@example.invalid')`;
    const [type] =
      await store.client`insert into asset_types (key,name,label_prefix,next_tag) values ('ambyte','Existing Ambyte','AMY',45) returning id`;
    const [person] =
      await store.client`insert into people (name,user_id) values ('Existing researcher','proposal-upgrade') returning id`;
    const [location] =
      await store.client`insert into locations (name,address,kind) values ('Existing store','Campus','storage') returning id`;
    const [asset] =
      await store.client`insert into assets (asset_tag,type_id,serial_number,status) values ('AMY-0044',${type.id},'20:6E:F1:00:00:44','allocated') returning id`;
    const [request] =
      await store.client`insert into requests (requester_person_id,type_id,quantity,location_id,starts_at,ends_at,status) values (${person.id},${type.id},1,${location.id},now(),now()+interval '7 days','fulfilled') returning id`;
    const [allocation] =
      await store.client`insert into allocations (asset_id,person_id,location_id,starts_at,expected_end_at,created_by,request_id) values (${asset.id},${person.id},${location.id},now(),now()+interval '7 days','proposal-upgrade',${request.id}) returning id`;
    const [event] =
      await store.client`insert into events (actor,kind,asset_id,payload) values ('proposal-upgrade','allocated',${asset.id},${JSON.stringify({ allocationId: allocation.id })}::jsonb) returning id`;
    const [batteryType] =
      await store.client`insert into asset_types (key,name,label_prefix,next_tag) values ('battery','Battery','BAT',92) returning id`;
    const [batteryAsset] =
      await store.client`insert into assets (asset_tag,type_id,serial_number) values ('BAT-0091',${batteryType.id},'legacy-battery-91') returning id`;
    const before =
      await store.client`select id,kind,actor,payload from events where id=${event.id}`;
    await store.client`insert into notification_settings (channel, enabled, events, encrypted_webhook) values ('slack',true,'["request_created"]'::jsonb,'existing-ciphertext'), ('discord',false,'["access_requested"]'::jsonb,null), ('email',true,'["request_approved"]'::jsonb,null)`;
    await migrate(store.db, { migrationsFolder: "./drizzle" });
    expect(
      await store.db.select().from(s.notificationSettings).orderBy(s.notificationSettings.channel),
    ).toEqual([
      expect.objectContaining({
        channel: "discord",
        enabled: false,
        events: ["access_requested", "contact_linked"],
      }),
      expect.objectContaining({
        channel: "email",
        enabled: true,
        events: ["request_approved"],
      }),
      expect.objectContaining({
        channel: "slack",
        enabled: true,
        events: ["request_created", "contact_linked"],
        encryptedWebhook: "existing-ciphertext",
      }),
    ]);

    const [upgradedRequest] = await store.db
      .select()
      .from(s.requests)
      .where(eq(s.requests.id, request.id));
    expect(upgradedRequest).toMatchObject({
      status: "fulfilled",
      proposalId: null,
      quantity: 1,
    });
    expect(
      await store.client`select id,kind,actor,payload from events where id=${event.id}`,
    ).toEqual(before);
    expect(
      (await store.db.select().from(s.allocations).where(eq(s.allocations.id, allocation.id)))[0],
    ).toMatchObject({ status: "active", requestId: request.id });
    await bootstrapTypes(store.db);
    await bootstrapKitRules(store.db);
    const [existingType] = await store.db
      .select()
      .from(s.assetTypes)
      .where(eq(s.assetTypes.id, type.id));
    expect(existingType).toMatchObject({
      name: "Existing Ambyte",
      nextTag: 45,
    });
    expect(await store.db.select().from(s.kitRules)).toHaveLength(15);
    expect(await store.db.select().from(s.proposals)).toEqual([]);
    const unmapped = await readKitMappingNotices(store.db);
    expect(unmapped.map((row) => row.key)).toEqual(["rule_6", "rule_10"]);
    expect(
      unmapped.every(
        (row) =>
          row.expectedTypeKey === "battery_pack" && row.notice?.includes("Battery (battery, BAT)"),
      ),
    ).toBe(true);
    expect(
      await store.db.select().from(s.assetTypes).where(eq(s.assetTypes.key, "battery_pack")),
    ).toEqual([]);
    expect(
      (await store.db.select().from(s.assetTypes).where(eq(s.assetTypes.id, batteryType.id)))[0],
    ).toMatchObject({
      key: "battery",
      name: "Battery",
      labelPrefix: "BAT",
      nextTag: 92,
    });
    expect(
      (await store.db.select().from(s.assets).where(eq(s.assets.id, batteryAsset.id)))[0].assetTag,
    ).toBe("BAT-0091");
    for (const { key } of unmapped) {
      const [rule] = await store.db.select().from(s.kitRules).where(eq(s.kitRules.key, key));
      expect(rule).toMatchObject({
        active: false,
        assetTypeKey: null,
        unmappedTypeKey: "battery_pack",
        countRole: "none",
      });
      await store.db
        .update(s.kitRules)
        .set({
          assetTypeKey: "battery",
          unmappedTypeKey: null,
          mappingIssue: null,
          active: true,
        })
        .where(eq(s.kitRules.key, key));
    }
    const events = await store.db.select().from(s.events);
    expect(events.filter((row) => row.kind === "type_bootstrap_conflict")).toHaveLength(1);
    expect(events.filter((row) => row.kind === "kit_rule_unmapped")).toHaveLength(2);
    for (const event of events.filter((row) => row.kind === "kit_rule_unmapped"))
      expect(event.payload.after).toMatchObject({
        active: false,
        itemKey: null,
        unmappedTypeKey: "battery_pack",
      });
    await bootstrapTypes(store.db);
    await bootstrapKitRules(store.db);
    expect(await readKitMappingNotices(store.db)).toEqual([]);
    expect(await store.db.select().from(s.events)).toHaveLength(events.length);
    expect(
      (await store.db.select().from(s.kitRules).where(eq(s.kitRules.key, "rule_6")))[0],
    ).toMatchObject({
      active: true,
      assetTypeKey: "battery",
      unmappedTypeKey: null,
      mappingIssue: null,
    });
  } finally {
    await store?.dispose();
    await rm(folder, { recursive: true, force: true });
  }
});
it("bootstraps editable defaults once and preserves administrator edits and counters", async () => {
  const store = await testDatabase();
  try {
    await bootstrapTypes(store.db);
    await bootstrapKitRules(store.db);
    expect(await store.db.select().from(s.assetTypes)).toHaveLength(8);
    expect(await store.db.select().from(s.consumables)).toHaveLength(4);
    expect(await store.db.select().from(s.kitParameters)).toHaveLength(5);
    const rules = await store.db.select().from(s.kitRules).orderBy(s.kitRules.order);
    expect(
      rules.map(
        ({
          assetTypeKey,
          consumableKey,
          unmappedTypeKey: _unmapped,
          mappingIssue: _issue,
          updatedBy: _by,
          updatedAt: _at,
          ...row
        }) => ({ ...row, itemKey: assetTypeKey ?? consumableKey }),
      ),
    ).toEqual(defaultKitRules);
    await store.db
      .update(s.kitRules)
      .set({ quantity: 2, active: false, reason: "Local capacity decision" })
      .where(eq(s.kitRules.key, "rule_14"));
    await store.db
      .update(s.kitParameters)
      .set({ value: 3 })
      .where(eq(s.kitParameters.key, "ambitsPerAmbyte"));
    await store.db
      .update(s.proposalCounters)
      .set({ nextValue: 91 })
      .where(eq(s.proposalCounters.key, "proposal"));
    const eventCount = (await store.db.select().from(s.events)).length;
    await bootstrapTypes(store.db);
    await bootstrapKitRules(store.db);
    expect(
      (await store.db.select().from(s.kitRules).where(eq(s.kitRules.key, "rule_14")))[0],
    ).toMatchObject({
      quantity: 2,
      active: false,
      reason: "Local capacity decision",
    });
    expect(
      (
        await store.db
          .select()
          .from(s.kitParameters)
          .where(eq(s.kitParameters.key, "ambitsPerAmbyte"))
      )[0].value,
    ).toBe(3);
    expect((await store.db.select().from(s.proposalCounters))[0].nextValue).toBe(91);
    expect(await store.db.select().from(s.events)).toHaveLength(eventCount);
  } finally {
    await store.dispose();
  }
});
it("enforces item kinds, per-proposal sites, override reasons and bounded quantities on the runtime role", async () => {
  const store = await testDatabase(2, true);
  try {
    await bootstrapTypes(store.db);
    await bootstrapKitRules(store.db);
    await store.db.insert(s.user).values({
      id: "schema-researcher",
      name: "Researcher",
      email: "schema@example.invalid",
    });
    const [type] = await store.db.select().from(s.assetTypes).where(eq(s.assetTypes.key, "ambyte"));
    const [proposal, other] = await store.db
      .insert(s.proposals)
      .values(
        ["P-0001", "P-0002"].map((reference) => ({
          reference,
          requesterUserId: "schema-researcher",
          title: "Trial",
          aim: "Measure",
          setting: "field" as const,
          collectOn: "2027-03-01",
          returnBy: "2027-03-31",
          measure: "continuous" as const,
          suggestionParameters: defaultKitParameters,
        })),
      )
      .returning();
    const [site] = await store.db
      .insert(s.proposalSites)
      .values({
        proposalId: proposal.id,
        key: "north",
        name: "North",
        place: "Field",
        plots: 4,
        continuousPlots: 4,
        spotPeople: 0,
        mainsNearby: false,
        internet: "none",
        mobile: "good",
        exposed: true,
        shaded: false,
      })
      .returning();
    const line = {
      proposalId: proposal.id,
      siteId: site.id,
      itemKind: "asset_type" as const,
      typeId: type.id,
      itemName: "Ambyte",
      suggestedQuantity: 1,
      requestedQuantity: 1,
    };
    await expect(
      store.db.insert(s.proposalLines).values({ ...line, proposalId: other.id }),
    ).rejects.toThrow();
    await expect(
      store.db.insert(s.proposalLines).values({ ...line, requestedQuantity: 2 }),
    ).rejects.toThrow();
    await expect(
      store.db.insert(s.proposalLines).values({
        ...line,
        itemKind: "consumable",
        consumableKey: "cable_set",
      }),
    ).rejects.toThrow();
    await expect(
      store.db.insert(s.proposalLines).values({
        ...line,
        requestedQuantity: 10001,
        researcherReason: "More plots",
      }),
    ).rejects.toThrow();
    await expect(
      store.db.insert(s.proposalLines).values({ ...line, approvedQuantity: 0 }),
    ).rejects.toThrow();
    await store.db.insert(s.proposalLines).values({
      ...line,
      requestedQuantity: 0,
      researcherReason: "Use our own kit",
      approvedQuantity: 0,
    });
    await expect(
      store.db.insert(s.proposalMessages).values({
        proposalId: proposal.id,
        authorUserId: "schema-researcher",
        body: " ",
      }),
    ).rejects.toThrow();
    await store.db.insert(s.proposalMessages).values({
      proposalId: proposal.id,
      authorUserId: "schema-researcher",
      body: "Can we collect on Monday?",
    });
  } finally {
    await store.dispose();
  }
});

it("preserves a type-key collision with a different prefix and reports the unmapped rule", async () => {
  const store = await testDatabase();
  try {
    await store.db.insert(s.assetTypes).values({
      key: "router_4g",
      name: "Custom router",
      labelPrefix: "GATE",
      nextTag: 17,
    });
    const result = await bootstrapTypes(store.db);
    expect(result.conflicts).toContainEqual(
      expect.objectContaining({
        expectedKey: "router_4g",
        expectedPrefix: "RTR",
        notice: expect.stringContaining("Custom router (router_4g, GATE)"),
      }),
    );
    await bootstrapKitRules(store.db);
    expect(
      (await store.db.select().from(s.assetTypes).where(eq(s.assetTypes.key, "router_4g")))[0],
    ).toMatchObject({
      labelPrefix: "GATE",
      nextTag: 17,
      name: "Custom router",
    });
    expect(await readKitMappingNotices(store.db)).toEqual([
      expect.objectContaining({ key: "rule_9", expectedTypeKey: "router_4g" }),
    ]);
    expect(
      (await store.db.select().from(s.kitRules).where(eq(s.kitRules.key, "rule_9")))[0],
    ).toMatchObject({ active: false, assetTypeKey: null, countRole: "router" });
    const [defaultGateway] = await store.db
      .select()
      .from(s.kitRules)
      .where(eq(s.kitRules.key, "rule_2"));
    await expect(
      store.db.insert(s.kitRules).values({ ...defaultGateway, key: "duplicate_gateway" }),
    ).rejects.toThrow();
  } finally {
    await store.dispose();
  }
});
