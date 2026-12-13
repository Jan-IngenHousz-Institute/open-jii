import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

import { testDatabase } from "../src/testing/database.ts";
import { hostedFixture, hostedJobFixture, hostedProcessArgs } from "./hosted-fixture.ts";

it.each(["bootstrap", "notifications", "privacy"])(
  "rejects mixed hosted settings before %s accesses the database",
  (name) => {
    const result = spawnSync(
      process.execPath,
      [...hostedProcessArgs(`scripts/${name}.ts`), ...(name === "privacy" ? ["cleanup"] : [])],
      {
        env: {
          ...hostedFixture,
          OPENJII_SESSION_COOKIE: "__Secure-better-auth.dev.session_token",
          NODE_ENV: "production",
          AUTH_PROVIDERS: "openjii",
          NOTIFICATIONS_DELIVERY: "disabled",
        },
        encoding: "utf8",
      },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("OPENJII_SESSION_COOKIE does not match LAB_ENVIRONMENT");
  },
);

it("blocks upstream fetches when a hosted probe has no local provider", () => {
  const [flag, guard] = hostedProcessArgs();
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "data:text/javascript,globalThis.fetch=()=>process.exit(2)",
      flag,
      guard,
      "--input-type=module",
      "--eval",
      `import assert from "node:assert/strict";
		await assert.rejects(fetch(process.env.OPENJII_AUTH_URL + "/get-session"), /Unexpected request/);`,
    ],
    { env: hostedFixture },
  );
  expect(result.status).toBe(0);
});

it("runs production cleanup and notification delivery without OAuth credentials", async () => {
  const store = await testDatabase();
  try {
    const url = new URL(
      process.env.TEST_DATABASE_URL ??
        "postgres://jii_assets:local-assets-only@localhost:5433/jii_assets",
    );
    url.pathname = "/" + store.name;
    for (const command of [["privacy", "cleanup"], ["notifications"]]) {
      const [name, ...args] = command;
      const result = spawnSync(
        process.execPath,
        [...hostedProcessArgs(`scripts/${name}.ts`), ...args],
        {
          env: { ...hostedJobFixture, DATABASE_URL: url.href },
          encoding: "utf8",
        },
      );
      expect(result.status, result.stderr).toBe(0);
      if (name === "notifications") expect(JSON.parse(result.stdout)).toEqual({ processed: 0 });
    }
  } finally {
    await store.dispose();
  }
});
