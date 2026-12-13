import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

import { hostedJobFixture, hostedProcessArgs } from "./hosted-fixture.ts";

function run(name, expectedStatus) {
  const args = hostedProcessArgs(
    `scripts/${name}.mjs`,
    new URL("./loopback-openjii.mjs", import.meta.url).href,
  );
  const result = spawnSync(process.execPath, args, {
    env: {
      ...hostedJobFixture,
      NOTIFICATIONS_DELIVERY: "disabled",
      TELEMETRY_SOURCE: "disabled",
      SYNC_INTERVAL_MINUTES: "0",
    },
    encoding: "utf8",
    timeout: 15_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, expectedStatus, `${name}: ${result.stderr}`);
  return result;
}

// A disabled sync exits 1. Privacy and restore must refuse missing inputs before any database work.
assert.equal(JSON.parse(run("notifications", 0).stdout).status, "disabled");
assert.equal(JSON.parse(run("sync", 1).stdout).status, "disabled");
assert.match(run("privacy", 1).stderr, /^Usage in a minimal owner environment:/m);
assert.match(run("restore-acceptance", 1).stderr, /^RESTORE_DRILL failure environment$/m);
