import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { spawn, spawnSync } from "node:child_process";
import { afterAll, beforeAll, expect, it } from "vitest";

import { hostedJobFixture, hostedProcessArgs } from "../../../../../../scripts/hosted-fixture.ts";
import * as s from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { submitPrivacyRequest } from "../submit-privacy-request/submit-privacy-request.server.ts";
import { decidePrivacyRequest } from "./decide-privacy-request.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const operator = { id: "pipeline-admin", role: "admin" };
const subject = "pipeline-synthetic-subject";
let caseId: string;

async function cli(
  id: string,
  admin = operator.id,
  execute = false,
  extraEnv: Record<string, string> = {},
) {
  const url = new URL(
    process.env.TEST_DATABASE_URL ??
      "postgres://jii_assets:local-assets-only@localhost:5433/jii_assets",
  );
  url.pathname = `/${store.name}`;
  const child = spawn(
    process.execPath,
    [
      ...hostedProcessArgs("scripts/privacy.ts"),
      "erase",
      id,
      admin,
      ...(execute ? ["--execute"] : []),
    ],
    {
      env: {
        PATH: process.env.PATH,
        DATABASE_URL: url.href,
        ...hostedJobFixture,
        ...extraEnv,
      },
    },
  );
  let stdout = "",
    stderr = "";
  child.stdout.on("data", (value) => {
    stdout += value;
  });
  child.stderr.on("data", (value) => {
    stderr += value;
  });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  return { code, stdout, stderr };
}

function pipelineCounts(result: string, execute: boolean) {
  const projected = spawnSync(
    "python3",
    [
      "-c",
      `
import json, sys
sys.path.insert(0, "infra/scripts")
from privacy_task import result_counts
value = json.load(sys.stdin)
print(json.dumps(result_counts([{"message": json.dumps(value)}], {"caseId": value["caseId"], "execute": ${execute ? "True" : "False"}})))
`,
    ],
    { input: result, encoding: "utf8" },
  );
  expect(projected.status).toBe(0);
  return JSON.parse(projected.stdout);
}
beforeAll(async () => {
  store = await testDatabase(5, true);
  await store.db.insert(s.user).values([
    {
      ...operator,
      name: "Independent admin",
      email: "pipeline-admin@example.invalid",
      accessStatus: "approved",
    },
    {
      id: subject,
      name: "Synthetic privacy subject",
      email: "synthetic-subject@example.invalid",
      accessStatus: "approved",
    },
  ]);
  const request = await submitPrivacyRequest(store.db, subject, {
    kind: "erasure",
    note: "Synthetic case only",
  });
  caseId = request.id;
  const [collection] = await store.db.select().from(s.seedCollections);
  await store.db.insert(s.seedEvents).values([
    {
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId: subject,
      kind: "stock_adjusted",
      reason: "Synthetic privacy subject recorded this",
      payload: { quantity: "001.230", amount: 1.23 },
    },
    {
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId: operator.id,
      kind: "stock_reviewed",
      reason: "Confirmed with synthetic-subject@example.invalid",
      payload: { quantity: "001.230" },
    },
  ]);
});
afterAll(async () => {
  await store?.dispose();
});

it("refuses an unapproved case and invalid operator without changing data", async () => {
  const owner = drizzle(store.inspect, { schema: s });
  const snapshot = async () => ({
    users: await owner.select().from(s.user),
    events: await owner.select().from(s.events),
    cases: await owner.select().from(s.privacyRequests),
  });
  const before = await snapshot();
  const denied = await cli(caseId, operator.id, true);
  expect(denied.code).toBe(1);
  expect(denied.stderr).toContain("Privacy job failed");
  expect(await snapshot()).toEqual(before);
  await decidePrivacyRequest(store.db, operator, {
    id: caseId,
    decision: "approveErasure",
    reason: "Reviewed synthetic case, custody and known aliases",
    reviewed: true,
  });
  const approved = await snapshot();
  for (const invalid of [subject, "missing-admin"]) {
    expect((await cli(caseId, invalid, true)).code).toBe(1);
    expect(await snapshot()).toEqual(approved);
  }
});

it("refuses loader or credential overrides before touching the case", async () => {
  const owner = drizzle(store.inspect, { schema: s });
  const before = await owner.select().from(s.privacyRequests);
  for (const name of [
    "BUN_OPTIONS",
    "BUN_INSTALL",
    "NODE_OPTIONS",
    "NODE_PATH",
    "LD_PRELOAD",
    "DYLD_INSERT_LIBRARIES",
    "PGOPTIONS",
    "AWS_PROFILE",
    "AWS_ACCESS_KEY_ID",
    "AWS_ENDPOINT_URL_SECRETS_MANAGER",
    "AWS_CONTAINER_CREDENTIALS_FULL_URI",
  ]) {
    const refused = await cli(caseId, operator.id, true, { [name]: "" });
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain("Privacy environment refused");
    expect(refused.stdout).toBe("");
    expect(await owner.select().from(s.privacyRequests)).toEqual(before);
  }
});

it("accepts Fargate platform metadata without changing data on dry run", async () => {
  const owner = drizzle(store.inspect, { schema: s });
  const before = await owner.select().from(s.privacyRequests);
  const preview = await cli(caseId, operator.id, false, {
    AWS_EXECUTION_ENV: "AWS_ECS_FARGATE",
    AWS_REGION: "eu-central-1",
    AWS_DEFAULT_REGION: "eu-central-1",
    AWS_EC2_METADATA_DISABLED: "true",
    AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: "/v2/credentials/synthetic",
    ECS_CONTAINER_METADATA_URI: "http://169.254.170.2/v3/synthetic",
    ECS_CONTAINER_METADATA_URI_V4: "http://169.254.170.2/v4/synthetic",
    ECS_AGENT_URI: "http://169.254.170.2/api/synthetic",
    AWS_FUTURE_PLATFORM_METADATA: "synthetic",
    ECS_FUTURE_PLATFORM_METADATA: "synthetic",
    NODE_VERSION: "24.0.0",
    UNREVIEWED_SETTING: "harmless",
  });
  expect(preview.code).toBe(0);
  expect(JSON.parse(preview.stdout)).toMatchObject({ caseId, execute: false });
  expect(await owner.select().from(s.privacyRequests)).toEqual(before);
});

let previewOutput: string;
let executionOutput: string;
it("proves dry run, owner execution, preserved audit evidence and repeat refusal through the Node CLI", async () => {
  const owner = drizzle(store.inspect, { schema: s });
  const before = await owner.select().from(s.user);
  const beforeSeeds = await owner.select().from(s.seedEvents);
  const dryRun = await cli(caseId);
  expect(dryRun.code).toBe(0);
  expect(JSON.parse(dryRun.stdout)).toMatchObject({ caseId, execute: false });
  previewOutput = dryRun.stdout;
  expect(await owner.select().from(s.user)).toEqual(before);
  expect(await owner.select().from(s.seedEvents)).toEqual(beforeSeeds);
  const erased = await cli(caseId, operator.id, true);
  expect(erased.code).toBe(0);
  expect(JSON.parse(erased.stdout)).toMatchObject({ caseId, execute: true });
  executionOutput = erased.stdout;
  const afterSeeds = await owner.select().from(s.seedEvents);
  for (const row of beforeSeeds) {
    expect(afterSeeds.find((after) => after.id === row.id)).toEqual({
      ...row,
      actorId: row.actorId === subject ? `erased:${caseId}` : row.actorId,
      reason: row.reason
        ?.replace("Synthetic privacy subject", `erased:${caseId}`)
        .replace("synthetic-subject@example.invalid", `erased:${caseId}`),
    });
  }

  for (const personal of ["Synthetic privacy subject", "synthetic-subject@example.invalid"])
    expect(dryRun.stdout + dryRun.stderr + erased.stdout + erased.stderr).not.toContain(personal);
  expect(await owner.select().from(s.user).where(eq(s.user.id, subject))).toHaveLength(0);
  expect(
    (await owner.select().from(s.privacyRequests).where(eq(s.privacyRequests.id, caseId)))[0]
      .status,
  ).toBe("completed");
  expect(
    await owner.select().from(s.events).where(eq(s.events.kind, "privacy_erased")),
  ).toMatchObject([
    {
      actor: operator.id,
      payload: { caseId, seedActorsRedacted: 1, seedTextRowsRedacted: 2 },
    },
  ]);
  const events = await owner.select().from(s.events);
  expect((await cli(caseId, operator.id, true)).code).toBe(1);
  expect(await owner.select().from(s.events)).toEqual(events);
});

// Layer 5 owns the Python privacy dispatcher and its output projection.
it.skip("projects only reviewed CLI counts to the deployment pipeline", () => {
  expect(pipelineCounts(previewOutput, false)).toMatchObject({
    seedActors: 1,
    seedTextRows: 2,
  });
  expect(pipelineCounts(executionOutput, true)).toMatchObject({
    seedActors: 1,
    seedTextRows: 2,
  });
  expect(pipelineCounts(executionOutput, true)).not.toHaveProperty("seedTextRowsRedacted");
});

it("refuses active custody introduced after approval with no data changes", async () => {
  const owner = drizzle(store.inspect, { schema: s });
  const borrower = "pipeline-custody-subject";
  await owner.insert(s.user).values({
    id: borrower,
    name: "Custody fixture",
    email: "custody-fixture@example.invalid",
    accessStatus: "approved",
  });
  const request = await submitPrivacyRequest(store.db, borrower, {
    kind: "erasure",
    note: "Synthetic custody case",
  });
  await decidePrivacyRequest(store.db, operator, {
    id: request.id,
    decision: "approveErasure",
    reason: "Reviewed synthetic case before custody changed",
    reviewed: true,
  });
  const [type] = await owner
    .insert(s.assetTypes)
    .values({ key: "pipeline", name: "Pipeline fixture", labelPrefix: "PIP" })
    .returning();
  const [asset] = await owner
    .insert(s.assets)
    .values({ typeId: type.id, assetTag: "PIP-0001", serialNumber: "fixture" })
    .returning();
  const [person] = await owner
    .insert(s.people)
    .values({ name: "Custody fixture", userId: borrower })
    .returning();
  const [location] = await owner
    .insert(s.locations)
    .values({ name: "Fixture location", kind: "storage", address: "Synthetic" })
    .returning();
  await owner.insert(s.allocations).values({
    assetId: asset.id,
    personId: person.id,
    locationId: location.id,
    startsAt: new Date(),
    createdBy: operator.id,
  });
  const snapshot = async () => ({
    users: await owner.select().from(s.user),
    events: await owner.select().from(s.events),
    cases: await owner.select().from(s.privacyRequests),
    custody: await owner.select().from(s.allocations),
  });
  const before = await snapshot();
  for (const execute of [false, true]) {
    expect((await cli(request.id, operator.id, execute)).code).toBe(1);
    expect(await snapshot()).toEqual(before);
  }
});
