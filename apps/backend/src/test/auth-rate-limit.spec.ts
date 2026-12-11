import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { devNull } from "node:os";
import { resolve } from "node:path";
import { promisify } from "node:util";

import { db, sql } from "@repo/database";

const run = promisify(execFile);

describe("Auth client network rate limits", () => {
  it.each([
    [
      "persists viewer and connection peer pseudonyms across production processes",
      ["network", "reuse-budgets"],
    ],
    ["shares each inbox's send and verification budgets across networks", ["email-budgets"]],
  ])(
    "%s",
    async (_name, modes) => {
      const namespace = `auth_rate_limit_${randomUUID().replaceAll("-", "")}`;
      const schema = sql.identifier(namespace);
      const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
      databaseUrl.searchParams.set("search_path", namespace);

      await db.execute(sql`create schema ${schema}`);
      try {
        // Each test run has its own tables, shared by its two production processes.
        for (const name of [
          "api_keys",
          "rate_limits",
          "sessions",
          "sign_in_email_rate_limits",
          "users",
          "verifications",
        ]) {
          const table = sql.identifier(name);
          await db.execute(
            sql`create table ${schema}.${table} (like public.${table} including all)`,
          );
        }

        const env: NodeJS.ProcessEnv = {
          ...process.env,
          DATABASE_URL: databaseUrl.href,
          DOTENV_CONFIG_PATH: devNull,
          NODE_ENV: "production",
          AUTH_SECRET: "rate-limit-fixture-only-a9352cf8640de1",
          AUTH_EMAIL_SERVER: undefined,
          BETTER_AUTH_SECRETS: undefined,
          BETTER_AUTH_TELEMETRY: "0",
        };
        delete env.TEST;
        const fixture = resolve(import.meta.dirname, "../../test/auth-rate-limit.fixture.mts");
        const options = { cwd: resolve(import.meta.dirname, "../.."), env, timeout: 12_000 };
        for (const mode of modes) await run(process.execPath, [fixture, mode], options);
      } finally {
        await db.execute(sql`drop schema ${schema} cascade`);
      }
    },
    30_000,
  );
});
