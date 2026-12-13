import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import * as s from "../src/db/schema.ts";
import { bootstrapTypes } from "../src/modules/equipment/application/use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { testDatabase } from "../src/testing/database.ts";
import { productionRefusal, runDemoSeed } from "./seed.ts";

const refusal =
  "Demo seeding requires an empty catalogue. Run db:seed before db:bootstrap on a fresh disposable local database; keep this database's existing data.";

let bootstrapped: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => {
  bootstrapped = await testDatabase();
  await bootstrapTypes(bootstrapped.db);
});
afterAll(async () => {
  await bootstrapped?.dispose();
});

function output() {
  return { info: vi.fn(), error: vi.fn() };
}

function databaseUrl(name: string) {
  const url = new URL(
    process.env.TEST_DATABASE_URL ??
      "postgres://jii_assets:local-assets-only@localhost:5433/jii_assets",
  );
  url.pathname = `/${name}`;
  return url.href;
}

function cli(env: Record<string, string>) {
  return spawnSync(process.execPath, ["scripts/seed.ts"], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
    encoding: "utf8",
    timeout: 60_000,
  });
}

it("refuses a bootstrapped catalogue with one line and exit code 1, writing nothing", async () => {
  const out = output();
  expect(await runDemoSeed(bootstrapped.db, out)).toBe(1);
  expect(out.error).toHaveBeenCalledExactlyOnceWith(refusal);
  expect(out.info).not.toHaveBeenCalled();
  expect(await bootstrapped.db.select().from(s.assets)).toHaveLength(0);
});

it("seeds a fresh database and then reports a truthful skip", async () => {
  const fresh = await testDatabase();
  try {
    const first = output();
    expect(await runDemoSeed(fresh.db, first)).toBe(0);
    expect(first.info).toHaveBeenCalledExactlyOnceWith(
      "Demo register seeded (no sign-in accounts or sessions created)",
    );
    const again = output();
    expect(await runDemoSeed(fresh.db, again)).toBe(0);
    expect(again.info).toHaveBeenCalledExactlyOnceWith(
      "Demo seed skipped: the register already contains units; no demo rows written",
    );
    expect(first.error).not.toHaveBeenCalled();
    expect(again.error).not.toHaveBeenCalled();
  } finally {
    await fresh.dispose();
  }
});

it("still throws an unexpected failure with its stack", async () => {
  const failing = {
    transaction: () => Promise.reject(new Error("connection lost")),
  } as unknown as Parameters<typeof runDemoSeed>[0];
  const out = output();
  await expect(runDemoSeed(failing, out)).rejects.toThrow("connection lost");
  expect(out.error).not.toHaveBeenCalled();
});

it("prints the bootstrap-first refusal as one stderr line from the real CLI", () => {
  const result = cli({ DATABASE_URL: databaseUrl(bootstrapped.name) });
  expect(result.status).toBe(1);
  expect(result.stderr).toBe(`${refusal}\n`);
  expect(result.stdout).toBe("");
});

it("refuses production with one line before opening any database connection", () => {
  const result = cli({ NODE_ENV: "production" });
  expect(result.status).toBe(1);
  expect(result.stderr).toBe(`${productionRefusal}\n`);
  expect(result.stdout).toBe("");
});
