import { randomBytes, randomUUID } from "node:crypto";
import { expect, it } from "vitest";

import { testDatabase } from "../testing/database.ts";
import { createDatabase } from "./client.server.ts";
import { secretPassword } from "./secret-password.server.ts";

it("new Postgres connections refresh a rotating secret while existing connections remain usable", async () => {
  const store = await testDatabase();
  const role = `test_login_${randomUUID().replaceAll("-", "")}`;
  let password = randomBytes(24).toString("hex");
  let reads = 0;
  let runtime: ReturnType<typeof createDatabase> | undefined;
  try {
    await store.client.unsafe(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`);
    const url = new URL(
      store.client.options.host[0] === "localhost"
        ? "postgres://localhost"
        : "postgres://127.0.0.1",
    );
    url.port = String(store.client.options.port[0]);
    url.pathname = `/${store.client.options.database}`;
    url.username = role;
    const provider = secretPassword("arn:test:owned-database-secret", role, async () => {
      reads++;
      return JSON.stringify({ username: role, password });
    });
    runtime = createDatabase(url.toString(), undefined, provider);
    expect((await runtime.client`select 1 as n`)[0].n).toBe(1);
    expect(reads).toBe(1);
    password = randomBytes(24).toString("hex");
    await store.client.unsafe(`ALTER ROLE ${role} PASSWORD '${password}'`);
    const results = await Promise.all([
      runtime.client`select pg_sleep(0.15)`,
      runtime.client`select 2 as n`,
    ]);
    expect(results[1][0].n).toBe(2);
    expect(reads).toBeGreaterThanOrEqual(2);
  } finally {
    await runtime?.client.end();
    await store.client.unsafe(`DROP ROLE IF EXISTS ${role}`);
    await store.dispose();
  }
});
it("secret reads coalesce only while pending and validate the stable database username", async () => {
  let calls = 0;
  const provider = secretPassword("owned-arn", "app", async () => {
    calls++;
    return JSON.stringify({ username: "app", password: "fixture-password" });
  });
  await Promise.all([provider(), provider()]);
  expect(calls).toBe(1);
  await provider();
  expect(calls).toBe(2);
  await expect(
    secretPassword("owned-arn", "app", async () =>
      JSON.stringify({ username: "other", password: "fixture" }),
    )(),
  ).rejects.toThrow("username");
});
