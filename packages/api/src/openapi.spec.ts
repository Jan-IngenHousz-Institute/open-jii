import { describe, expect, it } from "vitest";

import { contract } from "./contract.ts";
import { generateOpenApiDocument } from "./openapi.ts";

describe("OpenAPI tables listing", () => {
  it("keeps the tables as the body and names the answering source in a header", async () => {
    const document = await generateOpenApiDocument();
    const ok = document.paths?.["/api/v1/experiments/{id}/tables"]?.get?.responses["200"];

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
    const ok = document.paths?.["/api/v1/experiments/{id}/tables/changes"]?.get?.responses["200"];

    expect(JSON.stringify(ok)).toContain("text/event-stream");
    expect(JSON.stringify(ok)).toContain("heartbeat");
  });
});

describe("OpenAPI rolling-window schema", () => {
  it("retains required preset constraints inside dashboard table filters", async () => {
    const document = await generateOpenApiDocument();
    expect(document.components?.schemas?.ExperimentRelativeTimeWindow).toEqual({
      anyOf: [
        {
          type: "object",
          properties: { last: { anyOf: [{ const: 1 }, { const: 24 }] }, unit: { const: "hours" } },
          required: ["last", "unit"],
          additionalProperties: false,
        },
        {
          type: "object",
          properties: {
            last: { anyOf: [{ const: 7 }, { const: 30 }, { const: 90 }] },
            unit: { const: "days" },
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
    ]) {
      expect(JSON.stringify(document.paths?.[path])).toContain(
        '"$ref":"#/components/schemas/ExperimentDataFilterValue"',
      );
    }
  });
});

describe("OpenAPI resource search", () => {
  it("uses the same response shapes for browsing and searching each listing", async () => {
    const { paths } = await generateOpenApiDocument();
    const response = (name: string) => paths?.["/api/v1/" + name]?.get?.responses["200"];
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
      expect(paths?.["/api/v1/" + list]?.get?.parameters).toContainEqual(
        expect.objectContaining({ name: "filter" }),
      );
    }
    const parameters = paths?.["/api/v1/search"]?.get?.parameters;
    expect(parameters).not.toContainEqual(expect.objectContaining({ name: "filter" }));
    expect(parameters).toEqual(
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
    const { listAgentWrites, recordRunResult } = contract.agentChanges;
    for (const procedure of [listAgentWrites, recordRunResult]) {
      const { method, path } = procedure["~orpc"].route;
      if (!method || !path) throw new Error("Missing agent change route");
      const operations = paths?.[path] ?? {};
      expect(operations).not.toHaveProperty(method.toLowerCase());
    }
  });
});

it("leaves unimplemented REST preconditions out of the reference", async () => {
  const spec = JSON.stringify(await generateOpenApiDocument());
  for (const key of [
    "idempotencyKey",
    "expectedRevision",
    "expectedVersionId",
    "stale_source",
    "idempotency_conflict",
    "revision",
  ])
    expect(spec.includes(JSON.stringify(key)), key).toBe(false);
});

describe("OpenAPI draft validation", () => {
  it("publishes the required draft fields and the diagnostic response", async () => {
    const { paths } = await generateOpenApiDocument();
    for (const [path, properties] of [
      ["/api/v1/protocols/validate", { family: { type: "string" }, code: {} }],
      ["/api/v1/workbooks/validate", { cells: { type: "array", items: {} } }],
    ] as const) {
      const operation = paths?.[path]?.post;
      expect(operation?.requestBody).toMatchObject({
        required: true,
        content: {
          "application/json": { schema: { required: Object.keys(properties), properties } },
        },
      });
      expect(operation?.responses["200"]).toMatchObject({
        content: { "application/json": { schema: { required: ["ok", "diagnostics"] } } },
      });
    }
  });
});
