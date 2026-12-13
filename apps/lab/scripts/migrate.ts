import { migrate } from "drizzle-orm/postgres-js/migrator";

import { database } from "../src/db/client.server.ts";
import { provisionRuntimePassword } from "../src/db/runtime-role.server.ts";

if (process.argv[2] === "--check") {
  console.info("Migration imports resolved");
  process.exit(0);
}

if (process.env.NODE_ENV === "production" && !process.env.DB_RUNTIME_PASSWORD)
  throw new Error("DB_RUNTIME_PASSWORD is required for production migrations");
const { db, client } = database();
try {
  await migrate(db, { migrationsFolder: "./drizzle" });
  if (process.env.DB_RUNTIME_PASSWORD)
    await provisionRuntimePassword(client, process.env.DB_RUNTIME_PASSWORD);
  console.info("Migrations applied");
} finally {
  await client.end();
}
