import { getOpenAPIMeta } from "@orpc/openapi";
import { z } from "zod";

import { contract } from "@repo/api/contract";

import { findOperations } from "../../common/modules/mcp/services/catalogue/operation-catalogue";
import { candidates, enrolledOperation } from "../../test/mcp/catalogue.fixture";

const id = crypto.randomUUID();
const tableName = "raw_data";
const body = { tableName, page: 1, pageSize: 10, flagged: "exclude" };
const reads = {
  getExperimentData: { method: "GET", suffix: "", input: { id, ...body } },
  queryExperimentData: { method: "POST", suffix: "/query", input: { params: { id }, body } },
  getExperimentTableColumns: { method: "GET", suffix: "/columns", input: { id, tableName } },
  getDistinctColumnValues: {
    method: "GET",
    suffix: "/distinct",
    input: { id, tableName, column: "value", limit: 2 },
  },
} as const;

it("exposes only the reviewed measurement projections and no HTTP dispatch path", () => {
  expect(
    candidates
      .filter((op) => "run" in op)
      .map(({ name }) => name)
      .sort(),
  ).toEqual(
    Object.keys(reads)
      .map((key) => `experiments.${key}`)
      .sort(),
  );
  for (const key of Object.keys(reads) as (keyof typeof reads)[]) {
    const { method, suffix, input } = reads[key];
    const native = contract.experiments[key];
    expect(getOpenAPIMeta(native)).toMatchObject({
      method,
      path: `/api/v1/experiments/{id}/data${suffix}`,
    });
    const schema = native["~orpc"].inputSchemas?.[0];
    expect(schema instanceof z.ZodType && schema.safeParse(input).success).toBe(true);
    const name = `experiments.${key}`;
    const operation = enrolledOperation(name);
    if (!("run" in operation)) throw new Error(`${name} must use the bounded reader`);
    const { description, inputSchema, outputSchema } = operation;
    expect(findOperations(name, candidates)).toEqual([
      { name, description, inputSchema, outputSchema },
    ]);
    expect(z.fromJSONSchema(inputSchema).safeParse(input).success, name).toBe(true);
    expect(outputSchema.type).toBe("object");
    expect(JSON.stringify(outputSchema)).not.toMatch(/"(catalog_name|schema_name)"/);
  }
});

it.each(["getExperimentData", "queryExperimentData"])(
  "advertises row and aggregate limits separately for %s",
  (name) => {
    const [operation] = findOperations(`experiments.${name}`, candidates);
    const schema = z.fromJSONSchema(operation.inputSchema);
    const valid = (fields: Record<string, unknown>) =>
      schema.safeParse(
        name === "getExperimentData" ? { id, ...fields } : { params: { id }, body: fields },
      ).success;
    const functions = [{ column: "value", function: "avg", alias: "average" }];
    const aggregation =
      name === "getExperimentData" ? JSON.stringify({ functions }) : { functions };
    expect(valid({ tableName, aggregation, limit: 10 })).toBe(true);
    for (const input of [
      { tableName },
      { tableName, page: 1 },
      { tableName, pageSize: 5 },
      { ...body, pageSize: 101 },
      { tableName, aggregation },
      { tableName, aggregation, limit: 101 },
      { ...body, aggregation, limit: 1 },
    ]) {
      expect(valid(input)).toBe(false);
    }
  },
);
