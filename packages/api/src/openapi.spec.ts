import { getProcedureContractOrThrow, minifyRouterContract } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { contract } from "./contract.ts";
import { generateOpenApiDocument } from "./openapi.ts";

it("keeps every browser route, operation id and success status aligned with the API", async () => {
  const document = await generateOpenApiDocument();
  const routes = minifyRouterContract(contract);
  expect(document.openapi).toBe("3.1.1");
  for (const [domain, group] of Object.entries(contract)) {
    for (const name of Object.keys(group)) {
      const id = `${domain}.${name}`;
      const browser = getProcedureContractOrThrow(routes, [domain, name]);
      const route = getOpenAPIMeta(getProcedureContractOrThrow(contract, [domain, name]));
      expect(getOpenAPIMeta(browser), id).toEqual(route);
      if (!route?.path || !route.method) throw new Error(`Missing HTTP route for ${id}`);
      const method = route.method.toLowerCase();
      const item = document.paths?.[route.path];
      if (group === contract.agentWrites || group === contract.assistant) {
        expect(item ?? {}, id).not.toHaveProperty(method);
        continue;
      }
      expect(item, id).toHaveProperty([method, "operationId"], id);
      expect(item, id).toHaveProperty([method, "responses", String(route.successStatus)]);
    }
  }
  expect(document.paths?.["/api/v1/experiments/{id}"]?.delete?.requestBody).toBeUndefined();
  expect(document.components?.schemas?.JsonValue).toEqual({ description: "Any JSON value." });
});

it("documents protocol validation issues for both creating and editing", async () => {
  const { paths, components } = await generateOpenApiDocument();
  const create = paths?.["/api/v1/protocols"]?.post;
  const update = paths?.["/api/v1/protocols/{id}"]?.patch;
  // Multiple contracts describe different 400 responses. Resolve the component
  // used by this operation instead of depending on generated suffixes.
  const variants = z.object({
    content: z.object({
      "application/json": z.object({
        schema: z.object({ oneOf: z.array(z.object({ $ref: z.string() })) }),
      }),
    }),
  });
  for (const operation of [create, update]) {
    const response = variants.parse(operation?.responses?.["400"]);
    const models = response.content["application/json"].schema.oneOf.map(
      ({ $ref }) => components?.schemas?.[$ref.replace("#/components/schemas/", "")],
    );
    expect(models).toContain(components?.schemas?.UndefinedError);
    const badRequest = models.find((model) => model !== components?.schemas?.UndefinedError);
    expect(badRequest).toHaveProperty("properties.code.const", "BAD_REQUEST");
    expect(badRequest).toHaveProperty("properties.status.const", 400);
    expect(badRequest).toHaveProperty("required", expect.arrayContaining(["status"]));
    const data = z
      .object({ properties: z.object({ data: z.record(z.string(), z.unknown()) }) })
      .parse(badRequest).properties.data;
    const validate = z.fromJSONSchema(data);
    expect(validate.safeParse({ code: "BAD_REQUEST" }).success).toBe(false);
    expect(validate.safeParse({ code: "PROTOCOL_CODE_REQUIRED" }).success).toBe(true);
    expect(
      validate.safeParse({ code: "BAD_REQUEST", issues: [{ rule: "range", path: "sensor" }] })
        .success,
    ).toBe(true);
    expect(validate.safeParse({ code: "BAD_REQUEST", issues: [{ rule: "range" }] }).success).toBe(
      false,
    );
  }
  expect(components?.schemas?.UndefinedError).toHaveProperty("properties.status.type", "number");
  expect(components?.schemas?.UndefinedError).toHaveProperty(
    "required",
    expect.arrayContaining(["status"]),
  );
  expect(update?.responses?.["409"]).toHaveProperty(
    ["content", "application/json", "schema", "oneOf"],
    expect.arrayContaining([{ $ref: "#/components/schemas/StaleSource" }]),
  );
  expect(components?.schemas?.StaleSource).toHaveProperty("properties.code.const", "stale_source");
});

it("documents the revision of experiments, charts, dashboards and flows", async () => {
  const { paths } = await generateOpenApiDocument();
  const experiment = "/api/v1/experiments/{id}";
  const json = ["content", "application/json", "schema"];
  for (const [read, update] of [
    [paths?.[experiment]?.get, paths?.[experiment]?.patch],
    [
      paths?.[`${experiment}/visualizations/{visualizationId}`]?.get,
      paths?.[`${experiment}/visualizations/{visualizationId}`]?.patch,
    ],
    [
      paths?.[`${experiment}/dashboards/{dashboardId}`]?.get,
      paths?.[`${experiment}/dashboards/{dashboardId}`]?.patch,
    ],
    [paths?.[`${experiment}/flow`]?.get, paths?.[`${experiment}/flow`]?.put],
  ]) {
    for (const operation of [read, update])
      expect(operation?.responses?.["200"]).toHaveProperty([...json, "properties", "revision"]);
    const body = update?.requestBody;
    expect(body).toHaveProperty(
      [...json, "properties", "expectedRevision", "description"],
      expect.stringContaining("Leave it out to save without this check"),
    );
    expect(body).not.toHaveProperty(
      [...json, "required"],
      expect.arrayContaining(["expectedRevision"]),
    );
    expect(JSON.stringify(update?.responses?.["409"])).toContain("StaleSource");
  }
});

it("requires a real edit on versioned updates and permits a revision alone on publish", async () => {
  const { paths } = await generateOpenApiDocument();
  for (const [operation, fields] of [
    [paths?.["/api/v1/workbooks/{id}"]?.patch, ["name", "description", "cells", "metadata"]],
    [paths?.["/api/v1/macros/{id}"]?.put, ["name", "description", "language", "code"]],
    [paths?.["/api/v1/protocols/{id}"]?.patch, ["name", "description", "code", "family"]],
    [
      paths?.["/api/v1/experiments/{id}"]?.patch,
      ["name", "description", "status", "embargoUntil", "anonymizeContributors"],
    ],
    [
      paths?.["/api/v1/experiments/{id}/dashboards/{dashboardId}"]?.patch,
      ["name", "description", "layout", "widgets"],
    ],
  ] as const) {
    expect(operation?.requestBody).toMatchObject({
      required: true,
      content: {
        "application/json": { schema: { anyOf: fields.map((field) => ({ required: [field] })) } },
      },
    });
    expect(operation?.responses?.["400"]).toBeDefined();
  }
  expect(paths?.["/api/v1/workbooks/{id}/versions"]?.post?.requestBody).not.toHaveProperty(
    "required",
    true,
  );
});

it("caps the run settings a caller sends, but not the ones a run reads back", async () => {
  const { paths } = await generateOpenApiDocument();

  for (const path of [
    "/api/v1/devices/{deviceId}/calibration-runs",
    "/api/v1/devices/{deviceId}/calibration-runs/external",
  ] as const) {
    expect(paths?.[path]?.post?.requestBody).toHaveProperty(
      ["content", "application/json", "schema", "properties", "params", "maxProperties"],
      64,
    );
  }
  expect(JSON.stringify(paths?.["/api/v1/calibration-runs/{runId}"]?.get?.responses)).not.toContain(
    "maxProperties",
  );
});

describe("OpenAPI tables listing", () => {
  it("keeps the tables as the body and names the answering source in a header", async () => {
    const document = await generateOpenApiDocument();
    const ok = document.paths?.["/api/v1/experiments/{id}/tables"]?.get?.responses?.["200"];

    expect(ok).toMatchObject({
      headers: {
        "x-data-source": {
          required: true,
          schema: { type: "string", enum: ["warehouse", "store"] },
        },
      },
      content: { "application/json": { schema: { type: "array" } } },
    });
  });
});

describe("OpenAPI tables change stream", () => {
  it("documents the experiment's table changes as server-sent events", async () => {
    const document = await generateOpenApiDocument();
    const ok = document.paths?.["/api/v1/experiments/{id}/tables/changes"]?.get?.responses?.["200"];

    expect(JSON.stringify(ok)).toContain("text/event-stream");
    expect(JSON.stringify(ok)).toContain("heartbeat");
  });
});

describe("OpenAPI rolling-window schema", () => {
  it("retains required preset constraints inside dashboard table filters", async () => {
    const document = await generateOpenApiDocument();
    expect(document.components?.schemas?.ExperimentRelativeTimeWindow).toEqual({
      oneOf: [
        {
          type: "object",
          properties: {
            last: {
              anyOf: [
                { type: "number", const: 1 },
                { type: "number", const: 24 },
              ],
            },
            unit: { type: "string", const: "hours" },
          },
          required: ["last", "unit"],
          additionalProperties: false,
        },
        {
          type: "object",
          properties: {
            last: {
              anyOf: [
                { type: "number", const: 7 },
                { type: "number", const: 30 },
                { type: "number", const: 90 },
              ],
            },
            unit: { type: "string", const: "days" },
          },
          required: ["last", "unit"],
          additionalProperties: false,
        },
      ],
    });
    expect(JSON.stringify(document.components?.schemas?.ExperimentDataFilterValue)).not.toContain(
      "{}",
    );
    expect(document.components?.schemas?.ExperimentDataFilterValue).toHaveProperty(
      "anyOf",
      expect.arrayContaining([{ $ref: "#/components/schemas/ExperimentRelativeTimeWindow" }]),
    );
    for (const path of [
      "/api/v1/experiments/{id}/dashboards",
      "/api/v1/experiments/{id}/dashboards/{dashboardId}",
    ] as const) {
      expect(JSON.stringify(document.paths?.[path])).toContain(
        '"$ref":"#/components/schemas/ExperimentDataFilterValue"',
      );
    }
  });
});

describe("OpenAPI resource search", () => {
  it("uses the same response shapes for browsing and searching each listing", async () => {
    const { paths } = await generateOpenApiDocument();
    const response = (name: string) => paths?.[`/api/v1/${name}`]?.get?.responses?.["200"];
    const search = JSON.stringify(response("search"));
    for (const [view, name] of [
      ["experiments", "ExperimentListResponse"],
      ["protocols", "ProtocolListResponse"],
      ["workbooks", "WorkbookListResponse"],
      ["macros", "MacroListResponse"],
      ["devices", "IotDeviceListResponse"],
      ["organizations", "OrganizationDirectoryEntry"],
    ] as const) {
      const ref = "#/components/schemas/" + name;
      expect(search).toContain(ref);
      expect(JSON.stringify(response(view))).toContain(ref);
    }

    for (const list of ["experiments", "protocols", "macros", "workbooks"]) {
      expect(paths?.[`/api/v1/${list}`]?.get?.parameters).toContainEqual(
        expect.objectContaining({ name: "filter" }),
      );
    }
    const parameters = paths?.["/api/v1/search"]?.get?.parameters;
    for (const name of ["types", "excludeTypes"]) {
      expect(parameters).toContainEqual(
        expect.objectContaining({ name, style: "deepObject", explode: true }),
      );
    }
    expect(parameters).not.toContainEqual(expect.objectContaining({ name: "filter" }));
    // OpenAPI defaults query parameters to optional if "required" is absent.
    expect(parameters?.map((parameter) => ({ required: false, ...parameter }))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "query", required: false }),
        expect.objectContaining({ name: "view", required: false }),
        expect.objectContaining({ name: "sort", required: false }),
      ]),
    );
  });
});

describe("agent change OpenAPI visibility", () => {
  it("keeps browser-only procedures out of the public reference", async () => {
    const { paths } = await generateOpenApiDocument();
    for (const procedure of Object.values(contract.agentWrites)) {
      const { method, path } = getOpenAPIMeta(procedure) ?? {};
      if (!method || !path) throw new Error("Missing agent change route");
      const operations = paths?.[path] ?? {};
      expect(operations).not.toHaveProperty(method.toLowerCase());
    }
  });
});

it("documents conditional edits and keeps create keys exclusive to MCP", async () => {
  const spec = JSON.stringify(await generateOpenApiDocument());
  for (const key of ["expectedRevision", "expectedVersionId", "stale_source", "revision"])
    expect(spec.includes(JSON.stringify(key)), key).toBe(true);
  for (const key of ["idempotencyKey", "idempotency_conflict"])
    expect(spec.includes(JSON.stringify(key)), key).toBe(false);
});

it("declares actionable missing sources separately from concurrent workbook changes", async () => {
  const { paths, components } = await generateOpenApiDocument();
  for (const path of [
    "/api/v1/workbooks/{id}/versions",
    "/api/v1/experiments/{id}/workbook/attach",
    "/api/v1/experiments/{id}/workbook/upgrade",
  ] as const) {
    expect(paths?.[path]?.post?.responses?.["409"]).toHaveProperty(
      ["content", "application/json", "schema", "oneOf"],
      expect.arrayContaining([
        { $ref: "#/components/schemas/StaleSource" },
        { $ref: "#/components/schemas/MissingWorkbookSource" },
      ]),
    );
  }
  expect(components?.schemas?.MissingWorkbookSource).toMatchObject({
    properties: {
      code: { const: "missing_workbook_source" },
      status: { const: 409 },
      data: { required: ["kind", "referenceId", "cellNumber"], additionalProperties: false },
    },
  });
});
