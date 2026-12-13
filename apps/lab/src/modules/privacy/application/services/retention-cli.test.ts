import { drizzle } from "drizzle-orm/postgres-js";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";

import * as s from "../../../../db/schema.ts";
import { testDatabase } from "../../../../testing/database.ts";
import { retentionResult } from "../../core/models/retention-result.ts";
import { retentionCategories } from "../../core/models/retention.ts";
import { createRetentionManifest } from "../../infrastructure/adapters/retention-manifest.server.ts";
import { registerRetentionSnapshot } from "./retention-ledger.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
const admin = "cli-retention-admin";
const ids = ["10000000-0000-4000-8000-000000000001", "10000000-0000-4000-8000-000000000002"];
const sources = ids.map((id, index) =>
  createRetentionManifest({
    schemaVersion: 1,
    id,
    issuedAt: "2020-01-01T00:00:00Z",
    decisions: [
      {
        id: `20000000-0000-4000-8000-00000000000${index + 1}`,
        kind: "retain",
        subject: {
          kind: "person",
          id: `30000000-0000-4000-8000-00000000000${index + 1}`,
        },
        categories: ["contacts"],
        reason: "Documented necessity still requires this contact record",
        approved: true,
        approvedBy: admin,
        approvedAt: "2020-01-01T00:00:00Z",
        reviewAt: "2099-01-01T00:00:00Z",
      },
    ],
  }),
);
function cli(args: string[]) {
  const url = new URL(
    process.env.TEST_DATABASE_URL ??
      "postgres://jii_assets:local-assets-only@localhost:5433/jii_assets",
  );
  url.pathname = `/${store.name}`;
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ["scripts/privacy.ts", ...args], {
      env: {
        PATH: process.env.PATH,
        DATABASE_URL: url.toString(),
        DB_SSL: "false",
      },
    });
    let stdout = "",
      stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", () => reject(new Error("Privacy CLI could not start")));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}
beforeAll(async () => {
  store = await testDatabase(4, true);
  const owner = drizzle(store.inspect, { schema: s });
  await owner.insert(s.user).values({
    id: admin,
    name: "CLI operator",
    email: "cli-retention@example.invalid",
    accessStatus: "approved",
    role: "admin",
  });
  for (const source of sources) {
    await owner.insert(s.people).values({
      id: source.manifest.decisions[0].subject.id,
      name: "Restricted contact record",
    });
    await registerRetentionSnapshot(owner, source.canonical, "fixture-version-1", admin);
  }
});
afterAll(async () => {
  await store?.dispose();
});

it("emits strict actual CLI JSON for both operations and modes without S3 reads or personal content", async () => {
  for (const [index, operation] of ["retention", "replay"].entries()) {
    const source = sources[index],
      id = ids[index];
    const args =
      operation === "retention"
        ? [operation, id, admin]
        : [operation, id, "fixture-version-1", source.digest, admin];
    const preview = await cli(args);
    expect(preview.code).toBe(0);
    const parsed = retentionResult.parse(JSON.parse(preview.stdout));
    expect(parsed).toEqual(
      JSON.parse(
        readFileSync(`src/testing/fixtures/retention-results/${operation}-preview.json`, "utf8"),
      ),
    );
    expect(parsed).toMatchObject({
      operation,
      execute: false,
      decisions: 1,
      retained: 1,
      alreadyApplied: 0,
      objectVersion: "fixture-version-1",
      manifestDigest: source.digest,
    });
    const executeArgs =
      operation === "retention"
        ? [operation, id, admin, "1", "fixture-version-1", source.digest, "--execute"]
        : [...args, "--execute"];
    const execute = await cli(executeArgs);
    expect(execute.code).toBe(0);
    expect(retentionResult.parse(JSON.parse(execute.stdout))).toEqual({
      ...parsed,
      execute: true,
    });
    expect(JSON.parse(execute.stdout)).toEqual(
      JSON.parse(
        readFileSync(`src/testing/fixtures/retention-results/${operation}-execute.json`, "utf8"),
      ),
    );
    for (const result of [preview, execute]) {
      expect(result.stdout.trim().split("\n")).toHaveLength(1);
      expect(result.stdout).not.toContain("Restricted contact");
      expect(result.stdout).not.toContain("Documented necessity");
      expect(result.stderr).toBe("");
    }
  }
});
it("refuses extra arguments and version/digest/schema mismatches without mutation or raw error output", async () => {
  const source = sources[0];
  const before =
    await store.inspect`select * from privacy_owner.retention_outcomes order by decision_id`;
  for (const args of [
    ["retention", ids[0], admin, "extra"],
    ["retention", ids[0], admin, "2", "fixture-version-1", source.digest, "--execute"],
    ["retention", ids[0], admin, "1", "wrong-version", source.digest, "--execute"],
    ["replay", ids[0], "fixture-version-1", "0".repeat(64), admin],
    ["erase", ids[0], admin, "--execute", "extra"],
    ["cleanup", "extra"],
  ]) {
    const result = await cli(args);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain("postgres://");
    expect(result.stderr).not.toContain("Restricted contact");
  }
  expect(
    await store.inspect`select * from privacy_owner.retention_outcomes order by decision_id`,
  ).toEqual(before);
});

it("projects nonzero mixed account/person/seed effects through the real CLI and repeats idempotently", async () => {
  const owner = drizzle(store.inspect, { schema: s });
  const subject = "cli-erasure-subject";
  const personId = "30000000-0000-4000-8000-000000000003";
  const caseId = "40000000-0000-4000-8000-000000000003";
  const setId = "10000000-0000-4000-8000-000000000003";
  await owner.insert(s.user).values({
    id: subject,
    name: "Account Fixture Subject",
    email: "account-fixture@example.invalid",
    accessStatus: "approved",
  });
  await owner.insert(s.privacyRequests).values({
    id: caseId,
    userId: subject,
    kind: "erasure",
    status: "approved",
    decidedBy: admin,
    decisionReason: "Independent reviewed erasure",
  });
  await owner.insert(s.people).values({
    id: personId,
    name: "Nonaccount Fixture Contact",
    email: "contact-fixture@example.invalid",
  });
  await owner.insert(s.events).values({
    actor: admin,
    kind: "person_updated",
    payload: {
      personId,
      name: "Nonaccount Fixture Contact",
      notes: "contact-fixture@example.invalid",
    },
  });
  const [collection] = await owner.select().from(s.seedCollections);
  await owner.insert(s.seedGenotypes).values([
    {
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId: subject,
      code: "CLI-ACCOUNT",
      name: "From Account Fixture Subject",
    },
    {
      organizationId: collection.organizationId,
      collectionId: collection.id,
      actorId: admin,
      code: "CLI-CONTACT",
      name: "From Nonaccount Fixture Contact",
    },
  ]);
  const common = {
    categories: [...retentionCategories],
    reason: "Owner reviewed the complete purpose-based inventory",
    approved: true,
    approvedBy: admin,
    approvedAt: "2020-01-01T00:00:00Z",
    notBefore: "2020-01-01T00:00:00Z",
  };
  const source = createRetentionManifest({
    schemaVersion: 1,
    id: setId,
    issuedAt: "2020-01-01T00:00:00Z",
    decisions: [
      {
        ...common,
        id: "20000000-0000-4000-8000-000000000003",
        kind: "erase_account",
        subject: { kind: "account", id: subject },
        caseId,
      },
      {
        ...common,
        id: "20000000-0000-4000-8000-000000000004",
        kind: "redact_person",
        subject: { kind: "person", id: personId },
      },
    ],
  });
  await registerRetentionSnapshot(owner, source.canonical, "fixture-version-1", admin);
  const args = ["retention", setId, admin];
  const executeArgs = [...args, "1", "fixture-version-1", source.digest, "--execute"];
  const results = [];
  for (const [mode, command] of [
    ["preview", args],
    ["execute", executeArgs],
    ["repeat", executeArgs],
  ] as const) {
    const result = await cli([...command]);
    expect(result.code, result.stderr).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout.trim().split("\n")).toHaveLength(1);
    const parsed = retentionResult.parse(JSON.parse(result.stdout));
    results.push(parsed);
    expect(parsed).toEqual(
      JSON.parse(
        readFileSync(`src/testing/fixtures/retention-results/retention-mixed-${mode}.json`, "utf8"),
      ),
    );
    expect(result.stdout).not.toContain(subject);
    expect(result.stdout).not.toContain(personId);
    expect(result.stdout).not.toContain("Fixture");
  }
  expect(results[0]).toMatchObject({
    decisions: 2,
    accountErasures: 1,
    personRedactions: 1,
    people: 1,
    events: 1,
    seedActors: 1,
    seedTextRows: 2,
  });
  expect(results[1]).toEqual({ ...results[0], execute: true });
  expect(results[2]).toMatchObject({
    decisions: 2,
    alreadyApplied: 2,
    accountErasures: 0,
    personRedactions: 0,
    people: 0,
    events: 0,
    seedActors: 0,
    seedTextRows: 0,
  });
});
