import { eq } from "drizzle-orm";

import type { Database } from "./client.server.ts";
import * as s from "./schema.ts";
// An expected refusal the seed CLI prints as one line, unlike an unexpected failure.
export class DemoSeedRefused extends Error {}

export async function seedDemo(db: Database) {
  return db.transaction(async (tx) => {
    if ((await tx.select().from(s.assetTypes).limit(1)).length) {
      if ((await tx.select().from(s.assets).limit(1)).length) return false;
      throw new DemoSeedRefused(
        "Demo seeding requires an empty catalogue. Run db:seed before db:bootstrap on a fresh disposable local database; keep this database's existing data.",
      );
    }
    const types = await tx
      .insert(s.assetTypes)
      .values([
        {
          key: "ambit",
          kitRole: "child",
          name: "Ambit",
          labelPrefix: "AMB",
          activityWindowHours: 48,
          nextTag: 241,
        },
        {
          key: "ambyte",
          kitRole: "gateway",
          name: "Ambyte",
          labelPrefix: "AMY",
          activityWindowHours: 48,
          nextTag: 13,
        },
        {
          key: "multispeq",
          name: "MultispeQ",
          labelPrefix: "MSQ",
          activityWindowHours: null,
          nextTag: 9,
        },
      ])
      .returning();
    const places = await tx
      .insert(s.locations)
      .values([
        {
          name: "Instrument store",
          address: "JII instrument store, Wageningen",
          kind: "storage",
        },
        {
          name: "Plant physiology lab",
          address: "JII, Wageningen",
          kind: "institute",
        },
        {
          name: "Field station",
          address: "Wageningen field station",
          kind: "field_site",
        },
        {
          name: "Partner greenhouse",
          address: "Partner institute, Utrecht",
          kind: "external_org",
        },
      ])
      .returning();
    const [person, colleague] = await tx
      .insert(s.people)
      .values([
        { name: "Alex Researcher (demo)", email: "alex@example.invalid" },
        { name: "Sam Field (demo)", email: "sam@example.invalid" },
      ])
      .returning();
    const [project] = await tx
      .insert(s.projects)
      .values({
        name: "Photosynthesis field campaign",
        piPersonId: person.id,
        notes: "Demo project",
      })
      .returning();
    // This audit actor has no password, OAuth account or session and cannot sign in.
    await tx.insert(s.user).values({
      id: "system:seed",
      name: "Demo data seed",
      email: "seed@example.invalid",
      role: "user",
    });
    const now = new Date();
    const ago = (days: number) => new Date(now.getTime() - days * 86400000);
    const ahead = (days: number) => new Date(now.getTime() + days * 86400000);
    const byKind = new Map(types.map((type) => [type.key, type]));
    const created: (typeof s.assets.$inferSelect)[] = [];
    for (const [kind, count, prefix] of [
      ["ambyte", 12, "AMY"],
      ["ambit", 240, "AMB"],
      ["multispeq", 8, "MSQ"],
    ] as const) {
      const type = byKind.get(kind);
      if (!type) throw new Error("Missing seed asset type");
      for (let i = 1; i <= count; i++) {
        const serialNumber =
          kind === "multispeq"
            ? `03:25:05:${i.toString(16).padStart(2, "0")}`
            : `${kind === "ambyte" ? "20:6E:F1" : "3C:DC:75"}:00:${Math.floor(i / 256)
                .toString(16)
                .padStart(2, "0")}:${(i % 256).toString(16).padStart(2, "0")}`.toUpperCase();
        const parent =
          kind === "ambit" && i <= 48
            ? created.find(
                (asset) => asset.assetTag === `AMY-${String(Math.ceil(i / 4)).padStart(4, "0")}`,
              )
            : undefined;
        const [asset] = await tx
          .insert(s.assets)
          .values({
            assetTag: `${prefix}-${String(i).padStart(4, "0")}`,
            typeId: type.id,
            serialNumber,
            parentAssetId: parent?.id,
            homeLocationId: places[0].id,
            hwRevision: "rev-2",
            fwVersion: kind === "ambyte" ? "2.4.0" : null,
            notes: "Demonstration unit",
            lastSeenAt: kind === "multispeq" ? null : ago(i % 7),
          })
          .returning();
        created.push(asset);
        await tx.insert(s.events).values({
          assetId: asset.id,
          actor: "system:seed",
          kind: "registered",
          payload: { demo: true },
        });
        if (i <= 7)
          await tx.insert(s.telemetryDaily).values({
            assetId: asset.id,
            day: ago(i).toISOString().slice(0, 10),
            samples: 30 + i,
          });
      }
    }
    for (const asset of created.filter(
      (asset) => asset.assetTag === "AMY-0001" || asset.parentAssetId === created[0].id,
    )) {
      await tx.insert(s.allocations).values({
        assetId: asset.id,
        personId: colleague.id,
        projectId: project.id,
        locationId: places[2].id,
        startsAt: ago(14),
        expectedEndAt: ago(2),
        createdBy: "system:seed",
      });
      await tx.update(s.assets).set({ status: "deployed" }).where(eq(s.assets.id, asset.id));
      await tx.insert(s.events).values({
        assetId: asset.id,
        actor: "system:seed",
        kind: "allocated",
        payload: { personId: colleague.id },
      });
    }
    const [fault] = await tx
      .insert(s.errors)
      .values({
        assetId: created[0].id,
        openedBy: "system:seed",
        source: "manual",
        code: "inspection",
        message: "Inspect enclosure before the next deployment",
        severity: "warning",
      })
      .returning();
    await tx.insert(s.events).values({
      assetId: created[0].id,
      actor: "system:seed",
      kind: "error_opened",
      payload: { errorId: fault.id },
    });
    const [request] = await tx
      .insert(s.requests)
      .values({
        requesterPersonId: person.id,
        projectId: project.id,
        typeId: types[2].id,
        quantity: 2,
        locationId: places[2].id,
        startsAt: ahead(2),
        endsAt: ahead(9),
        notes: "Demo request for the field campaign",
      })
      .returning();
    await tx.insert(s.events).values({
      actor: "system:seed",
      kind: "request_created",
      payload: { requestId: request.id },
    });
    await tx.insert(s.allocations).values({
      assetId: created[0].id,
      personId: person.id,
      projectId: project.id,
      locationId: places[2].id,
      startsAt: ahead(1),
      expectedEndAt: ahead(8),
      status: "planned",
      createdBy: "system:seed",
    });
    await tx.insert(s.events).values({
      assetId: created[0].id,
      actor: "system:seed",
      kind: "reserved",
      payload: { startsAt: ahead(1).toISOString() },
    });
    await tx.insert(s.unregisteredDevices).values({
      kind: "ambit",
      canonicalId: "3C:DC:75:0B:F1:BC",
      firstSeenAt: ago(5),
      lastSeenAt: now,
      catalog: "fixture",
      sampleName: "Calibration rig unit",
    });
    await tx.insert(s.syncRuns).values({
      startedAt: ago(1),
      finishedAt: ago(1),
      status: "success",
      stats: { matched: 0, unregistered: 1 },
    });
    return true;
  });
}
