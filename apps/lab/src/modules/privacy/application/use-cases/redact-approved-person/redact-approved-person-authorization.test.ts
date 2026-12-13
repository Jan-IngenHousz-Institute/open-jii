import { drizzle } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { retentionCategories } from "../../../core/models/retention.ts";
import { createRetentionManifest } from "../../../infrastructure/adapters/retention-manifest.server.ts";
import { registerRetentionSnapshot } from "../../services/retention-ledger.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const admin = "person-auth-admin",
  personId = randomUUID(),
  decisionId = randomUUID(),
  caseId = randomUUID(),
  eventId = randomUUID();
let org: string, collectionId: string;
beforeAll(async () => {
  store = await testDatabase(4, true);
  const owner = drizzle(store.inspect, { schema: s });
  await owner.insert(s.user).values({
    id: admin,
    name: "Admin",
    email: "person-auth-admin@example.invalid",
    role: "admin",
    accessStatus: "approved",
  });
  await owner.insert(s.people).values({ id: personId, name: "Non-account contact" });
  await owner.insert(s.privacyRequests).values({
    id: caseId,
    userId: admin,
    kind: "erasure",
    status: "approved",
    decidedBy: admin,
    decisionReason: "Constraint test only",
  });
  await owner.insert(s.events).values({
    id: eventId,
    actor: admin,
    kind: "person_updated",
    payload: { personId },
  });
  const [collection] = await owner.select().from(s.seedCollections);
  org = collection.organizationId;
  collectionId = collection.id;
  const date = new Date(Date.now() - 1000).toISOString();
  const source = createRetentionManifest({
    schemaVersion: 1,
    id: randomUUID(),
    issuedAt: date,
    decisions: [
      {
        id: decisionId,
        kind: "redact_person",
        subject: { kind: "person", id: personId },
        categories: [...retentionCategories],
        reason: "Owner reviewed the non-account subject inventory",
        approved: true,
        approvedBy: admin,
        approvedAt: date,
        notBefore: date,
      },
    ],
  });
  await registerRetentionSnapshot(owner, source.canonical, "person-auth-version", admin);
});
afterAll(async () => {
  await store?.dispose();
});

it("requires exactly one case or person-decision authority on both private authorization tables", async () => {
  for (const [caseValue, decisionValue] of [
    [caseId, decisionId],
    [null, null],
  ]) {
    await expect(
      store.inspect`insert into privacy_owner.event_redactions(event_id,case_id,decision_id,actor,payload) values(${eventId},${caseValue},${decisionValue},${admin},'{}'::jsonb)`,
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      store.inspect`insert into privacy_owner.seed_text_redactions(table_name,row_id,organization_id,collection_id,case_id,decision_id,before_row,after_row) values('seed_collections',${collectionId},${org},${collectionId},${caseValue},${decisionValue},'{}'::jsonb,'{}'::jsonb)`,
    ).rejects.toMatchObject({ code: "23514" });
  }
});
it("denies runtime insertion for either authority kind and access to the decision predicate", async () => {
  for (const [caseValue, decisionValue] of [
    [caseId, null],
    [null, decisionId],
  ]) {
    await expect(
      store.client`insert into privacy_owner.event_redactions(event_id,case_id,decision_id,actor,payload) values(${eventId},${caseValue},${decisionValue},${admin},'{}'::jsonb)`,
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      store.client`insert into privacy_owner.seed_text_redactions(table_name,row_id,organization_id,collection_id,case_id,decision_id,before_row,after_row) values('seed_collections',${collectionId},${org},${collectionId},${caseValue},${decisionValue},'{}'::jsonb,'{}'::jsonb)`,
    ).rejects.toMatchObject({ code: "42501" });
  }
  await expect(
    store.client`select privacy_owner.current_person_redaction(${decisionId}::uuid)`,
  ).rejects.toMatchObject({ code: "42501" });
});
