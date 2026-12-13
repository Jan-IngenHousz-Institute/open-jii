import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { randomUUID } from "node:crypto";
import postgres from "postgres";

import { provisionRuntimePassword } from "../db/runtime-role.server.ts";
import * as schema from "../db/schema.ts";
export async function testDatabase(
  maxConnections = 5,
  runtime = false,
  migrationsFolder = "./drizzle",
) {
  const url =
    process.env.TEST_DATABASE_URL ??
    "postgres://jii_assets:local-assets-only@localhost:5433/jii_assets";
  const hostname = new URL(url).hostname;
  if (
    !["localhost", "127.0.0.1", "[::1]"].includes(hostname) &&
    !(process.env.CI === "true" && hostname === "postgres")
  )
    throw new Error("Test Postgres must be loopback, or the CI postgres service");
  const name = `test_assets_${randomUUID().replaceAll("-", "")}`;
  const admin = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`CREATE DATABASE ${name}`);
  } catch (error) {
    await admin.end();
    throw error;
  }
  const testUrl = new URL(url);
  testUrl.pathname = `/${name}`;
  let client = postgres(testUrl.toString(), {
    max: maxConnections,
    onnotice: () => {},
  });
  let db = drizzle(client, { schema });
  const inspect = postgres(testUrl.toString(), { max: 1, onnotice: () => {} });
  const dispose = async () => {
    try {
      await inspect.end();
      await client.end();
      await admin.unsafe(`DROP DATABASE ${name}`);
    } finally {
      await admin.end();
    }
  };
  try {
    await migrate(db, { migrationsFolder });
    if (runtime) {
      const password = "TestOnlyEquipmentRuntimePassword0001";
      await provisionRuntimePassword(client, password);
      await client.end();
      testUrl.username = "equipment_runtime";
      testUrl.password = password;
      client = postgres(testUrl.toString(), {
        max: maxConnections,
        onnotice: () => {},
      });
      db = drizzle(client, { schema });
    }
  } catch (error) {
    try {
      await dispose();
    } catch {
      /* Preserve the original migration failure. */
    }
    throw error;
  }
  return {
    db,
    client,
    inspect,
    admin,
    name,
    dispose,
    createSyncClient: () => postgres(testUrl.toString(), { max: 1, onnotice: () => {} }),
  };
}
