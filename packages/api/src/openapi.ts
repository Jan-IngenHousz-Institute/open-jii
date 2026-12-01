import { OpenAPIGenerator } from "@orpc/openapi";
import { ZodToJsonSchemaConverter } from "@orpc/zod/zod4";
import fs from "fs";
import path from "path";

import { contract } from "./contract.js";
import {
  zExperimentDataFilterValue,
  zExperimentRelativeTimeWindow,
} from "./domains/experiment/data/experiment-data.schema.js";

const generator = new OpenAPIGenerator({
  schemaConverters: [new ZodToJsonSchemaConverter()],
});

export async function generateOpenApiDocument() {
  const openApiDocument = await generator.generate(contract, {
    // Dashboard responses nest filters beyond the converter's inline depth limit.
    commonSchemas: {
      ExperimentDataFilterValue: { schema: zExperimentDataFilterValue },
      ExperimentRelativeTimeWindow: { schema: zExperimentRelativeTimeWindow },
    },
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
  });

  // oRPC represents nested query objects as deepObject parameters, while the
  // HTTP adapter accepts the indexed bracket form used by the clients. Keep
  // that wire format explicit in the published document for generated clients.
  for (const [path, example] of [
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
        "Up to two ordered sort criteria. Encode as sort[0][field]=name&sort[0][direction]=asc (and sort[1] for a secondary criterion).";
      sortParameter.example = example;
    }
  }

  return openApiDocument;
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

if (require.main === module) void generate();
