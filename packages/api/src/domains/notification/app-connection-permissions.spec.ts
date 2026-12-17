import { expect, it } from "vitest";

import { oauthPermissions } from "./app-connection-permissions.ts";

it("shows newly granted API write access once alongside existing read access", () => {
  expect(
    oauthPermissions("openjii:api:read openjii:write openjii:api:write", "openjii:api:write"),
  ).toEqual([
    { key: "apiRead", added: false },
    { key: "apiWrite", added: true },
  ]);
});

it("keeps the original write label for connections without API write access", () => {
  expect(oauthPermissions("openjii:write")).toEqual([{ key: "write", added: false }]);
});
