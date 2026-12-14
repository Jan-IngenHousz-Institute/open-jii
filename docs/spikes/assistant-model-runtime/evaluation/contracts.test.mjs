import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { TOOL_NAMES, TOOL_REGISTRY } from "../../../../packages/mcp/src/tool-registry.ts";
import { definitions, rawSchema, acceptsWire } from "./contracts.mjs";
import { validated, lookup, tasks } from "./world.mjs";

const backend = createRequire(new URL("../../../../apps/backend/package.json", import.meta.url));
assert.deepEqual(backend("@repo/mcp/tool-registry").TOOL_REGISTRY, TOOL_REGISTRY);
assert.deepEqual(
  definitions.map((t) => t.name),
  TOOL_NAMES,
);
for (const { name, description, inputSchema } of definitions) {
  assert.equal(description, TOOL_REGISTRY[name].description);
  const contract = rawSchema(name);
  if (name === "call_operation") {
    assert.deepEqual(contract.properties.input.propertyNames, { type: "string" });
    delete contract.properties.input.propertyNames;
  }
  if (name === "read_experiment_rows") {
    const p = contract.properties;
    const { anyOf, description } = p.tableName;
    assert.deepEqual(anyOf[0].enum, ["raw_data", "device"]);
    p.tableName = { ...anyOf[1], description };
    const item = p.filters.items.properties;
    assert.deepEqual(item.value.anyOf.slice(0, 4), [
      { type: "string", minLength: 1 },
      { type: "number" },
      { type: "boolean" },
      {
        minItems: 1,
        type: "array",
        items: { anyOf: [{ type: "string", minLength: 1 }, { type: "number" }] },
      },
    ]);
    assert.ok(item.value.anyOf[4].oneOf.every((s) => s.properties.last && s.properties.unit));
    item.value = {
      type: ["string", "number", "boolean", "array"],
      minLength: 1,
      minItems: 1,
      items: { type: ["string", "number"], minLength: 1 },
      description: inputSchema.properties.filters.items.properties.value.description,
    };
  }
  assert.deepEqual(inputSchema, contract, name);
}
export function checkWire(tools) {
  assert.equal(tools.length, 8);
  for (const { name, description, inputSchema } of definitions) {
    const item = tools.map((t) => t.function ?? t).find((t) => t.name === name);
    assert.equal(item.description, description);
    assert.deepEqual(item.parameters ?? item.input_schema, inputSchema, name);
  }
}
const read = "read_experiment_rows";
const t = tasks.find((t) => t.id === "number-04");
const args = t.expected.calls[0][1];
for (const [value, operator, ok] of [
  [[501, 800], "in", true],
  [500, "greater_than", true],
  [{ last: 1, unit: "hours" }, "between", false],
  [[], "in", false],
  [null, "equals", false],
  [1, "bogus", false],
]) {
  const input = { ...args, filters: [{ column: "par", operator, value }] };
  assert.equal(acceptsWire(read, input), ok);
  assert.equal(!!validated(read, input), ok);
  if (ok) assert.equal(lookup(t, read, input).totalRows, 2);
}
assert.equal(
  validated(read, { ...args, filters: [{ column: "par", operator: "in", value: 1 }] }),
  null,
);
