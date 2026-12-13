import { eq, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { runApprovedErasure } from "./privacy-owner.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const subject = "reviewed-seed-subject";
const other = "reviewed-seed-other";
const admin = "reviewed-seed-admin";
const caseId = randomUUID();
let eventId: string;
let genotypeId: string;
let lotId: string;
let observationVersionId: string;
let observationId: string;
let correctionId: string;
beforeAll(async () => {
  store = await testDatabase(4, true);
  await store.db.insert(s.user).values([
    {
      id: subject,
      name: "Researcher (A+B).",
      email: "subject@seed.test",
      accessStatus: "approved",
    },
    {
      id: other,
      name: "Other researcher",
      email: "other@seed.test",
      accessStatus: "approved",
    },
    {
      id: admin,
      name: "Administrator",
      email: "admin@seed.test",
      accessStatus: "approved",
      role: "admin",
    },
  ]);
  await store.db.insert(s.privacyRequests).values({
    id: caseId,
    userId: subject,
    kind: "erasure",
    status: "approved",
    decidedBy: admin,
    decisionReason: "Reviewed personal text and structural preservation",
  });
  const [collection] = await store.db.select().from(s.seedCollections);
  const scope = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: other,
  };
  const [genotype] = await store.db
    .insert(s.seedGenotypes)
    .values({
      ...scope,
      code: "0007",
      name: "From Researcher (A+B).",
      aliases: ["subject@seed.test", "unrelated alias"],
    })
    .returning();
  genotypeId = genotype.id;
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({
      ...scope,
      code: "0007",
      genotypeId: genotype.id,
      agreementSummary: "Agreed with subject@seed.test",
      lowStockThreshold: "99999999999999999.999",
    })
    .returning();
  lotId = lot.id;
  await store.db
    .update(s.seedCollections)
    .set({ name: "2026-11-13T Researcher (A+B)." })
    .where(eq(s.seedCollections.id, collection.id));
  const [event] = await store.db
    .insert(s.seedEvents)
    .values({
      ...scope,
      kind: "stock_adjusted",
      reason: "Discussed with Researcher (A+B).",
      payload: { quantity: "001.230", amount: 1.23, genotypeId: genotype.id },
    })
    .returning();
  eventId = event.id;
  const [packet] = await store.db
    .insert(s.seedPackets)
    .values({
      ...scope,
      code: "0007",
      labelCode: "S01234567",
      lotId,
      stockUnit: "grams",
      balance: "99999999999999999.999",
    })
    .returning();
  const [command] = await store.db
    .insert(s.seedCommands)
    .values({
      ...scope,
      requestId: randomUUID(),
      kind: "stock_receipt",
      payloadHash: "fixture",
      result: { packetId: packet.id },
    })
    .returning();
  await store.db.insert(s.seedStockMovements).values({
    ...scope,
    id: event.id,
    packetId: packet.id,
    commandId: command.id,
    kind: "receipt",
    unit: "grams",
    delta: "99999999999999999.999",
    before: null,
    after: "99999999999999999.999",
    reason: "Researcher (A+B).",
  });
  const [observationType] = await store.db.insert(s.seedObservationTypes).values(scope).returning();
  const [version] = await store.db
    .insert(s.seedObservationTypeVersions)
    .values({
      ...scope,
      typeId: observationType.id,
      version: 1,
      name: "Mass from Researcher (A+B).",
      valueKind: "number",
      unit: "g",
      min: "0",
      max: "100",
    })
    .returning();
  observationVersionId = version.id;
  await store.db
    .update(s.seedObservationTypes)
    .set({ currentVersionId: version.id })
    .where(eq(s.seedObservationTypes.id, observationType.id));
  const observation = {
    ...scope,
    lotId,
    typeId: observationType.id,
    definitionVersionId: version.id,
    observedDate: "2026-11-13",
    method: "Measured by Researcher (A+B).",
    value: "0.1234567891",
    numericValue: "0.1234567891",
  };
  const [original] = await store.db.insert(s.seedObservations).values(observation).returning();
  observationId = original.id;
  const [correction] = await store.db
    .insert(s.seedObservations)
    .values({
      ...observation,
      value: "0.2345678912",
      numericValue: "0.2345678912",
      correctsId: original.id,
      reason: "Reviewed with subject@seed.test",
    })
    .returning();
  correctionId = correction.id;
});
afterAll(async () => {
  await store?.dispose();
});

it("previews and erases registered personal text in another author's history without changing stock facts", async () => {
  const owner = drizzle(store.inspect, { schema: s });
  const [before] = await store.db.select().from(s.seedEvents).where(eq(s.seedEvents.id, eventId));
  const [beforeMovement] = await store.db
    .select()
    .from(s.seedStockMovements)
    .where(eq(s.seedStockMovements.id, eventId));

  const beforeVersion = (
    await store.db
      .select()
      .from(s.seedObservationTypeVersions)
      .where(eq(s.seedObservationTypeVersions.id, observationVersionId))
  )[0];
  const beforeObservation = (
    await store.db.select().from(s.seedObservations).where(eq(s.seedObservations.id, observationId))
  )[0];
  const beforeCorrection = (
    await store.db.select().from(s.seedObservations).where(eq(s.seedObservations.id, correctionId))
  )[0];
  await expect(runApprovedErasure(owner, caseId, admin, false)).resolves.toMatchObject({
    seedTextRows: 8,
  });
  expect(
    (await store.db.select().from(s.seedEvents).where(eq(s.seedEvents.id, eventId)))[0],
  ).toEqual(before);
  await runApprovedErasure(owner, caseId, admin, true);
  expect(
    (
      await store.db
        .select()
        .from(s.seedObservationTypeVersions)
        .where(eq(s.seedObservationTypeVersions.id, observationVersionId))
    )[0],
  ).toEqual({ ...beforeVersion, name: `Mass from erased:${caseId}` });
  expect(
    (
      await store.db
        .select()
        .from(s.seedObservations)
        .where(eq(s.seedObservations.id, observationId))
    )[0],
  ).toEqual({ ...beforeObservation, method: `Measured by erased:${caseId}` });
  expect(
    (
      await store.db
        .select()
        .from(s.seedObservations)
        .where(eq(s.seedObservations.id, correctionId))
    )[0],
  ).toEqual({
    ...beforeCorrection,
    method: `Measured by erased:${caseId}`,
    reason: `Reviewed with erased:${caseId}`,
  });

  const [after] = await store.db.select().from(s.seedEvents).where(eq(s.seedEvents.id, eventId));
  const [afterMovement] = await store.db
    .select()
    .from(s.seedStockMovements)
    .where(eq(s.seedStockMovements.id, eventId));
  expect(afterMovement).toEqual({
    ...beforeMovement,
    reason: `erased:${caseId}`,
  });
  expect(after).toEqual({
    ...before,
    reason: `Discussed with erased:${caseId}`,
  });
  const [genotype] = await store.db
    .select()
    .from(s.seedGenotypes)
    .where(eq(s.seedGenotypes.id, genotypeId));
  expect(genotype).toMatchObject({
    actorId: other,
    code: "0007",
    name: `From erased:${caseId}`,
    aliases: [`erased:${caseId}`, "unrelated alias"],
  });
  const [lot] = await store.db.select().from(s.seedLots).where(eq(s.seedLots.id, lotId));
  expect(lot).toMatchObject({
    actorId: other,
    code: "0007",
    agreementSummary: `Agreed with erased:${caseId}`,
    lowStockThreshold: "99999999999999999.999",
  });
  expect((await store.db.select().from(s.seedCollections))[0].name).toBe(
    `2026-11-13T erased:${caseId}`,
  );
  const [audit] = await store.client`select payload from events where kind='privacy_erased'`;
  expect(audit.payload.seedTextRowsRedacted).toBe(8);
  expect(JSON.stringify(audit.payload)).not.toContain("Researcher");

  expect(await store.inspect`select * from privacy_owner.seed_text_redactions`).toHaveLength(0);
});

it("keeps SQL text permissions and the complete seed text/JSON and actor inventory aligned", async () => {
  const { seedPrivacyRegistry, authoredSeedTables } =
    await import("../../infrastructure/repositories/seeds-privacy-registry.server.ts");
  const fields =
    await store.inspect`select c.relname as table_name,a.attname as column_name from pg_class c join pg_attribute a on a.attrelid=c.oid join pg_type t on t.oid=a.atttypid left join pg_type element on element.oid=t.typelem where c.relnamespace='public'::regnamespace and c.relkind in ('r','p') and c.relname like 'seed_%' and a.attnum>0 and not a.attisdropped and (t.typcategory='S' or element.typcategory='S' or t.typname in ('json','jsonb') or element.typname in ('json','jsonb'))`;
  expect(fields.map((row) => `${row.table_name}.${row.column_name}`).sort()).toEqual(
    seedPrivacyRegistry
      .flatMap(({ name, fields }) => Object.keys(fields).map((field) => `${name}.${field}`))
      .sort(),
  );
  const actors =
    await store.inspect`select c.relname,a.attname from pg_constraint fk join pg_class c on c.oid=fk.conrelid cross join lateral unnest(fk.conkey) key(attnum) join pg_attribute a on a.attrelid=c.oid and a.attnum=key.attnum where fk.contype='f' and fk.confrelid='public.user'::regclass and c.relnamespace='public'::regnamespace and c.relname like 'seed_%'`;
  expect(actors.map((row) => `${row.relname}.${row.attname}`).sort()).toEqual(
    seedPrivacyRegistry
      .flatMap(({ name, fields }) =>
        Object.entries(fields)
          .filter(([, mode]) => mode === "actor")
          .map(([field]) => `${name}.${field}`),
      )
      .sort(),
  );
  expect(actors.map((row) => row.relname).sort()).toEqual(
    authoredSeedTables.map(getTableName).sort(),
  );
  const permitted =
    await store.inspect`select table_name,column_name,mode from privacy_owner.seed_text_columns`;
  expect(permitted.map((row) => `${row.table_name}.${row.column_name}:${row.mode}`).sort()).toEqual(
    seedPrivacyRegistry
      .flatMap(({ name, fields }) =>
        Object.entries(fields)
          .filter(([, mode]) => mode === "text" || mode === "text-array")
          .map(([column, mode]) => `${name}.${column}:${mode}`),
      )
      .sort(),
  );
});

async function approvedCase() {
  const id = randomUUID();
  await store.db.insert(s.user).values({
    id,
    name: "Reviewed subject",
    email: `${id}@seed.test`,
    accessStatus: "approved",
  });
  await store.db.insert(s.privacyRequests).values({
    id,
    userId: id,
    kind: "erasure",
    status: "approved",
    decidedBy: admin,
    decisionReason: "Independently reviewed redaction",
  });
  return id;
}

it("denies runtime authorization writes, policy edits and the private consumer", async () => {
  await expect(
    store.client`insert into privacy_owner.seed_text_columns values ('seed_events','payload','text')`,
  ).rejects.toThrow();
  await expect(
    store.client`select privacy_owner.consume_seed_text_redaction('seed_events','{}','{}')`,
  ).rejects.toThrow();
  await expect(
    store.client`insert into privacy_owner.seed_text_redactions (table_name,row_id,organization_id,collection_id,case_id,before_row,after_row) values ('seed_events',${eventId},'x',${randomUUID()},${caseId},'{}','{}')`,
  ).rejects.toThrow();
  await expect(
    store.inspect.begin(async (tx) => {
      await tx`grant update on seed_events to equipment_runtime`;
      await tx`set local role equipment_runtime`;
      await tx`update seed_events set reason='unreviewed' where id=${eventId}`;
    }),
  ).rejects.toThrow("append-only");
});

it("consumes an exact authorization once and rejects subsequent history edits", async () => {
  const request = await approvedCase();
  await store.inspect.begin(async (tx) => {
    await tx`insert into privacy_owner.seed_text_redactions select 'seed_events',id,organization_id,collection_id,${request},to_jsonb(e),to_jsonb(e)||jsonb_build_object('reason','Reviewed tombstone') from seed_events e where id=${eventId}`;
    await tx`update seed_events set reason='Reviewed tombstone' where id=${eventId}`;
    expect(await tx`select * from privacy_owner.seed_text_redactions`).toHaveLength(0);
  });
  await expect(
    store.inspect`update seed_events set reason='Unreviewed second change' where id=${eventId}`,
  ).rejects.toThrow("append-only");
});

it.each(["payload", "actor_id", "created_at"])(
  "rejects an authorization that changes protected %s alongside personal text",
  async (field) => {
    const request = await approvedCase();
    const change =
      field === "payload"
        ? { reason: "redacted", payload: { quantity: "999", amount: 999 } }
        : field === "actor_id"
          ? { reason: "redacted", actor_id: admin }
          : { reason: "redacted", created_at: "2020-01-01T00:00:00Z" };
    await expect(
      store.inspect.begin(async (tx) => {
        await tx`insert into privacy_owner.seed_text_redactions select 'seed_events',id,organization_id,collection_id,${request},to_jsonb(e),to_jsonb(e)||${JSON.stringify(change)}::jsonb from seed_events e where id=${eventId}`;
        if (field === "payload")
          await tx`update seed_events set reason='redacted',payload='{"quantity":"999","amount":999}' where id=${eventId}`;
        if (field === "actor_id")
          await tx`update seed_events set reason='redacted',actor_id=${admin} where id=${eventId}`;
        if (field === "created_at")
          await tx`update seed_events set reason='redacted',created_at='2020-01-01T00:00:00Z' where id=${eventId}`;
      }),
    ).rejects.toThrow("protected facts");
    expect(await store.inspect`select * from privacy_owner.seed_text_redactions`).toHaveLength(0);
  },
);

it.each([
  "pending",
  "wrong-kind",
  "missing-reason",
  "missing-decision",
  "wrong-table",
  "wrong-row",
  "wrong-scope",
  "stale-before",
  "wrong-after",
])("rejects a %s authorization and rolls back the patch", async (mismatch) => {
  const request = await approvedCase();
  await expect(
    store.inspect.begin(async (tx) => {
      if (mismatch === "pending")
        await tx`update privacy_requests set status='pending' where id=${request}`;
      if (mismatch === "wrong-kind")
        await tx`update privacy_requests set kind='closure' where id=${request}`;
      if (mismatch === "missing-reason")
        await tx`update privacy_requests set decision_reason=null where id=${request}`;
      if (mismatch === "missing-decision")
        await tx`update privacy_requests set decided_by=null where id=${request}`;
      await tx`insert into privacy_owner.seed_text_redactions select ${mismatch === "wrong-table" ? "seed_commands" : "seed_events"},${mismatch === "wrong-row" ? randomUUID() : eventId}::uuid,organization_id,collection_id,${request},to_jsonb(e)||${JSON.stringify(mismatch === "stale-before" ? { reason: "stale" } : {})}::jsonb,to_jsonb(e)||jsonb_build_object('reason','Authorized') from seed_events e where id=${eventId}`;
      if (mismatch === "wrong-scope") {
        const [scope] =
          await tx`insert into seed_collections (organization_id,name) values (${randomUUID()},'Another collection') returning id,organization_id`;
        await tx`update privacy_owner.seed_text_redactions set organization_id=${scope.organization_id},collection_id=${scope.id} where row_id=${eventId}`;
      }
      await tx`update seed_events set reason=${mismatch === "wrong-after" ? "Different" : "Authorized"} where id=${eventId}`;
    }),
  ).rejects.toThrow();
  expect(await store.inspect`select * from privacy_owner.seed_text_redactions`).toHaveLength(0);
});

it("blocks identifying JSON strings and keys without changing decimal/date values or permanent codes", async () => {
  const { planSeedTextRedactions } =
    await import("../../infrastructure/repositories/seeds-privacy.repository.server.ts");
  const [collection] = await store.db.select().from(s.seedCollections);
  const scope = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: other,
  };
  await store.db.insert(s.seedEvents).values({
    ...scope,
    kind: "stock_adjusted",
    payload: { "Legacy Person": "2026-11-13", amount: "0001.230" },
  });
  await expect(
    planSeedTextRedactions(store.db, ["Legacy Person"], "erased:review"),
  ).rejects.toThrow("manual review required");
  await store.db.insert(s.seedGenotypes).values({
    ...scope,
    code: "Code-Only Person",
    name: "Otherwise redactable",
  });
  await expect(
    planSeedTextRedactions(store.db, ["Code-Only Person"], "erased:review"),
  ).rejects.toThrow("manual review required");
});

it("rolls back consumed text authorizations and account closure if a later history guard rejects the erasure", async () => {
  const id = "seed-redaction-rollback";
  const request = randomUUID();
  await store.db.insert(s.user).values({
    id,
    name: "Rollback Researcher",
    email: "rollback@seed.test",
    accessStatus: "approved",
  });
  await store.db.insert(s.privacyRequests).values({
    id: request,
    userId: id,
    kind: "erasure",
    status: "approved",
    decidedBy: admin,
    decisionReason: "Rollback proof",
  });
  const [collection] = await store.db.select().from(s.seedCollections);
  const [event] = await store.db
    .insert(s.seedEvents)
    .values({
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId: id,
      kind: "stock_adjusted",
      reason: "Rollback Researcher",
      payload: { amount: "99999999999999999.999" },
    })
    .returning();
  await store.inspect`create function public.reject_test_seed_patch() returns trigger language plpgsql as $$ begin if OLD.reason='Rollback Researcher' then raise exception 'Injected later history failure'; end if; return NEW; end $$`;
  await store.inspect`create trigger zzz_reject_test_seed_patch before update on seed_events for each row execute function public.reject_test_seed_patch()`;
  await expect(
    runApprovedErasure(drizzle(store.inspect, { schema: s }), request, admin, true),
  ).rejects.toThrow(
    "Seed text redaction failed; review the approved case and retry the complete erasure",
  );
  expect(
    (await store.db.select().from(s.seedEvents).where(eq(s.seedEvents.id, event.id)))[0],
  ).toEqual(event);
  expect(await store.db.select().from(s.user).where(eq(s.user.id, id))).toHaveLength(1);
  expect(
    await store.db.select().from(s.accountClosures).where(eq(s.accountClosures.userId, id)),
  ).toHaveLength(0);
  expect(await store.inspect`select * from privacy_owner.seed_text_redactions`).toHaveLength(0);
  expect(
    (await store.db.select().from(s.privacyRequests).where(eq(s.privacyRequests.id, request)))[0]
      .status,
  ).toBe("approved");
  await store.inspect`drop trigger zzz_reject_test_seed_patch on seed_events`;
  // The exact numeric stock string survives the failed attempt and the retry.
  await runApprovedErasure(drizzle(store.inspect, { schema: s }), request, admin, true);
  expect(
    (await store.db.select().from(s.seedEvents).where(eq(s.seedEvents.id, event.id)))[0],
  ).toEqual({
    ...event,
    actorId: `erased:${request}`,
    reason: `erased:${request}`,
  });
});

it("refuses array cardinality changes even with an exact owner authorization", async () => {
  const request = await approvedCase();
  await expect(
    store.inspect.begin(async (tx) => {
      await tx`insert into privacy_owner.seed_text_redactions select 'seed_genotypes',id,organization_id,collection_id,${request},to_jsonb(g),to_jsonb(g)||'{"aliases":["redacted"]}'::jsonb from seed_genotypes g where id=${genotypeId}`;
      await tx`update seed_genotypes set aliases=array['redacted'] where id=${genotypeId}`;
    }),
  ).rejects.toThrow("field shape");
  expect(await store.inspect`select * from privacy_owner.seed_text_redactions`).toHaveLength(0);
});

it("preserves a legacy structural account id while replacing it in descriptive text and actor links", async () => {
  const id = randomUUID();
  const request = randomUUID();
  await store.db.insert(s.user).values({
    id,
    name: "Legacy reference researcher",
    email: "legacy-reference@seed.test",
    accessStatus: "approved",
  });
  await store.db.insert(s.privacyRequests).values({
    id: request,
    userId: id,
    kind: "erasure",
    status: "approved",
    decidedBy: admin,
    decisionReason: "Reviewed structural reference and descriptive text",
  });
  const [collection] = await store.db.select().from(s.seedCollections);
  const [event] = await store.db
    .insert(s.seedEvents)
    .values({
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId: id,
      kind: "legacy_action",
      reason: `Recorded by ${id}`,
      payload: { userId: id, quantity: "001.230" },
    })
    .returning();
  const owner = drizzle(store.inspect, { schema: s });
  await expect(runApprovedErasure(owner, request, admin, false)).resolves.toMatchObject({
    seedActors: 1,
    seedTextRows: 1,
  });
  await runApprovedErasure(owner, request, admin, true);
  expect(
    (await store.db.select().from(s.seedEvents).where(eq(s.seedEvents.id, event.id)))[0],
  ).toEqual({
    ...event,
    actorId: `erased:${request}`,
    reason: `Recorded by erased:${request}`,
  });
});

it.each(["name", "email", "provider"])(
  "still blocks a known %s inside protected JSON after excluding the structural account id",
  async (field) => {
    const id = randomUUID();
    const request = randomUUID();
    const profile = {
      name: `Private researcher ${id}`,
      email: `${id}@private.seed.test`,
      openjiiUserId: randomUUID(),
    };
    await store.db.insert(s.user).values({ id, ...profile, accessStatus: "approved" });
    await store.db.insert(s.privacyRequests).values({
      id: request,
      userId: id,
      kind: "erasure",
      status: "approved",
      decidedBy: admin,
      decisionReason: "Reviewed protected reference",
    });
    const [collection] = await store.db.select().from(s.seedCollections);
    await store.db.insert(s.seedEvents).values({
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId: other,
      kind: "legacy_action",
      payload: {
        userId: id,
        privateReference:
          field === "provider"
            ? profile.openjiiUserId
            : field === "name"
              ? profile.name
              : profile.email,
      },
    });
    for (const execute of [false, true])
      await expect(
        runApprovedErasure(drizzle(store.inspect, { schema: s }), request, admin, execute),
      ).rejects.toThrow("manual review required");
    expect(await store.db.select().from(s.user).where(eq(s.user.id, id))).toHaveLength(1);
  },
);

it("keeps observation units and typed value JSON out of the text redaction allowlist", async () => {
  const { planSeedTextRedactions } =
    await import("../../infrastructure/repositories/seeds-privacy.repository.server.ts");
  for (const alias of ["g", "0.1234567891", "0.2345678912"]) {
    await expect(planSeedTextRedactions(store.db, [alias], "erased:review")).rejects.toThrow(
      "manual review required",
    );
  }
  const policies =
    await store.inspect`select table_name,column_name from privacy_owner.seed_text_columns where table_name in ('seed_observations','seed_observation_type_versions') order by table_name,column_name`;
  expect(policies).toEqual([
    { table_name: "seed_observation_type_versions", column_name: "name" },
    { table_name: "seed_observations", column_name: "method" },
    { table_name: "seed_observations", column_name: "reason" },
  ]);
});
