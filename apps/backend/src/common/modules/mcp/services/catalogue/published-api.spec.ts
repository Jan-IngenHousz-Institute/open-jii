import { oc } from "@orpc/contract";
import { getOpenAPIMeta, openapi } from "@orpc/openapi";
import { walkProcedureContractsSync } from "@orpc/server";
import { readFileSync } from "node:fs";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import { openAPIErrorStatuses } from "@repo/api/shared/openapi-status";

import {
  nonDelegableOperations,
  reviewedDelegatedOperations,
} from "../../../../../test/mcp/delegated-inventory";
import { buildReadCatalogue, findOperations } from "./operation-catalogue";
import { operationToolName } from "./operation-name";
import { publishedOperations } from "./published-api";

// The public document, not the catalogue being tested, defines the expected set.
// Native schemas preserve union branches and defaults lost by flattening
// HTTP parameters. Check document regeneration separately in the API build.
const route = z.object({
  operationId: z.string().min(1),
  responses: z.record(
    z.string(),
    z.object({ content: z.record(z.string(), z.unknown()).optional() }),
  ),
});
const doc = z
  .object({ paths: z.record(z.string(), z.record(z.string(), z.unknown())) })
  .parse(
    JSON.parse(
      readFileSync(new URL("../../../../../../../docs/openapi.json", import.meta.url), "utf8"),
    ),
  );
const manifest = Object.entries(doc.paths).flatMap(([path, item]) =>
  Object.entries(item)
    .filter(([method]) => /^(get|post|patch|put|delete|head|options|trace)$/.test(method))
    .map(([method, raw]) => {
      const { operationId: name, responses } = route.parse(raw);
      const successes = Object.keys(responses).filter((code) => code.startsWith("2"));
      const stream = successes.some((code) => responses[code].content?.["text/event-stream"]);
      return {
        name,
        method: method.toUpperCase(),
        path,
        stream,
        statuses: Object.keys(responses).sort(),
      };
    }),
);
const byName = new Map(manifest.map((row) => [row.name, row]));
const declaredStatuses: Readonly<Record<string, number>> = openAPIErrorStatuses;
const native = new Map<
  string,
  {
    input: unknown;
    output: unknown;
    detailed: boolean;
    statuses: string[];
    method?: string;
    path?: string;
  }
>();
walkProcedureContractsSync(contract, (proc, keys) => {
  const name = keys.join(".");
  const info = getOpenAPIMeta(proc);
  const def = proc["~orpc"];
  const statuses = Object.keys(z.record(z.string(), z.unknown()).parse(def.errorMap ?? {})).map(
    (code) => String(declaredStatuses[code]),
  );
  native.set(name, {
    method: info?.method,
    path: info?.path,
    statuses: [...new Set([String(info?.successStatus ?? 200), ...statuses])].sort(),
    input: def.inputSchemas?.[0] ?? z.strictObject({}),
    output: def.outputSchemas?.[0],
    detailed: info?.outputStructure === "detailed",
  });
});

function expected(schema: unknown, io: "input" | "output") {
  if (!(schema instanceof z.ZodType)) throw new Error("Unrecognized native schema");
  return z.toJSONSchema(schema, {
    io,
    override({ zodSchema, jsonSchema }) {
      // Preserve the GUID pattern without imposing the stricter UUID format.
      if ("format" in zodSchema && zodSchema.format === "guid") delete jsonSchema.format;
      if (io === "output" && zodSchema instanceof z.ZodUnknown)
        jsonSchema.description ??= "Opaque JSON value. Its structure is not guaranteed.";
    },
  });
}

const published = publishedOperations();
const descriptors = new Map(published.map((operation) => [operation.name, operation]));

it("publishes exactly the reviewed delegated unary operations with unique portable wire names", () => {
  expect(manifest.length).toBeGreaterThan(0);
  expect(byName.size).toBe(manifest.length);
  expect(descriptors.size).toBe(published.length);
  const names = manifest
    .filter(({ name, stream }) => !stream && !nonDelegableOperations.includes(name))
    .map(({ name }) => name)
    .sort();
  expect([...descriptors.keys()].sort()).toEqual(names);
  const publicNames = names.map((name) => name.replaceAll(".", "_"));
  expect(new Set(publicNames).size).toBe(names.length);
  expect(names.map(operationToolName)).toEqual(publicNames);
});

function checkDelegatedInventory(names: string[]) {
  expect([...names].sort()).toEqual(reviewedDelegatedOperations);
}

it("requires review of every delegated operation including the watch", () => {
  const delegated = [
    ...descriptors.keys(),
    ...manifest.filter((row) => row.stream).map((row) => row.name),
  ].sort();
  checkDelegatedInventory(delegated);
  expect([...reviewedDelegatedOperations, ...nonDelegableOperations].sort()).toEqual(
    [...byName.keys()].sort(),
  );
});

it.each(manifest)(
  "compares $method $path ($name) with the public manifest and native schemas",
  (row) => {
    const source = native.get(row.name);
    if (!source) throw new Error("Published operation missing from native router");
    expect(source.method).toBe(row.method);
    expect(source.path).toBe(row.path);
    expect(source.statuses).toEqual(row.statuses);
    const actual = descriptors.get(row.name);
    if (row.stream || nonDelegableOperations.includes(row.name)) {
      expect(actual).toBeUndefined();
      return;
    }
    if (!actual) throw new Error("Published unary operation missing from MCP");
    expect(actual.method).toBe(row.method);
    expect(actual.path).toBe(row.path);
    expect(actual.inputSchema).toEqual(expected(source.input, "input"));
    const body: unknown =
      source.detailed && source.output instanceof z.ZodObject
        ? source.output.shape.body
        : source.output;
    expect(actual.outputSchema).toEqual(
      expected(row.statuses.includes("204") ? z.null() : body, "output"),
    );
  },
);

describe("published request encoding", () => {
  const id = crypto.randomUUID();
  function encode(name: string, fields: Record<string, unknown>) {
    const operation = descriptors.get(name);
    if (!operation) throw new Error(name);
    return operation.encode(fields);
  }

  it("strips undeclared query and PATCH fields without bypassing a forbidden locations update", async () => {
    const get = await encode("workbooks.getWorkbook", { id, debug: "extra" });
    expect(get.path).toBe(`/api/v1/workbooks/${id}`);
    const update = { id, name: "  Trial  ", visibility: "public" };
    const patch = await encode("experiments.updateExperiment", update);
    expect(JSON.parse(patch.body ?? "")).toEqual({ name: update.name });
    await expect(
      encode("experiments.updateExperiment", { ...update, locations: [] }),
    ).rejects.toThrow("locations");
  });

  it("keeps supplied detailed fields and omits the undeclared query, including on nested filters", async () => {
    const filter = { column: "temperature", operator: "equals", value: 0 };
    const request = await encode("experiments.queryExperimentData", {
      params: { id, other: "drop" },
      query: { other: "drop" },
      body: { tableName: "raw_data", filters: [{ ...filter, other: "drop" }], other: "drop" },
    });
    expect(request.path).toBe(`/api/v1/experiments/${id}/data/query`);
    expect(JSON.parse(request.body ?? "")).toEqual({ tableName: "raw_data", filters: [filter] });
  });

  it("keeps record and recursive JSON keys, strips sibling cell fields, and leaves defaults to Nest", async () => {
    const metadata = { sample: { values: [0, false, null] } };
    const cell = { id: "a", type: "markdown", content: "Notes" };
    const workbook = await encode("workbooks.createWorkbook", {
      name: "Book",
      metadata,
      cells: [{ ...cell, payload: "other variant" }],
    });
    expect(JSON.parse(workbook.body ?? "")).toEqual({ name: "Book", metadata, cells: [cell] });
    const code = [{ pulse: [metadata, { sample: "data" }] }];
    const protocol = await encode("protocols.createProtocol", {
      name: "Light",
      family: "multispeq",
      code,
    });
    expect(JSON.parse(protocol.body ?? "")).toMatchObject({ code });
  });

  it("leaves JSON-encoded filters untouched and rejects extras on strict contracts", async () => {
    const filters = JSON.stringify([{ column: "x", operator: "equals", value: 0 }]);
    const request = await encode("experiments.getExperimentData", {
      id,
      tableName: "raw_data",
      filters,
    });
    expect(new URL(request.path, "http://localhost").searchParams.get("filters")).toBe(filters);
    await expect(
      encode("search.globalSearch", { view: "global", query: "light", extra: 1 }),
    ).rejects.toThrow();
  });

  it("retains a declared detailed query without supplying omitted defaults", async () => {
    const list = oc
      .meta(openapi({ method: "POST", path: "/api/v1/samples/{id}", inputStructure: "detailed" }))
      .input(
        z.object({
          params: z.object({ id: z.guid() }),
          query: z.object({ sort: z.string(), limit: z.number().default(5) }),
          body: z.object({ name: z.string().trim() }),
        }),
      )
      .output(z.boolean());
    const [operation] = publishedOperations({ samples: { list } });
    const request = await operation.encode({
      params: { id },
      query: { sort: "name", other: "drop" },
      body: { name: "  Sample  ", extra: 1 },
    });
    expect(request.path).toBe(`/api/v1/samples/${id}?sort=name`);
    expect(JSON.parse(request.body ?? "")).toEqual({ name: "  Sample  " });
  });
});

it("checks preconditions against the declared fields of an intersection", async () => {
  const update = oc
    .meta(openapi({ method: "PATCH", path: "/api/v1/samples/{id}" }))
    .input(z.intersection(z.object({ id: z.guid() }), z.object({ expectedRevision: z.string() })))
    .output(z.boolean());
  const [operation] = publishedOperations({ samples: { update } });
  const input = { id: crypto.randomUUID(), expectedRevision: "4" };
  const request = await operation.encode(input);
  expect(JSON.parse(request.body ?? "")).toMatchObject({ expectedRevision: "4" });
  await expect(
    operation.encode({ ...input, expectedVersionId: crypto.randomUUID() }),
  ).rejects.toThrow("expectedVersionId");
});

it("rejects a published procedure that has no response schema", () => {
  const read = oc.meta(openapi({ method: "GET", path: "/api/v1/samples" }));
  expect(() => publishedOperations({ samples: { read } })).toThrow(
    "Unsupported API schema: samples.read",
  );
});

it.each(["", ".", ".."])("refuses an invalid join code path %j with a 400", async (code) => {
  const operation = descriptors.get("experiments.resolveJoinCode");
  if (!operation) throw new Error("Missing resolveJoinCode");
  await expect(operation.encode({ code })).rejects.toMatchObject({
    status: 400,
    message: "Invalid input. Check the request path.",
  });
});

it("publishes new API queries independently of basic read approval", async () => {
  const name = "samples.listObservations";
  const path = "/api/v1/samples/{id}/observations";
  const listObservations = oc
    .meta(openapi({ method: "GET", path }))
    .input(z.object({ id: z.guid() }))
    .output(z.array(z.string()));
  const router = { samples: { listObservations } };
  expect(buildReadCatalogue(router)).toEqual([]);
  const operations = publishedOperations(router);
  expect(operations.map((op) => op.name)).toEqual([name]);
  expect(() =>
    checkDelegatedInventory([...reviewedDelegatedOperations, ...operations.map((op) => op.name)]),
  ).toThrow();
  expect(findOperations(name, operations)).toMatchObject([{ name }]);
  expect(operations[0].mutation).toBe(false);
  const id = crypto.randomUUID();
  await expect(operations[0].encode({ id })).resolves.toMatchObject({
    method: "GET",
    path: path.replace("{id}", id),
  });
});

describe("declared execution receipts", () => {
  const byName = new Map(publishedOperations().map((op) => [op.name, op.receipt]));
  it.each([
    "iot.onboardIotDeviceGroup",
    "iot.revokeIotDeviceGroupCredentials",
    "iot.bulkRegisterIotDevices",
  ])("distinguishes per-item outcomes on %s", (name) => {
    const classify = byName.get(name);
    const groupId = crypto.randomUUID();
    expect(classify?.({ devices: [] }, { groupId })).toBe(
      name === "iot.bulkRegisterIotDevices" ? undefined : "succeeded",
    );
    expect(classify?.({ devices: [] }, { groupId, deviceIds: [groupId] })).toBeUndefined();
    expect(classify?.({ devices: [{ error: null }] })).toBe("succeeded");
    expect(classify?.({ devices: [{ error: "already registered" }] })).toBe("failed");
    expect(classify?.({ devices: [{ error: null }, { error: "existing" }] })).toBe("partial");
  });
  it("distinguishes a failed group assignment from an unrequested group", () => {
    const classify = byName.get("iot.bulkRegisterIotDevices");
    const devices = [{ error: null }];
    expect(classify?.({ devices, groupError: null })).toBe("succeeded");
    expect(classify?.({ devices, groupError: "group missing" })).toBe("partial");
  });
  it("uses the item results even with a literal success envelope", () => {
    expect(
      byName.get("macros.executeMacroBatch")?.({ success: true, results: [{ success: false }] }),
    ).toBe("failed");
  });
});
