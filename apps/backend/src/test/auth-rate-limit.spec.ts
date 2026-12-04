import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { devNull } from "node:os";
import { resolve } from "node:path";
import { promisify } from "node:util";

import { db, sql } from "@repo/database";

const run = promisify(execFile);

describe("Auth client address rate limits", () => {
  it("persists only verified viewers and the fallback in a production process", async () => {
    const namespace = `auth_rate_limit_${randomUUID().replaceAll("-", "")}`;
    const schema = sql.identifier(namespace);
    const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
    databaseUrl.searchParams.set("search_path", namespace);

    await db.execute(sql`create schema ${schema}`);
    try {
      // The production fallback key is identical in every run, so each process gets its own tables.
      for (const name of ["rate_limits", "sessions", "users", "verifications"]) {
        const table = sql.identifier(name);
        await db.execute(sql`create table ${schema}.${table} (like public.${table} including all)`);
      }

      const env: NodeJS.ProcessEnv = {
        ...process.env,
        DATABASE_URL: databaseUrl.href,
        DOTENV_CONFIG_PATH: devNull,
        NODE_ENV: "production",
        AUTH_EMAIL_SERVER: undefined,
        BETTER_AUTH_TELEMETRY: "0",
      };
      delete env.TEST;
      await run(process.execPath, [resolve(import.meta.dirname, "auth-rate-limit.fixture.mts")], {
        cwd: resolve(import.meta.dirname, "../.."),
        env,
        timeout: 20_000,
      });
    } finally {
      await db.execute(sql`drop schema ${schema} cascade`);
    }
  }, 30_000);
});
