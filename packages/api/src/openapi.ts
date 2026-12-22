import { OpenAPIGenerator } from "@orpc/openapi";
import type { OpenAPIDocument } from "@orpc/openapi";
import { ZodToJsonSchemaConverter } from "@orpc/zod";
import fs from "fs";
import { isDeepStrictEqual } from "node:util";
import path from "path";
import { z } from "zod";

import { contract } from "./contract.ts";
import {
  zExperimentDataFilterValue,
  zExperimentRelativeTimeWindow,
} from "./domains/experiment/data/experiment-data.schema.ts";
import {
  zExperimentList,
  zExperimentListResponse,
} from "./domains/experiment/experiment.schema.ts";
import { zIotDeviceList, zIotDeviceListResponse } from "./domains/iot/iot.schema.ts";
import { zMacroList, zMacroListResponse } from "./domains/macro/macro.schema.ts";
import { zOrganizationDirectoryEntry } from "./domains/organization/organization.schema.ts";
import {
  zJsonValue,
  zProtocolList,
  zProtocolListResponse,
} from "./domains/protocol/protocol.schema.ts";
import { zWorkbookList, zWorkbookListResponse } from "./domains/workbook/workbook.schema.ts";
import { openAPIErrorStatuses } from "./shared/openapi-status.ts";
import { isPublished } from "./shared/publication.ts";

// Name shared components locally, without modifying metadata on the application schemas.
const schemas = {
  JsonValue: zJsonValue,
  // Browse and search return the same list rows in both arrays and pages.
  ExperimentListItem: zExperimentList.element,
  IotDeviceListItem: zIotDeviceList.element,
  MacroListItem: zMacroList.element,
  ProtocolListItem: zProtocolList.element,
  WorkbookListItem: zWorkbookList.element,
  OrganizationDirectoryEntry: zOrganizationDirectoryEntry,
  ExperimentListResponse: zExperimentListResponse,
  IotDeviceListResponse: zIotDeviceListResponse,
  MacroListResponse: zMacroListResponse,
  ProtocolListResponse: zProtocolListResponse,
  WorkbookListResponse: zWorkbookListResponse,
  // Dashboard table filters reuse these constraints across nested widgets.
  ExperimentDataFilterValue: zExperimentDataFilterValue,
  ExperimentRelativeTimeWindow: zExperimentRelativeTimeWindow,
};
const metadata = z.registry<{ id: string }>();
for (const [id, schema] of Object.entries(schemas)) metadata.add(schema, { id });
const generator = new OpenAPIGenerator({
  converters: [
    new ZodToJsonSchemaConverter({
      metadata,
      override({ zodSchema, jsonSchema }) {
        // The local component registry replaces Zod's default description lookup.
        const meta = z.globalRegistry.get(zodSchema);
        if (meta?.description) jsonSchema.description = meta.description;
        // Zod has no entry cap on a record, so one travels as metadata the converter skips.
        if (typeof meta?.maxProperties === "number") jsonSchema.maxProperties = meta.maxProperties;
      },
    }),
  ],
});

export async function generateOpenApiDocument(): Promise<OpenAPIDocument<"3.1.1">> {
  const openApiDocument = await generator.generate(contract, {
    filter: isPublished,
    errorStatuses: openAPIErrorStatuses,
    version: "3.1.1",
    base: {
      info: {
        title: "openJII API",
        version: "1.0.0",
        description: "REST API documentation for the openJII platform",
      },
      servers: [
        {
          url: "http://localhost:3020",
          description: "Local development",
        },
      ],
    },
  });

  // The HTTP adapter keeps status in the error body for installed v1 clients.
  // oRPC v2 omits it from both shared error models.
  const statuses: Readonly<Record<string, number>> = openAPIErrorStatuses;
  for (const schema of Object.values(openApiDocument.components?.schemas ?? {})) {
    if (typeof schema !== "object" || !schema.properties || !schema.required) continue;
    const { defined, code } = schema.properties;
    if (typeof defined !== "object" || typeof code !== "object") continue;
    if (defined.const === false && schema.title === "UndefinedError") {
      schema.properties.status = { type: "number" };
    } else if (defined.const === true && typeof code.const === "string") {
      schema.properties.status = { const: statuses[code.const] ?? 500 };
    } else continue;
    if (!schema.required.includes("status")) schema.required.push("status");
  }

  // Protocol code accepts any JSON value. An unrestricted schema is equivalent
  // on the wire and prevents the static reference renderer expanding a cycle.
  if (openApiDocument.components?.schemas?.JsonValue) {
    openApiDocument.components.schemas.JsonValue = { description: "Any JSON value." };
  }

  // The v2 generator emits an optional empty object after moving the entire
  // input into path parameters. Keep these operations bodyless in generated clients.
  const pathOnly = {
    content: { "application/json": { schema: { type: "object", properties: {} } } },
  };
  const paths = Object.keys(openApiDocument.paths ?? {}).filter((key): key is `/${string}` =>
    key.startsWith("/"),
  );
  for (const path of paths) {
    const item = openApiDocument.paths?.[path];
    for (const verb of ["post", "put", "patch", "delete"] as const) {
      const operation = item?.[verb];
      if (operation && isDeepStrictEqual(operation.requestBody, pathOnly)) {
        delete operation.requestBody;
      }
    }
  }

  // Search accepts one type or an indexed list. A primitive-or-array union
  // otherwise loses its bracket encoding hint in the v2 document.
  for (const parameter of openApiDocument.paths?.["/api/v1/search"]?.get?.parameters ?? []) {
    if ("name" in parameter && (parameter.name === "types" || parameter.name === "excludeTypes")) {
      parameter.style = "deepObject";
      parameter.explode = true;
    }
  }

  // oRPC represents nested query objects as deepObject parameters, while the
  // HTTP adapter accepts the indexed bracket form used by the clients. Keep
  // that wire format explicit in the published document for generated clients.
  for (const [path, example] of [
    ["/api/v1/search", "sort[0][field]=name&sort[0][direction]=asc"],
    [
      "/api/v1/devices",
      "sort[0][field]=registered&sort[0][direction]=desc&sort[1][field]=name&sort[1][direction]=asc",
    ],
    [
      "/api/v1/experiments",
      "sort[0][field]=updated&sort[0][direction]=desc&sort[1][field]=owner&sort[1][direction]=asc",
    ],
    [
      "/api/v1/organizations",
      "sort[0][field]=members&sort[0][direction]=desc&sort[1][field]=name&sort[1][direction]=asc",
    ],
    [
      "/api/v1/protocols",
      "sort[0][field]=macros&sort[0][direction]=desc&sort[1][field]=name&sort[1][direction]=asc",
    ],
    [
      "/api/v1/macros",
      "sort[0][field]=protocols&sort[0][direction]=desc&sort[1][field]=name&sort[1][direction]=asc",
    ],
    [
      "/api/v1/workbooks",
      "sort[0][field]=usedBy&sort[0][direction]=desc&sort[1][field]=name&sort[1][direction]=asc",
    ],
  ] as const) {
    const list = openApiDocument.paths?.[path] as
      | { get?: { parameters?: Record<string, unknown>[] } }
      | undefined;
    const sortParameter = list?.get?.parameters?.find((parameter) => parameter.name === "sort");
    if (sortParameter) {
      sortParameter.description =
        path === "/api/v1/search"
          ? "Global results default to relevance. To order by display name, send sort[0][field]=name&sort[0][direction]=asc or desc. A list view accepts up to two sort fields from its own listing."
          : "Up to two ordered sort criteria. Encode as sort[0][field]=name&sort[0][direction]=asc (and sort[1] for a secondary criterion).";
      sortParameter.example = example;
    }
  }

  // Keep the generated reference stable when adding the first documented error response.
  const { components, ...document } = openApiDocument;
  return { ...document, components };
}

async function generate() {
  const openApiDocument = await generateOpenApiDocument();
  const outputDir = path.resolve(import.meta.dirname, "../dist");
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const outputPath = path.join(outputDir, "openapi.json");
  fs.writeFileSync(outputPath, JSON.stringify(openApiDocument, null, 2));

  console.log(`OpenAPI document generated at ${outputPath}`);
}

if (import.meta.main) void generate();
