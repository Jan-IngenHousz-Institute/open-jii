import { spawn } from "node:child_process";
import { once } from "node:events";
import { describe, expect, it } from "vitest";

import {
  assertDrillEnvironment,
  assertLoginRendering,
  stopRestoreServer,
} from "./restore-acceptance.ts";

describe("offline restore command isolation", () => {
  const env = {
    RESTORE_DRILL_RUN: "123-1",
    RESTORE_DRILL_CLUSTER: "jii-instrument-tracking-drill-123-1",
    DB_USER: "instrument_tracking",
    DB_PASSWORD: "isolated-fixture-password",
    DB_HOST: "jii-instrument-tracking-drill-123-1.cluster-example.eu-central-1.rds.amazonaws.com",
    TELEMETRY_SOURCE: "disabled",
    SYNC_INTERVAL_MINUTES: "0",
    NOTIFICATIONS_DELIVERY: "disabled",
    NOTIFICATIONS_EMAIL_ADAPTER: "disabled",
  };
  it("accepts only the marked isolated cluster", () => {
    expect(assertDrillEnvironment(env)).toBe("123-1");
    for (const change of [
      {
        DB_HOST: "jii-instrument-tracking-prod.cluster-example.rds.amazonaws.com",
      },
      { RESTORE_DRILL_CLUSTER: "jii-instrument-tracking-drill-123-2" },
      { RESTORE_DRILL_RUN: "" },
      { DATABASE_URL: "postgres://live" },
      { DB_SECRET_ARN: "live-secret" },
      { DB_RUNTIME_PASSWORD: "production-runtime-password" },
      { DB_USER: "equipment_runtime" },
      { DB_PASSWORD: "" },
      { TELEMETRY_SOURCE: "databricks" },
      { SYNC_INTERVAL_MINUTES: "10" },
      { NOTIFICATIONS_DELIVERY: "enabled" },
      { NOTIFICATIONS_EMAIL_ADAPTER: "ses" },
      { DATABRICKS_TOKEN: "unexpected" },
      { SLACK_WEBHOOK_URL: "unexpected" },
    ])
      expect(() => assertDrillEnvironment({ ...env, ...change })).toThrow("isolated drill");
  });
});

it("reaps an SSR child even when graceful shutdown leaves its DB pool alive", async () => {
  const child = spawn(process.execPath, [
    "-e",
    "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)",
  ]);
  await once(child.stdout, "data");
  await stopRestoreServer(child, 50);
  expect(child.signalCode).toBe("SIGKILL");
});

it("accepts the nonce-protected login and rejects missing or mismatched script nonces", () => {
  const html =
    '<button>Continue with GitHub</button><script nonce="fixture-nonce">window.fixture=true</script><script nonce="fixture-nonce" src="/_build/app-hash.js"></script>';
  const policy = "default-src 'self'; script-src 'self' 'nonce-fixture-nonce'";
  expect(() => assertLoginRendering(html, policy, ["github"])).not.toThrow();
  const dev = html.replace("GitHub", "openJII");
  expect(() => assertLoginRendering(dev, policy, ["openjii"])).not.toThrow();
  expect(() => assertLoginRendering(dev, policy, ["github", "openjii"])).toThrow();
  expect(() => assertLoginRendering(dev + html, policy, ["github", "openjii"])).not.toThrow();
  expect(() => assertLoginRendering(html, null, ["github"])).toThrow("nonce CSP");
  expect(() =>
    assertLoginRendering(html.replace('nonce="fixture-nonce"', ""), policy, ["github"]),
  ).toThrow("nonce CSP");
  expect(() =>
    assertLoginRendering(html, policy.replace("nonce-fixture-nonce", "nonce-wrong"), ["github"]),
  ).toThrow("nonce CSP");
});

it("does not wait for an exit event after the SSR process could not spawn", async () => {
  const child = spawn("/nonexistent/restore-drill-node", []);
  await once(child, "error");
  await stopRestoreServer(child, 50);
});
