import { drizzle } from "drizzle-orm/postgres-js";
import { readFileSync } from "node:fs";
import postgres from "postgres";

import { databaseConfig, databaseTimeouts } from "./config.ts";
import * as schema from "./schema.ts";
import { rdsPassword } from "./secret-password.server.ts";
export function createDatabase(url: string, ca?: string, password?: () => Promise<string>) {
  const options = {
    ...databaseTimeouts(process.env),
    ssl: ca ? { ca, rejectUnauthorized: true } : false,
    ...(password ? { password } : {}),
  };
  const client = postgres(url, { ...options, max: 10 });
  return {
    client,
    db: drizzle(client, { schema }),
    createSyncClient: () => postgres(url, { ...options, max: 1 }),
  };
}
// Nitro workers and Start routes bundle this module separately in the same process.
const pools: { openJiiLabPool?: ReturnType<typeof createDatabase> } =
  process.env.NODE_ENV === "production"
    ? (globalThis as typeof globalThis & { openJiiLabPool?: ReturnType<typeof createDatabase> })
    : {};
export function database() {
  const config = databaseConfig(process.env);
  pools.openJiiLabPool ??= createDatabase(
    config.url,
    config.tls ? readFileSync(config.caFile, "utf8") : undefined,
    config.passwordSecretArn
      ? rdsPassword(
          config.passwordSecretArn,
          process.env.DB_USER ?? "",
          process.env.AWS_REGION ?? "eu-central-1",
        )
      : undefined,
  );
  return pools.openJiiLabPool;
}
export type Database = ReturnType<typeof createDatabase>["db"];
