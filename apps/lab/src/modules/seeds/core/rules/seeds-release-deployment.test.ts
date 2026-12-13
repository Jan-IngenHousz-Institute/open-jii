import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

import { parseSeedGateSetting, seedGate } from "./seeds-release-setting.server.ts";

it("refuses malformed and unknown deployment values while runtime still closes", () => {
  for (const value of [
    "",
    "null",
    "{}",
    '{"mode":"unknown"}',
    '{"mode":"closed","extra":true}',
    '{"mode":"approved"}',
    '{"mode":"approved","organizationId":"invalid"}',
    '{"mode":"approved","organizationId":"1beb5413-3b39-4d16-81b9-87ea686dfb45","userIds":["member"]}',
  ]) {
    expect(() => parseSeedGateSetting(value)).toThrow();
    expect(seedGate({ SEEDS_PILOT: value })).toEqual({ mode: "closed" });
  }
  expect(parseSeedGateSetting('{"mode":"closed"}')).toEqual({ mode: "closed" });
  expect(parseSeedGateSetting('{"organizationId":"org","userIds":["pilot"]}')).toEqual({
    mode: "pilot",
    organizationId: "org",
    userIds: ["pilot"],
  });
});
it("refuses invalid CLI input without logging it", () => {
  const folder = mkdtempSync(join(tmpdir(), "seeds-setting-"));
  try {
    const path = join(folder, "gate.json");
    writeFileSync(path, '{"mode":"unknown","privateValue":"must-not-log"}');
    const result = spawnSync(process.execPath, ["scripts/validate-seeds-release.ts", path], {
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).not.toContain("must-not-log");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// Layer 5 owns the reviewed Seeds gate file.
it.skip("validates the checked-in approved gate independently of the environment", () => {
  expect(JSON.parse(readFileSync("infra/prod/seeds-gate.json", "utf8"))).toEqual({
    mode: "approved",
    organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
  });
  expect(
    execFileSync(process.execPath, ["scripts/validate-seeds-release.ts"], {
      encoding: "utf8",
      env: {
        ...process.env,
        SEEDS_PILOT: '{"mode":"organization","organizationId":"forged"}',
      },
    }),
  ).toContain("mode=approved");
});

it("accepts approved Equipment access without an individual pilot list", () => {
  const value = {
    mode: "approved",
    organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
  };
  expect(parseSeedGateSetting(JSON.stringify(value))).toEqual(value);
  expect(seedGate({ SEEDS_PILOT: JSON.stringify(value) })).toEqual(value);
});
