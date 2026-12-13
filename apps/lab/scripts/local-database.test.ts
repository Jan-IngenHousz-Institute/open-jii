import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

import { localDatabaseUrl } from "../local-database.ts";

it("keeps the Lab database on the same port locally and in CI", () => {
  const { port } = new URL(localDatabaseUrl);
  expect(readFileSync("compose.yaml", "utf8")).toContain(`127.0.0.1:${port}:5432`);
  expect(readFileSync(".env.example", "utf8")).toContain(`DATABASE_URL=${localDatabaseUrl}`);
  expect(readFileSync("../../.github/actions/test-packages/action.yml", "utf8")).toContain(
    `TEST_DATABASE_URL=${localDatabaseUrl}`,
  );
});
