import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { retentionCategories } from "../../core/models/retention.ts";
import { createRetentionManifest } from "../../infrastructure/adapters/retention-manifest.server.ts";
import { runOwnerRetentionCommand } from "./privacy-owner.server.ts";

it("retention covers trial text/actors and import actors while preserving import and research facts", async () => {
  const store = await testDatabase(5, true);
  try {
    const owner = drizzle(store.inspect, { schema: s });
    const admin = "retention-seed-owner",
      subject = "retention-seed-subject",
      personId = randomUUID(),
      caseId = randomUUID();
    await store.db.insert(s.user).values([
      {
        id: admin,
        name: "Operator",
        email: "retention-seed-owner@example.invalid",
        role: "admin",
        accessStatus: "approved",
      },
      {
        id: subject,
        name: "Trial Account Researcher",
        email: "trial-account@example.invalid",
        accessStatus: "approved",
      },
    ]);
    await store.db.insert(s.people).values({
      id: personId,
      name: "Trial Indirect Contact",
      email: "trial-contact@example.invalid",
    });
    await store.db.insert(s.privacyRequests).values({
      id: caseId,
      userId: subject,
      kind: "erasure",
      status: "approved",
      decidedBy: admin,
      decisionReason: "Independent complete seed inventory review",
    });
    const [collection] = await store.db.select().from(s.seedCollections);
    const scope = {
      organizationId: collection.organizationId,
      collectionId: collection.id,
    };
    const trials = await store.db
      .insert(s.seedTrials)
      .values([
        {
          ...scope,
          actorId: subject,
          code: "RTA",
          name: "From Trial Account Researcher",
          season: "2026",
          site: "greenhouse",
        },
        {
          ...scope,
          actorId: admin,
          code: "RTP",
          name: "From Trial Indirect Contact",
          season: "2026",
          site: "field",
        },
      ])
      .returning();
    const [command] = await store.db
      .insert(s.seedCommands)
      .values({
        ...scope,
        actorId: admin,
        requestId: randomUUID(),
        kind: "csv_import",
        payloadHash: "fixture",
        result: {},
      })
      .returning();
    const [imported] = await store.db
      .insert(s.seedImports)
      .values({
        ...scope,
        actorId: subject,
        commandId: command.id,
        digest: "a".repeat(64),
        formatVersion: "seed-csv-v1",
        rowCount: 1,
        rowIds: [{ trialId: trials[0].id }],
      })
      .returning();
    const date = "2020-01-01T00:00:00Z";
    const common = {
      categories: [...retentionCategories],
      reason: "Owner reviewed all seed and contact categories",
      approved: true,
      approvedBy: admin,
      approvedAt: date,
      notBefore: date,
    };
    const source = createRetentionManifest({
      schemaVersion: 1,
      id: randomUUID(),
      issuedAt: date,
      decisions: [
        {
          ...common,
          id: randomUUID(),
          kind: "erase_account",
          subject: { kind: "account", id: subject },
          caseId,
        },
        {
          ...common,
          id: randomUUID(),
          kind: "redact_person",
          subject: { kind: "person", id: personId },
        },
      ],
    });
    const commandInput = {
      operation: "retention" as const,
      decisionSetId: source.manifest.id,
      operatorId: admin,
      execute: false as const,
    };
    const preview = await runOwnerRetentionCommand(owner, commandInput, async () => ({
      ...source,
      objectVersion: "seed-coverage-v1",
    }));
    expect(preview).toMatchObject({
      accountErasures: 1,
      personRedactions: 1,
      seedActors: 2,
      seedTextRows: 2,
    });
    expect(await store.db.select().from(s.seedTrials)).toEqual(trials);
    expect((await store.db.select().from(s.seedImports))[0]).toEqual(imported);
    const executed = await runOwnerRetentionCommand(owner, {
      ...commandInput,
      execute: true,
      expected: {
        schemaVersion: 1,
        objectVersion: preview.objectVersion,
        manifestDigest: preview.manifestDigest,
      },
    });
    expect(executed).toEqual({ ...preview, execute: true });
    expect(
      (await store.db.select().from(s.seedImports).where(eq(s.seedImports.id, imported.id)))[0],
    ).toEqual({ ...imported, actorId: `erased:${caseId}` });
    for (const trial of trials) {
      const after = (
        await store.db.select().from(s.seedTrials).where(eq(s.seedTrials.id, trial.id))
      )[0];
      expect(after).toEqual({
        ...trial,
        actorId: trial.actorId === subject ? `erased:${caseId}` : trial.actorId,
        name: expect.stringContaining(trial.actorId === subject ? `erased:${caseId}` : "redacted:"),
      });
      expect(after.name).not.toContain("Researcher");
      expect(after.name).not.toContain("Indirect Contact");
    }
  } finally {
    await store.dispose();
  }
});
