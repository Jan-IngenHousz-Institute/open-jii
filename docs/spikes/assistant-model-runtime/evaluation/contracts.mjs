import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";

import { TOOL_NAMES, TOOL_REGISTRY } from "../../../../packages/mcp/src/tool-registry.ts";

const backend = createRequire(new URL("../../../../apps/backend/package.json", import.meta.url));
const { z } = backend("zod");
const Ajv = createRequire(backend.resolve("@nestjs/mcp"))("ajv");
const ajv = new Ajv({ validateFormats: true });
const api = (file) => backend("@repo/api/domains/" + file + ".tools.schema");
const data = api("experiment/data/experiment-data");

// The two operation inputs are private. Evaluate only their Zod declarations,
// without importing the Nest service graph or duplicating the contract.
const source = readFileSync(
  new URL("../../../../apps/backend/src/mcp/operation-tools.ts", import.meta.url),
  "utf8",
);
function operation(id) {
  const declaration = source.match(
    new RegExp("const " + id + " = (z\\.strictObject\\(\\{[\\s\\S]*?\\n\\}\\));", "u"),
  );
  if (!declaration || !source.includes("inputSchema: " + id + ","))
    throw Error("Check operation input " + id);
  return runInNewContext(declaration[1], { z }, { timeout: 200 });
}
export const contracts = {
  who_am_i: api("user/user").zWhoAmIInput,
  search: api("search/search").zSearchToolInput,
  fetch: api("search/fetch").zFetchToolInput,
  list_experiments: api("experiment/experiment").zListExperimentsToolInput,
  list_experiment_tables: data.zListExperimentTablesToolInput,
  read_experiment_rows: data.zReadExperimentRowsToolInput,
  find_operation: operation("findInput"),
  call_operation: operation("callInput"),
};
export function rawSchema(name) {
  return z.toJSONSchema(contracts[name], { io: "input", target: "draft-7" });
}
function generate(name) {
  const inputSchema = rawSchema(name);
  if (name === "call_operation") delete inputSchema.properties.input.propertyNames;
  if (name === "read_experiment_rows") {
    const p = inputSchema.properties;
    const { anyOf, description } = p.tableName;
    if (
      !anyOf[0].enum.every((s) => s.length >= anyOf[1].minLength && s.length <= anyOf[1].maxLength)
    )
      throw Error("Table names no longer a subset");
    p.tableName = { ...anyOf[1], description };
    const item = p.filters.items.properties;
    const forms = item.value.anyOf;
    if (forms.map((v) => v.type ?? "window").join() !== "string,number,boolean,array,window")
      throw Error("Check filter types");
    item.value = {
      type: forms.slice(0, 4).map((v) => v.type),
      minLength: forms[0].minLength,
      minItems: forms[3].minItems,
      items: {
        type: forms[3].items.anyOf.map((v) => v.type),
        minLength: forms[3].items.anyOf[0].minLength,
      },
      description:
        "Use a scalar for comparisons, an array for in or not_in and two inclusive bounds for between. Combine conditions with AND. Relative time windows are unavailable.",
    };
  }
  if (/"(pattern|oneOf|anyOf|allOf|prefixItems|\$ref)":/u.test(JSON.stringify(inputSchema)))
    throw Error("Unsupported Databricks schema for " + name);
  return { name, description: TOOL_REGISTRY[name].description, inputSchema };
}
export const definitions = TOOL_NAMES.map(generate);
const validators = new Map(
  definitions.map(({ name, inputSchema }) => [name, ajv.compile(inputSchema)]),
);
export const acceptsWire = (name, input) => validators.get(name)?.(input) ?? false;
