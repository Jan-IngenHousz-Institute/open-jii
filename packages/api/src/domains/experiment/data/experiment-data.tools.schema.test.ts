import { expect, it } from "vitest";

import { zReadExperimentRowsToolInput } from "./experiment-data.tools.schema.ts";

const table = { id: crypto.randomUUID(), tableName: "raw_data" };
const filters = [{ column: "plot", operator: "equals", value: "A1" }];

it("always supplies both pagination fields, including for filtered and projected reads", () => {
  for (const extra of [{}, { filters }, { columns: ["plot"] }]) {
    const input = { ...table, ...extra };
    expect(zReadExperimentRowsToolInput.parse(input)).toEqual({ ...input, page: 1, pageSize: 100 });
    expect(zReadExperimentRowsToolInput.safeParse({ ...input, pageSize: 101 }).success).toBe(false);
  }
});

it("keeps spaces and commas in individual column names", () => {
  const columns = [" plot ", "plot", "plot,id"];
  expect(zReadExperimentRowsToolInput.parse({ ...table, columns }).columns).toEqual(columns);
});

it.each([
  { page: "1" },
  { page: 0 },
  { pageSize: "2" },
  { pageSize: 0 },
  { pageSize: 1.5 },
  { limit: 500 },
  { aggregation: {} },
  { join: {} },
  { userId: crypto.randomUUID() },
  { columns: [] },
  { columns: [""] },
  { columns: "plot,other" },
  { filters: JSON.stringify(filters) },
])("rejects invalid or unsupported arguments %j", (args) => {
  expect(zReadExperimentRowsToolInput.safeParse({ ...table, ...args }).success).toBe(false);
});
