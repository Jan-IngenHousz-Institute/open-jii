import { expect, it } from "vitest";

import { seedGate } from "./seeds-release-setting.server.ts";

const organizationId = "1beb5413-3b39-4d16-81b9-87ea686dfb45";
it.each([
  undefined,
  "",
  "null",
  "{}",
  "[]",
  "all",
  '{"mode":"unknown"}',
  '{"mode":"closed","userIds":["member"]}',
  '{"mode":"organization","organizationId":" "}',
  '{"mode":"organization","organizationId":"invalid"}',
  '{"mode":"organization","organizationId":"org","userIds":["member"]}',
  '{"organizationId":"org","userIds":[]}',
])("closes Seeds for unset or unrecognized setting %s", (setting) => {
  expect(seedGate({ SEEDS_PILOT: setting })).toEqual({ mode: "closed" });
});
it("keeps existing pilot values and explicit pilot mode equivalent", () => {
  const pilot = { organizationId, userIds: ["equipment-user"] };
  expect(seedGate({ SEEDS_PILOT: JSON.stringify(pilot) })).toEqual({
    mode: "pilot",
    ...pilot,
  });
  expect(seedGate({ SEEDS_PILOT: JSON.stringify({ mode: "pilot", ...pilot }) })).toEqual({
    mode: "pilot",
    ...pilot,
  });
});
it("requires an explicit organization mode without an Equipment allowlist", () => {
  expect(
    seedGate({
      SEEDS_PILOT: JSON.stringify({ mode: "organization", organizationId }),
    }),
  ).toEqual({ mode: "organization", organizationId });
  expect(seedGate({ SEEDS_PILOT: '{"mode":"closed"}' })).toEqual({
    mode: "closed",
  });
});
