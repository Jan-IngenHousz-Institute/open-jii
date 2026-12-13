import { makeSignature } from "better-auth/crypto";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { randomUUID } from "node:crypto";

import { createDatabase } from "../../src/db/client.server.ts";
import * as s from "../../src/db/schema.ts";
import { executeWorkflow } from "../../src/modules/equipment/application/services/register-workflow.server.ts";
import { bootstrapTypes } from "../../src/modules/equipment/application/use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { TERMS_VERSION } from "../../src/modules/identity/core/models/terms-version.ts";
import { runTelemetrySync } from "../../src/modules/telemetry/application/use-cases/run-telemetry-sync/run-telemetry-sync.server.ts";

// Offline fixtures only. The caller creates this database in its own loopback container.
export async function seedWalkthrough(url: string, secret: string) {
  if (!/^postgres:\/\/walkthrough:[^@]+@127\.0\.0\.1:\d+\/walkthrough$/.test(url))
    throw new Error("Walkthrough fixtures require the recorder-owned local database");
  const store = createDatabase(url);
  try {
    await migrate(store.db, { migrationsFolder: "./drizzle" });
    await bootstrapTypes(store.db);
    const cookies: Record<string, string> = {};
    for (const role of ["researcher", "administrator"] as const) {
      const id = `walkthrough-${role}`;
      await store.db.insert(s.user).values({
        id,
        name: `Demo ${role}`,
        email: `${role}@example.invalid`,
        emailVerified: true,
        role: role === "administrator" ? "admin" : "user",
        accessStatus: "approved",
      });
      await store.db.insert(s.account).values({
        id: `${id}-account`,
        userId: id,
        providerId: "github",
        accountId: `synthetic-${role}`,
      });
      await store.db.insert(s.termsAcceptances).values({ userId: id, version: TERMS_VERSION });
      const token = randomUUID();
      await store.db.insert(s.session).values({
        id: randomUUID(),
        token,
        userId: id,
        expiresAt: new Date(Date.now() + 3600000),
      });
      cookies[role] = `${token}.${await makeSignature(token, secret)}`;
    }
    const [person] = await store.db
      .insert(s.people)
      .values({
        name: "Demo researcher",
        email: "researcher@example.invalid",
        userId: "walkthrough-researcher",
      })
      .returning();
    const places = await store.db
      .insert(s.locations)
      .values([
        {
          name: "Demo instrument store",
          address: "Synthetic location A",
          kind: "storage",
        },
        {
          name: "Demo greenhouse",
          address: "Synthetic location B",
          kind: "field_site",
        },
      ])
      .returning();
    await store.db.insert(s.projects).values({
      name: "Demo photosynthesis study",
      piPersonId: person.id,
      notes: "Synthetic walkthrough only",
    });
    await executeWorkflow(
      store.db,
      { id: "walkthrough-administrator", role: "admin" },
      {
        action: "register",
        assets: [
          {
            typeKey: "multispeq",
            serialNumber: "03:25:05:41",
            homeLocationId: places[0].id,
            notes: "Synthetic demonstration unit",
          },
          {
            typeKey: "ambyte",
            serialNumber: "20:6E:F1:99:00:41",
            homeLocationId: places[0].id,
            notes: "Synthetic demonstration unit",
          },
          {
            typeKey: "ambit",
            serialNumber: "3C:DC:75:99:00:41",
            homeLocationId: places[0].id,
            notes: "Synthetic demonstration unit",
          },
        ],
      },
    );
    const at = new Date().toISOString();
    await runTelemetrySync(store, {
      read: async () => ({
        observations: [
          {
            kind: "ambyte",
            canonicalId: "20:6E:F1:99:00:41",
            catalog: "SIMULATED-local-walkthrough",
            observedAt: at,
            lastSeenAt: at,
            firmware: "demo-1.0",
            firmwareObservedAt: at,
          },
          {
            kind: "ambit",
            canonicalId: "3C:DC:75:99:00:42",
            catalog: "SIMULATED-local-walkthrough",
            observedAt: at,
            lastSeenAt: at,
            sampleName: "Synthetic discovery",
          },
        ],
        daily: [
          {
            kind: "ambyte",
            canonicalId: "20:6E:F1:99:00:41",
            catalog: "SIMULATED-local-walkthrough",
            day: at.slice(0, 10),
            samples: 42,
          },
        ],
      }),
    });
    return cookies;
  } finally {
    await store.client.end();
  }
}
